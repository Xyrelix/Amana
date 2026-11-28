#![cfg(test)]
extern crate std;

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    auth::ContractContext,
    symbol_short,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, Symbol, Val, Vec,
};

const WEEK: u64 = 7 * 24 * 3600;

struct Fx<'a> {
    env: Env,
    vault: Address,
    client: AmanaVaultClient<'a>,
    sender: Address,
    token: Address,
    key: SigningKey,
}

fn setup<'a>() -> Fx<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000_000);

    let sender = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(sender.clone()).address();
    let key = SigningKey::from_bytes(&[7u8; 32]);
    let pubkey = BytesN::from_array(&env, key.verifying_key().as_bytes());

    let vault = env.register(AmanaVault, ());
    let client = AmanaVaultClient::new(&env, &vault);
    client.init(&sender, &pubkey, &token);

    // Fund the vault so token-level behaviour is realistic.
    StellarAssetClient::new(&env, &token).mint(&vault, &10_000);

    Fx { env, vault, client, sender, token, key }
}

fn transfer_ctx(env: &Env, token: &Address, from: &Address, to: &Address, amount: i128) -> Context {
    let args: Vec<Val> = vec![env, from.into_val(env), to.into_val(env), amount.into_val(env)];
    Context::Contract(ContractContext {
        contract: token.clone(),
        fn_name: symbol_short!("transfer"),
        args,
    })
}

/// Drives `__check_auth` directly with a given key, payload and contexts.
fn check(fx: &Fx, key: &SigningKey, ctxs: Vec<Context>) -> bool {
    let payload = BytesN::from_array(&fx.env, &[9u8; 32]);
    let sig = BytesN::from_array(&fx.env, &key.sign(&payload.to_array()).to_bytes());
    fx.env
        .try_invoke_contract_check_auth::<Error>(&fx.vault, &payload, sig.into_val(&fx.env), &ctxs)
        .is_ok()
}

fn pay(fx: &Fx, to: &Address, amount: i128) -> bool {
    let ctx = transfer_ctx(&fx.env, &fx.token, &fx.vault, to, amount);
    check(fx, &fx.key, vec![&fx.env, ctx])
}

fn rule(fx: &Fx, payee: &Address, cap: i128) {
    fx.client.set_rule(payee, &Symbol::new(&fx.env, "school"), &cap, &WEEK);
}

// 1
#[test]
fn allowed_payee_within_cap_succeeds() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    assert!(pay(&fx, &school, 300));
    assert_eq!(fx.client.spent_of(&school), 300);
}

// 2
#[test]
fn unknown_payee_rejected() {
    let fx = setup();
    let stranger = Address::generate(&fx.env);
    assert!(!pay(&fx, &stranger, 1));
}

// 3
#[test]
fn over_cap_rejected_then_resets_next_period() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    assert!(!pay(&fx, &school, 501));
    fx.env.ledger().with_mut(|l| l.timestamp += WEEK);
    assert!(pay(&fx, &school, 500));
}

// 4
#[test]
fn two_payments_exceeding_cap_second_rejected() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    assert!(pay(&fx, &school, 300));
    assert!(!pay(&fx, &school, 300));
    assert_eq!(fx.client.spent_of(&school), 300);
}

// 5
#[test]
fn approve_once_allows_exactly_once() {
    let fx = setup();
    let stranger = Address::generate(&fx.env);
    fx.client.approve_once(&stranger, &200);
    assert!(pay(&fx, &stranger, 200));
    assert!(!pay(&fx, &stranger, 200));
}

// 6
#[test]
fn wrong_signature_rejected() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    let attacker = SigningKey::from_bytes(&[1u8; 32]);
    let ctx = transfer_ctx(&fx.env, &fx.token, &fx.vault, &school, 100);
    assert!(!check(&fx, &attacker, vec![&fx.env, ctx]));
}

// 7
#[test]
fn non_transfer_call_rejected() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    let args: Vec<Val> = vec![&fx.env, fx.vault.into_val(&fx.env), school.into_val(&fx.env), 100i128.into_val(&fx.env)];
    let ctx = Context::Contract(ContractContext {
        contract: fx.token.clone(),
        fn_name: symbol_short!("approve"),
        args,
    });
    assert!(!check(&fx, &fx.key, vec![&fx.env, ctx]));
}

// 8
#[test]
fn from_not_vault_rejected() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    let other = Address::generate(&fx.env);
    let ctx = transfer_ctx(&fx.env, &fx.token, &other, &school, 100);
    assert!(!check(&fx, &fx.key, vec![&fx.env, ctx]));
}

// 9
#[test]
fn admin_functions_require_sender_auth() {
    let fx = setup();
    let payee = Address::generate(&fx.env);
    rule(&fx, &payee, 500);
    assert_eq!(fx.env.auths()[0].0, fx.sender);
    fx.client.approve_once(&payee, &10);
    assert_eq!(fx.env.auths()[0].0, fx.sender);
    fx.client.reclaim(&100);
    assert_eq!(fx.env.auths()[0].0, fx.sender);
    assert_eq!(TokenClient::new(&fx.env, &fx.token).balance(&fx.sender), 100);
}

#[test]
fn wrong_token_rejected() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    let other_token = Address::generate(&fx.env);
    let ctx = transfer_ctx(&fx.env, &other_token, &fx.vault, &school, 100);
    assert!(!check(&fx, &fx.key, vec![&fx.env, ctx]));
}

#[test]
fn zero_or_negative_amount_rejected() {
    let fx = setup();
    let school = Address::generate(&fx.env);
    rule(&fx, &school, 500);
    assert!(!pay(&fx, &school, 0));
    assert!(!pay(&fx, &school, -5));
}

#[test]
#[should_panic(expected = "already init")]
fn init_twice_panics() {
    let fx = setup();
    let pubkey = BytesN::from_array(&fx.env, fx.key.verifying_key().as_bytes());
    fx.client.init(&fx.sender, &pubkey, &fx.token);
}
