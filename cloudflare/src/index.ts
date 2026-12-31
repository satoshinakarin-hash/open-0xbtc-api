import { routeAgentRequest } from "agents";
import { MintIndexerAgent } from "./agent";
import { findERC20Mints } from "./db";
import { checkMintSolution, parseEip918VerifyInput } from "./eip918";
import type { Env, ERC20MintOutput } from "./types";
import { DEFAULT_MAINNET_CONTRACT, parseMintQueryInput } from "./validation";

export { MintIndexerAgent };

const CACHE_TTL_SECONDS = 60;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function buildMintCacheKey(
  contractAddress: string,
  startEpoch: number | undefined,
  size: number,
  spacing: number,
): string {
  return `mints:v1:${contractAddress}:${startEpoch ?? "latest"}:${size}:${spacing}`;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    try {
      // Agents SDK WebSocket / RPC routing: /agents/<agent-name>/<instance-name>
      if (url.pathname.startsWith("/agents/")) {
        const agentResponse = await routeAgentRequest(request, env);
        if (agentResponse) {
          return agentResponse;
        }
        return jsonResponse({ success: false, error: "Agent not found" }, 404);
      }

      if (request.method === "GET" && url.pathname === "/api/ping") {
        return jsonResponse({ success: true, data: "pong" });
      }

      if (
        request.method === "POST" &&
        (url.pathname === "/api/mints" || url.pathname === "/api/mints/")
      ) {
        const defaultContract = env.DEFAULT_CONTRACT_ADDRESS || DEFAULT_MAINNET_CONTRACT;
        const parsed = await parseMintQueryInput(request, defaultContract);

        if (!parsed.ok) {
          return jsonResponse({ success: false, error: parsed.error }, parsed.status);
        }

        const { contractAddress, startEpoch, size, spacing } = parsed.input;
        const cacheKey = buildMintCacheKey(contractAddress, startEpoch, size, spacing);

        const cached = await env.MINT_CACHE.get(cacheKey, "json");
        if (cached) {
          return jsonResponse(
            {
              success: true,
              input: parsed.rawInput,
              output: cached as ERC20MintOutput[],
            },
            200,
            { "X-Cache": "HIT" },
          );
        }

        const results = await findERC20Mints(
          env.DB,
          contractAddress,
          startEpoch,
          size,
          spacing,
        );

        ctx.waitUntil(
          env.MINT_CACHE.put(cacheKey, JSON.stringify(results), {
            expirationTtl: CACHE_TTL_SECONDS,
          }),
        );

        return jsonResponse(
          {
            success: true,
            input: parsed.rawInput,
            output: results,
          },
          200,
          { "X-Cache": "MISS" },
        );
      }

      if (
        request.method === "POST" &&
        (url.pathname === "/api/eip918/verify" || url.pathname === "/api/eip918/verify/")
      ) {
        const parsed = await parseEip918VerifyInput(request);
        if (!parsed.ok) {
          return jsonResponse({ success: false, error: parsed.error }, parsed.status);
        }
        const result = checkMintSolution(parsed.input);
        return jsonResponse({ success: true, result });
      }

      return jsonResponse({ success: false, error: "Not found" }, 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Internal server error";
      console.error(
        JSON.stringify({
          event: "worker_request_error",
          method: request.method,
          path: url.pathname,
          error: message,
        }),
      );
      return jsonResponse({ success: false, error: "Internal server error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
