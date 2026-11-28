// Load the repo-root .env (written by scripts/deploy-testnet.sh). Absent on Vercel, where
// variables come from the project settings.
try {
  process.loadEnvFile("../.env");
} catch {}

/** @type {import('next').NextConfig} */
module.exports = {};
