import { keccak_256 } from "@noble/hashes/sha3.js";
import { isValidEthereumAddress } from "./validation";

const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const UINT256_DECIMAL_RE = /^[0-9]+$/;
const UINT256_HEX_RE = /^0x[0-9a-fA-F]+$/;
const MAX_UINT256 = (1n << 256n) - 1n;

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "0x";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function uint256ToBytes32(value: bigint): Uint8Array {
  const hex = value.toString(16).padStart(64, "0");
  return hexToBytes(hex);
}

export function parseUint256(raw: unknown): bigint | null {
  if (typeof raw === "bigint") {
    return raw >= 0n && raw <= MAX_UINT256 ? raw : null;
  }
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0 || !Number.isSafeInteger(raw)) {
      return null;
    }
    return BigInt(raw);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (UINT256_DECIMAL_RE.test(trimmed)) {
      const value = BigInt(trimmed);
      return value <= MAX_UINT256 ? value : null;
    }
    if (UINT256_HEX_RE.test(trimmed)) {
      const value = BigInt(trimmed);
      return value <= MAX_UINT256 ? value : null;
    }
  }
  return null;
}

export function isValidBytes32(value: unknown): value is string {
  return typeof value === "string" && BYTES32_RE.test(value.trim());
}

/**
 * Computes the EIP-918 mint digest:
 * keccak256(abi.encodePacked(bytes32 challengeNumber, address minerAddress, uint256 nonce))
 * Total packed payload length: 32 + 20 + 32 = 84 bytes.
 */
export function computeMintDigest(
  challengeNumber: string,
  minerAddress: string,
  nonce: bigint,
): string {
  const payload = new Uint8Array(84);
  payload.set(hexToBytes(challengeNumber.trim()), 0);
  payload.set(hexToBytes(minerAddress.trim()), 32);
  payload.set(uint256ToBytes32(nonce), 52);
  return bytesToHex(keccak_256(payload));
}

export interface Eip918VerifyInput {
  challengeNumber: string;
  minerAddress: string;
  nonce: bigint;
  miningTarget: bigint;
  expectedDigest?: string;
}

export interface Eip918VerifyResult {
  valid: boolean;
  digest: string;
  digestDecimal: string;
  miningTarget: string;
  meetsTarget: boolean;
  digestMatches: boolean;
}

export type ParseEip918Result =
  | { ok: true; input: Eip918VerifyInput }
  | { ok: false; status: number; error: string };

export async function parseEip918VerifyInput(request: Request): Promise<ParseEip918Result> {
  let raw: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, error: "JSON body must be an object" };
    }
    raw = body as Record<string, unknown>;
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON body" };
  }

  const challengeNumber = raw.challengeNumber;
  if (!isValidBytes32(challengeNumber)) {
    return { ok: false, status: 400, error: "challengeNumber must be a 0x-prefixed 32-byte hex string" };
  }

  const minerAddress =
    typeof raw.minerAddress === "string" ? raw.minerAddress.trim() : "";
  if (!isValidEthereumAddress(minerAddress)) {
    return { ok: false, status: 400, error: "Invalid minerAddress format" };
  }

  const nonce = parseUint256(raw.nonce);
  if (nonce === null) {
    return { ok: false, status: 400, error: "nonce must be a valid uint256 decimal or hex string" };
  }

  const miningTarget = parseUint256(raw.miningTarget);
  if (miningTarget === null) {
    return {
      ok: false,
      status: 400,
      error: "miningTarget must be a valid uint256 decimal or hex string",
    };
  }

  let expectedDigest: string | undefined;
  if (raw.expectedDigest !== undefined && raw.expectedDigest !== null && raw.expectedDigest !== "") {
    if (!isValidBytes32(raw.expectedDigest)) {
      return {
        ok: false,
        status: 400,
        error: "expectedDigest must be a 0x-prefixed 32-byte hex string",
      };
    }
    expectedDigest = raw.expectedDigest.trim().toLowerCase();
  }

  return {
    ok: true,
    input: {
      challengeNumber: challengeNumber.trim().toLowerCase(),
      minerAddress: minerAddress.toLowerCase(),
      nonce,
      miningTarget,
      expectedDigest,
    },
  };
}

/**
 * Read-only equivalent of EIP-918 checkMintSolution() digest/target verification.
 */
export function checkMintSolution(input: Eip918VerifyInput): Eip918VerifyResult {
  const digest = computeMintDigest(input.challengeNumber, input.minerAddress, input.nonce);
  const digestValue = BigInt(digest);
  const meetsTarget = digestValue <= input.miningTarget;
  const digestMatches =
    input.expectedDigest === undefined || digest === input.expectedDigest.toLowerCase();

  return {
    valid: meetsTarget && digestMatches,
    digest,
    digestDecimal: digestValue.toString(10),
    miningTarget: input.miningTarget.toString(10),
    meetsTarget,
    digestMatches,
  };
}
