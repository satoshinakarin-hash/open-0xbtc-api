import { describe, expect, it, vi } from "vitest";
import {
  DEPLOYMENT_BLOCK,
  MAXIMUM_TARGET,
  MINIMUM_TARGET,
  TARGET_ETH_BLOCKS_PER_DIFF_PERIOD,
  estimateDifficultyTargetForEra,
  estimateHashrateForMint,
} from "../src/estimation";
import {
  DEFAULT_MAINNET_CONTRACT,
  MAX_ROWS_RETURNED,
  isValidEthereumAddress,
  normalizeAddress,
  parseMintQueryInput,
} from "../src/validation";
import { checkMintSolution, computeMintDigest } from "../src/eip918";

vi.mock("agents", () => ({
  Agent: class {},
  callable: () => () => {},
  routeAgentRequest: vi.fn(async () => null),
}));

import worker from "../src/index";
import type { Env, ERC20MintRow } from "../src/types";

function createMockKV() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string, type?: string) => {
      const value = store.get(key) ?? null;
      if (value === null) return null;
      return type === "json" ? JSON.parse(value) : value;
    }),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  } as unknown as KVNamespace & { store: Map<string, string> };
}

function createMockD1(rows: ERC20MintRow[]) {
  return {
    prepare: vi.fn((sql: string) => {
      let bound: unknown[] = [];
      const stmt = {
        bind: (...args: unknown[]) => {
          bound = args;
          return stmt;
        },
        first: async () => {
          if (sql.includes("SELECT epoch_count")) {
            const matching = rows
              .filter(
                (r) =>
                  r.contract_address === bound[0] &&
                  r.hashrate_avg8mint !== null,
              )
              .sort((a, b) => b.epoch_count - a.epoch_count);
            return matching[0] ?? null;
          }
          return null;
        },
        all: async () => {
          const contract = bound[0];
          const epochs = new Set(bound.slice(1));
          const results = rows
            .filter(
              (r) => r.contract_address === contract && epochs.has(r.epoch_count),
            )
            .sort((a, b) => b.epoch_count - a.epoch_count);
          return { results };
        },
        run: async () => ({ success: true }),
      };
      return stmt;
    }),
  } as unknown as D1Database;
}

describe("estimation (pure BigInt port)", () => {
  it("returns MAXIMUM_TARGET and difficulty 1 for era 0", () => {
    const res = estimateDifficultyTargetForEra(0, 0n, 0n, 0n);
    expect(res.miningTarget).toBe(MAXIMUM_TARGET);
    expect(res.difficulty).toBe(1n);
  });

  it("increases difficulty (lowers target) when era 1 finishes faster than target", () => {
    const halfPeriodBlock = DEPLOYMENT_BLOCK + TARGET_ETH_BLOCKS_PER_DIFF_PERIOD / 2n;
    const res = estimateDifficultyTargetForEra(1, 5039071n, halfPeriodBlock, MAXIMUM_TARGET);
    expect(res.miningTarget < MAXIMUM_TARGET).toBe(true);
    expect(res.miningTarget >= MINIMUM_TARGET).toBe(true);
    // 5% target reduction floors MAXIMUM_TARGET / miningTarget to 1n
    expect(res.difficulty).toBe(1n);

    // At max adjustment cap (1000/2000), floor(MAXIMUM_TARGET/2000)*1000 leaves target slightly above 0.5*MAXIMUM_TARGET
    const fastBlock = DEPLOYMENT_BLOCK + TARGET_ETH_BLOCKS_PER_DIFF_PERIOD / 20n;
    const fastRes = estimateDifficultyTargetForEra(1, 5039071n, fastBlock, MAXIMUM_TARGET);
    expect(fastRes.miningTarget).toBe(MAXIMUM_TARGET - (MAXIMUM_TARGET / 2000n) * 1000n);
    expect(fastRes.difficulty).toBe(1n);

    // A second fast era cuts the target in half again, pushing integer difficulty to 3n
    const era2Fast = estimateDifficultyTargetForEra(
      2,
      fastBlock,
      fastBlock + TARGET_ETH_BLOCKS_PER_DIFF_PERIOD / 20n,
      fastRes.miningTarget,
    );
    expect(era2Fast.difficulty).toBe(3n);
  });

  it("decreases difficulty (raises target) up to MAXIMUM_TARGET when era takes longer", () => {
    const prevTarget = MAXIMUM_TARGET / 4n;
    const slowLastBlock = 5100000n + TARGET_ETH_BLOCKS_PER_DIFF_PERIOD * 2n;
    const res = estimateDifficultyTargetForEra(2, 5100000n, slowLastBlock, prevTarget);
    expect(res.miningTarget > prevTarget).toBe(true);
    expect(res.miningTarget <= MAXIMUM_TARGET).toBe(true);
  });

  it("computes 8-mint average hashrate and rejects non-positive spans", () => {
    expect(estimateHashrateForMint(5000n, 5000n, 100n)).toBeNull();
    expect(estimateHashrateForMint(5000n, 4990n, 100n)).toBeNull();
    const rate = estimateHashrateForMint(5000n, 5080n, 100n, 8n);
    expect(rate).toBe((100n * 4194304n * 8n) / (80n * 15n));
  });
});

describe("validation", () => {
  it("validates Ethereum addresses strictly", () => {
    expect(isValidEthereumAddress(DEFAULT_MAINNET_CONTRACT)).toBe(true);
    expect(isValidEthereumAddress("0x1234")).toBe(false);
    expect(isValidEthereumAddress("not-an-address")).toBe(false);
  });

  it("parses JSON body, applies defaults, and caps size at 500", async () => {
    const req = new Request("https://example.com/api/mints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ size: 9999, spacing: 0 }),
    });
    const parsed = await parseMintQueryInput(req, DEFAULT_MAINNET_CONTRACT);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.contractAddress).toBe(normalizeAddress(DEFAULT_MAINNET_CONTRACT));
      expect(parsed.input.size).toBe(MAX_ROWS_RETURNED);
      expect(parsed.input.spacing).toBe(1);
    }
  });

  it("parses multipart/form-data body", async () => {
    const form = new FormData();
    form.set("contractAddress", DEFAULT_MAINNET_CONTRACT);
    form.set("startEpoch", "1024");
    form.set("size", "5");
    form.set("spacing", "2");

    const req = new Request("https://example.com/api/mints", {
      method: "POST",
      body: form,
    });
    const parsed = await parseMintQueryInput(req, DEFAULT_MAINNET_CONTRACT);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.startEpoch).toBe(1024);
      expect(parsed.input.size).toBe(5);
      expect(parsed.input.spacing).toBe(2);
    }
  });

  it("rejects invalid contractAddress with 400", async () => {
    const req = new Request("https://example.com/api/mints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contractAddress: "0xbad" }),
    });
    const parsed = await parseMintQueryInput(req, DEFAULT_MAINNET_CONTRACT);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.status).toBe(400);
    }
  });
});

describe("Worker HTTP routes", () => {
  const sampleRows: ERC20MintRow[] = [
    {
      contract_address: normalizeAddress(DEFAULT_MAINNET_CONTRACT),
      epoch_count: 100,
      account_address: "0x530d92dfb5caa11347f26ee741910dee6eed3208",
      amount: "5000000000",
      block_number: 5040000,
      last_updated_at: 1700000000,
      hashrate_avg8mint: "1000000",
      estimated_difficulty: "1",
      estimated_difficulty_target: MAXIMUM_TARGET.toString(),
    },
    {
      contract_address: normalizeAddress(DEFAULT_MAINNET_CONTRACT),
      epoch_count: 101,
      account_address: "0x530d92dfb5caa11347f26ee741910dee6eed3208",
      amount: "5000000000",
      block_number: 5040060,
      last_updated_at: 1700000900,
      hashrate_avg8mint: "1200000",
      estimated_difficulty: "1",
      estimated_difficulty_target: MAXIMUM_TARGET.toString(),
    },
  ];

  function createCtx() {
    const tasks: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => {
        tasks.push(p);
      },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    return { ctx, flush: () => Promise.all(tasks) };
  }

  it("handles OPTIONS CORS preflight", async () => {
    const kv = createMockKV();
    const env = {
      DB: createMockD1(sampleRows),
      MINT_CACHE: kv,
      DEFAULT_CONTRACT_ADDRESS: DEFAULT_MAINNET_CONTRACT,
    } as unknown as Env;
    const { ctx } = createCtx();

    const res = await worker.fetch(
      new Request("https://example.com/api/mints", { method: "OPTIONS" }),
      env,
      ctx,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("returns pong on GET /api/ping", async () => {
    const kv = createMockKV();
    const env = {
      DB: createMockD1(sampleRows),
      MINT_CACHE: kv,
      DEFAULT_CONTRACT_ADDRESS: DEFAULT_MAINNET_CONTRACT,
    } as unknown as Env;
    const { ctx } = createCtx();

    const res = await worker.fetch(new Request("https://example.com/api/ping"), env, ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: "pong" });
  });

  it("serves POST /api/mints sorted DESC and populates KV read-through cache", async () => {
    const kv = createMockKV();
    const env = {
      DB: createMockD1(sampleRows),
      MINT_CACHE: kv,
      DEFAULT_CONTRACT_ADDRESS: DEFAULT_MAINNET_CONTRACT,
    } as unknown as Env;

    const makeReq = () =>
      new Request("https://example.com/api/mints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ size: 2, spacing: 1 }),
      });

    const first = createCtx();
    const res1 = await worker.fetch(makeReq(), env, first.ctx);
    await first.flush();
    expect(res1.status).toBe(200);
    expect(res1.headers.get("X-Cache")).toBe("MISS");
    const json1 = (await res1.json()) as {
      success: boolean;
      output: Array<{ epochCount: number }>;
    };
    expect(json1.success).toBe(true);
    expect(json1.output.map((r) => r.epochCount)).toEqual([101, 100]);

    const second = createCtx();
    const res2 = await worker.fetch(makeReq(), env, second.ctx);
    expect(res2.status).toBe(200);
    expect(res2.headers.get("X-Cache")).toBe("HIT");
    const json2 = (await res2.json()) as { output: Array<{ epochCount: number }> };
    expect(json2.output.map((r) => r.epochCount)).toEqual([101, 100]);
  });

  it("returns 400 on invalid contractAddress", async () => {
    const kv = createMockKV();
    const env = {
      DB: createMockD1(sampleRows),
      MINT_CACHE: kv,
      DEFAULT_CONTRACT_ADDRESS: DEFAULT_MAINNET_CONTRACT,
    } as unknown as Env;
    const { ctx } = createCtx();

    const res = await worker.fetch(
      new Request("https://example.com/api/mints", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contractAddress: "invalid" }),
      }),
      env,
      ctx,
    );
    expect(res.status).toBe(400);
  });

  it("returns 404 on unknown routes", async () => {
    const kv = createMockKV();
    const env = {
      DB: createMockD1(sampleRows),
      MINT_CACHE: kv,
      DEFAULT_CONTRACT_ADDRESS: DEFAULT_MAINNET_CONTRACT,
    } as unknown as Env;
    const { ctx } = createCtx();

    const res = await worker.fetch(new Request("https://example.com/unknown"), env, ctx);
    expect(res.status).toBe(404);
  });

  it("verifies valid and invalid EIP-918 solutions via POST /api/eip918/verify", async () => {
    const kv = createMockKV();
    const env = {
      DB: createMockD1(sampleRows),
      MINT_CACHE: kv,
      DEFAULT_CONTRACT_ADDRESS: DEFAULT_MAINNET_CONTRACT,
    } as unknown as Env;

    const challenge = "0x" + "ab".repeat(32);
    const miner = "0x530d92dfb5caa11347f26ee741910dee6eed3208";
    const digest = computeMintDigest(challenge, miner, 42n);
    const digestBigInt = BigInt(digest);

    // Valid: target equals digest, expectedDigest matches
    const okCtx = createCtx();
    const okRes = await worker.fetch(
      new Request("https://example.com/api/eip918/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeNumber: challenge,
          minerAddress: miner,
          nonce: "42",
          miningTarget: digestBigInt.toString(10),
          expectedDigest: digest,
        }),
      }),
      env,
      okCtx.ctx,
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      success: boolean;
      result: { valid: boolean; digest: string; meetsTarget: boolean; digestMatches: boolean };
    };
    expect(okJson.success).toBe(true);
    expect(okJson.result.valid).toBe(true);
    expect(okJson.result.digest).toBe(digest);
    expect(okJson.result.meetsTarget).toBe(true);
    expect(okJson.result.digestMatches).toBe(true);

    // Invalid: target is strictly below digest
    const failTarget = checkMintSolution({
      challengeNumber: challenge,
      minerAddress: miner,
      nonce: 42n,
      miningTarget: digestBigInt - 1n,
      expectedDigest: digest,
    });
    expect(failTarget.valid).toBe(false);
    expect(failTarget.meetsTarget).toBe(false);

    // Invalid: mismatched expectedDigest
    const failDigest = checkMintSolution({
      challengeNumber: challenge,
      minerAddress: miner,
      nonce: 42n,
      miningTarget: (1n << 256n) - 1n,
      expectedDigest: "0x" + "00".repeat(32),
    });
    expect(failDigest.valid).toBe(false);
    expect(failDigest.digestMatches).toBe(false);

    // Invalid input -> 400
    const badCtx = createCtx();
    const badRes = await worker.fetch(
      new Request("https://example.com/api/eip918/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeNumber: "0x1234", minerAddress: miner, nonce: "1", miningTarget: "1" }),
      }),
      env,
      badCtx.ctx,
    );
    expect(badRes.status).toBe(400);
  });
});
