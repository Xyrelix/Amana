#!/usr/bin/env bash
# Builds the vault, creates funded testnet identities, deploys the MUSDC
# settlement token and uploads the vault wasm, then writes .env.
# Safe to re-run: existing identities are reused, .env is regenerated.
set -euo pipefail

cd "$(dirname "$0")/.."
NET=testnet

# 1. Build the contract.
rustup target add wasm32v1-none >/dev/null
stellar contract build --manifest-path contracts/amana_vault/Cargo.toml
WASM=contracts/amana_vault/target/wasm32v1-none/release/amana_vault.wasm
[ -f "$WASM" ] || { echo "wasm not found at $WASM" >&2; exit 1; }

# 2. Funded identities: issuer (owns MUSDC), sender (demo), relayer (pays fees).
for name in issuer sender relayer; do
  stellar keys address "$name" >/dev/null 2>&1 || stellar keys generate "$name" --network $NET --fund
done
ISSUER=$(stellar keys address issuer)

# 3. Settlement token: wrap classic MUSDC as a Soroban asset contract.
# If it is already deployed, look up its id instead.
TOKEN_ID=$(stellar contract asset deploy --asset "MUSDC:$ISSUER" --source issuer --network $NET 2>/dev/null \
  || stellar contract id asset --asset "MUSDC:$ISSUER" --network $NET)

# 4. Upload the vault wasm; vaults are deployed per recipient from this hash.
VAULT_WASM_HASH=$(stellar contract upload --wasm "$WASM" --source sender --network $NET)

# 5. Write .env from the template.
[ -f .env ] || cp .env.example .env
set_var() { sed -i "s|^$1=.*|$1=$2|" .env; }
set_var TOKEN_ID "$TOKEN_ID"
set_var NEXT_PUBLIC_TOKEN_ID "$TOKEN_ID"
set_var VAULT_WASM_HASH "$VAULT_WASM_HASH"
set_var NEXT_PUBLIC_VAULT_WASM_HASH "$VAULT_WASM_HASH"
set_var RELAYER_SECRET "$(stellar keys secret relayer)"

echo "TOKEN_ID=$TOKEN_ID"
echo "VAULT_WASM_HASH=$VAULT_WASM_HASH"
echo ".env written. Next: deploy a vault per recipient (see INTEGRATION.md section 4)."

# ponytail: GBPT/MUSDC DEX liquidity for path payments (INTEGRATION.md section 3)
# is not seeded here; add when the funding flow is built.
