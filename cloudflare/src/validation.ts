import type { MintQueryInput } from "./types";

export const MAX_ROWS_RETURNED = 500;
export const DEFAULT_MAINNET_CONTRACT = "0xB6eD7644C69416d67B522e20bC294A9a9B405B31";

const ETH_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function isValidEthereumAddress(value: string): boolean {
  return ETH_ADDRESS_RE.test(value);
}

/**
 * Canonical lowercase form used for D1 primary keys and KV cache keys.
 */
export function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

function parsePositiveInt(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  const parsed = typeof raw === "number" ? Math.trunc(raw) : parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) {
    return undefined;
  }
  return parsed;
}

export type ParseMintQueryResult =
  | { ok: true; input: MintQueryInput; rawInput: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/**
 * Parses POST /api/mints input from JSON, multipart/form-data,
 * or application/x-www-form-urlencoded bodies.
 */
export async function parseMintQueryInput(
  request: Request,
  defaultContract: string = DEFAULT_MAINNET_CONTRACT,
): Promise<ParseMintQueryResult> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  let raw: Record<string, unknown> = {};

  try {
    if (contentType.includes("application/json")) {
      const body: unknown = await request.json();
      if (body && typeof body === "object" && !Array.isArray(body)) {
        raw = body as Record<string, unknown>;
      } else if (body !== null) {
        return { ok: false, status: 400, error: "JSON body must be an object" };
      }
    } else if (
      contentType.includes("multipart/form-data") ||
      contentType.includes("application/x-www-form-urlencoded")
    ) {
      const formData = await request.formData();
      formData.forEach((value, key) => {
        if (typeof value === "string") {
          raw[key] = value;
        }
      });
    } else {
      const text = await request.text();
      if (text.trim().length > 0) {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          raw = parsed as Record<string, unknown>;
        } else {
          return { ok: false, status: 400, error: "Request body must be a JSON object" };
        }
      }
    }
  } catch {
    return { ok: false, status: 400, error: "Invalid request body" };
  }

  const rawContract =
    typeof raw.contractAddress === "string" && raw.contractAddress.trim().length > 0
      ? raw.contractAddress.trim()
      : defaultContract;

  if (!isValidEthereumAddress(rawContract)) {
    return { ok: false, status: 400, error: "Invalid contractAddress format" };
  }

  const parsedSize = parsePositiveInt(raw.size);
  const parsedSpacing = parsePositiveInt(raw.spacing);
  const parsedStartEpoch = parsePositiveInt(raw.startEpoch);

  const size =
    parsedSize === undefined || parsedSize < 1
      ? 1
      : Math.min(parsedSize, MAX_ROWS_RETURNED);

  const spacing = parsedSpacing === undefined || parsedSpacing < 1 ? 1 : parsedSpacing;

  const startEpoch =
    parsedStartEpoch !== undefined && parsedStartEpoch >= 0 ? parsedStartEpoch : undefined;

  return {
    ok: true,
    input: {
      contractAddress: normalizeAddress(rawContract),
      startEpoch,
      size,
      spacing,
    },
    rawInput: raw,
  };
}
