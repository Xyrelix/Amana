#![no_std]
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractimpl, contracttype,
    crypto::Hash,
    symbol_short, Address, Bytes, BytesN, Env, Symbol, TryIntoVal, Vec,
};

// ~30 days of ledgers at 5s; bump when below ~15 days.
const TTL_BUMP: u32 = 518_400;
const TTL_THRESHOLD: u32 = 259_200;

#[contracttype]
#[derive(Clone)]
pub struct Cfg {
    pub sender: Address,
    pub recipient_key: BytesN<32>,
    pub token: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Rule {
    pub category: Symbol,
    pub cap: i128,
    pub period: u64, // seconds
}

#[contracttype]
pub enum DataKey {
    Cfg,
    Rule(Address),
    Spent(Address, u64),
    OneTime(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInit = 1,
    NotAllowed = 2,
    BadArgs = 3,
    OverCap = 4,
}

#[contract]
pub struct AmanaVault;

#[contractimpl]
impl AmanaVault {
    pub fn init(env: Env, sender: Address, recipient_key: BytesN<32>, token: Address) {
        if env.storage().instance().has(&DataKey::Cfg) {
            panic!("already init");
        }
        sender.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::Cfg, &Cfg { sender, recipient_key, token });
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
    }

    pub fn set_rule(env: Env, payee: Address, category: Symbol, cap: i128, period: u64) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        if cap <= 0 || period == 0 {
            panic!("bad rule");
        }
        let key = DataKey::Rule(payee);
        env.storage().persistent().set(&key, &Rule { category, cap, period });
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
    }

    pub fn remove_rule(env: Env, payee: Address) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        env.storage().persistent().remove(&DataKey::Rule(payee));
    }

    pub fn approve_once(env: Env, payee: Address, amount: i128) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        if amount <= 0 {
            panic!("bad amount");
        }
        let key = DataKey::OneTime(payee);
        env.storage().persistent().set(&key, &amount);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_BUMP);
    }

    pub fn reclaim(env: Env, amount: i128) {
        let cfg = Self::cfg(&env);
        cfg.sender.require_auth();
        soroban_sdk::token::Client::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &cfg.sender,
            &amount,
        );
    }

    pub fn rule_of(env: Env, payee: Address) -> Option<Rule> {
        env.storage().persistent().get(&DataKey::Rule(payee))
    }

    /// Amount spent to `payee` in the current period (0 if no rule).
    pub fn spent_of(env: Env, payee: Address) -> i128 {
        match Self::rule_of(env.clone(), payee.clone()) {
            Some(r) => {
                let idx = env.ledger().timestamp() / r.period;
                env.storage()
                    .persistent()
                    .get(&DataKey::Spent(payee, idx))
                    .unwrap_or(0)
            }
            None => 0,
        }
    }

    fn cfg(env: &Env) -> Cfg {
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_BUMP);
        env.storage().instance().get(&DataKey::Cfg).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for AmanaVault {
    type Signature = BytesN<64>;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: BytesN<64>,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let cfg: Cfg = env
            .storage()
            .instance()
            .get(&DataKey::Cfg)
            .ok_or(Error::NotAllowed)?;

        // 1. Recipient's key must have signed this authorization (traps if invalid).
        let msg: Bytes = signature_payload.into();
        env.crypto().ed25519_verify(&cfg.recipient_key, &msg, &signature);

        // 2. Every authorized call must be an in-policy token transfer.
        for ctx in auth_contexts.iter() {
            let Context::Contract(c) = ctx else {
                return Err(Error::NotAllowed);
            };
            if c.contract != cfg.token || c.fn_name != symbol_short!("transfer") {
                return Err(Error::NotAllowed);
            }

            let from: Address = c
                .args
                .get(0)
                .ok_or(Error::BadArgs)?
                .try_into_val(&env)
                .map_err(|_| Error::BadArgs)?;
            let to: Address = c
                .args
                .get(1)
                .ok_or(Error::BadArgs)?
                .try_into_val(&env)
                .map_err(|_| Error::BadArgs)?;
            let amount: i128 = c
                .args
                .get(2)
                .ok_or(Error::BadArgs)?
                .try_into_val(&env)
                .map_err(|_| Error::BadArgs)?;

            if from != env.current_contract_address() || amount <= 0 {
                return Err(Error::NotAllowed);
            }

            // One-time approval path
            let ot_key = DataKey::OneTime(to.clone());
            if let Some(approved) = env.storage().persistent().get::<_, i128>(&ot_key) {
                if approved >= amount {
                    env.storage().persistent().remove(&ot_key);
                    continue;
                }
            }

            // Standing rule path
            let rule: Rule = env
                .storage()
                .persistent()
                .get(&DataKey::Rule(to.clone()))
                .ok_or(Error::NotAllowed)?;
            let idx = env.ledger().timestamp() / rule.period;
            let sk = DataKey::Spent(to, idx);
            let spent: i128 = env.storage().persistent().get(&sk).unwrap_or(0);
            let total = spent.checked_add(amount).ok_or(Error::BadArgs)?;
            if total > rule.cap {
                return Err(Error::OverCap);
            }
            env.storage().persistent().set(&sk, &total);
            env.storage().persistent().extend_ttl(&sk, TTL_THRESHOLD, TTL_BUMP);
        }
        Ok(())
    }
}

#[cfg(test)]
mod test;
