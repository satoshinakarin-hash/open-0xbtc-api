# open-0xbtc-api Cloudflare Worker

API-only Cloudflare Worker port of [open-0xbtc-api](../README.md), living alongside the legacy `server/` and `src/` code without modifying them.

## Architecture

- **HTTP Worker** (`src/index.ts`)
  - `GET /api/ping` → `{ success: true, data: "pong" }`
  - `POST /api/mints` → JSON, `multipart/form-data`, or `application/x-www-form-urlencoded`; strict Ethereum address validation; `size <= 500`; results sorted by `epochCount DESC`
  - `POST /api/eip918/verify` → read-only EIP-918 `getMintDigest` / `checkMintSolution` verifier (`keccak256(challengeNumber, minerAddress, nonce) <= miningTarget`)
  - `/agents/*` → Cloudflare Agents SDK routing (`MintIndexerAgent`)
- **D1 (`DB`)** (`schema.sql`, `src/db.ts`)
  - Stores `erc20_mints`, `erc20_difficulty_eras`, `erc20_balances`, `erc20_transfers`, and `erc20_approvals`
  - Large 256-bit integers are stored as `TEXT` to preserve exact precision
- **Workers KV (`MINT_CACHE`)**
  - Read-through cache for `POST /api/mints` responses (60s TTL, `X-Cache: HIT | MISS`)
- **Agents SDK Durable Object (`MintIndexerAgent`)** (`src/agent.ts`)
  - SQLite-backed state replacing the legacy 1s `SingletonLoopMethod` loops
  - `@callable()` RPC methods: `getStatus()`, `schedulePolling(intervalSeconds)`, `triggerEstimation()`
  - Uses pure `BigInt` math (`src/estimation.ts`) matching `server/tasks/mint-estimate-tasks.ts`

## Local Development

```bash
cd cloudflare
npm install --no-audit --no-fund
npm run db:migrate:local
npm run typecheck
npm test
npm run dev
```

Local RPC secret (optional, never committed):

```bash
# .dev.vars
WEB3_RPC_URL=https://eth-mainnet.g.alchemy.com/v2/YOUR_KEY
```

## Production Provisioning

1. Replace the placeholder IDs in `wrangler.jsonc` with real resources:
   ```bash
   npx wrangler d1 create open-0xbtc-api
   npx wrangler kv namespace create MINT_CACHE
   ```
2. Apply schema to production D1:
   ```bash
   npx wrangler d1 execute DB --remote --file=./schema.sql
   ```
3. Configure the RPC provider secret:
   ```bash
   npx wrangler secret put WEB3_RPC_URL
   ```
4. Deploy:
   ```bash
   npm run deploy
   ```

## Optional Extensions: K2 Streams & Basin

`src/types.ts` declares optional bindings (`K2_MINTS`, `BASIN_PIPELINE`) so `MintIndexerAgent` automatically forwards enriched mint events when attached—without forcing fake IDs in `wrangler.jsonc`.

- **K2 Streams** (durable event log):
  - Create a stream using the current K2 docs (`https://developers.cloudflare.com/k2/`) and add the producer binding named `K2_MINTS` to `wrangler.jsonc`.
- **Basin Pipelines / Catalog / SQL** (Apache Iceberg analytics in R2):
  - Provision via `wrangler basin pipelines`, `wrangler basin catalog`, and `wrangler basin sql` (`https://developers.cloudflare.com/basin/`), then attach the pipeline binding named `BASIN_PIPELINE`.
