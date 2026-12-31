import type { AgentNamespace } from "agents";
import type { MintIndexerAgent } from "./agent";

/**
 * Optional structural binding for Cloudflare K2 Streams (durable event log).
 * Configure only when a live K2 stream is provisioned on the target account.
 */
export interface K2ProducerBinding {
  send(records: ReadonlyArray<{ value: string | Uint8Array }>): Promise<void>;
}

/**
 * Optional structural binding for Cloudflare Basin Pipelines ingestion.
 * Configure only when a live Basin pipeline is provisioned on the target account.
 */
export interface BasinPipelineBinding {
  send(records: ReadonlyArray<Record<string, unknown>>): Promise<void>;
}

export interface Env {
  DB: D1Database;
  MINT_CACHE: KVNamespace;
  MintIndexerAgent: AgentNamespace<MintIndexerAgent>;
  DEFAULT_CONTRACT_ADDRESS: string;
  WEB3_RPC_URL?: string;
  K2_MINTS?: K2ProducerBinding;
  BASIN_PIPELINE?: BasinPipelineBinding;
}

export interface ERC20MintRow {
  contract_address: string;
  epoch_count: number;
  account_address: string;
  amount: string;
  block_number: number;
  last_updated_at: number;
  hashrate_avg8mint: string | null;
  estimated_difficulty: string | null;
  estimated_difficulty_target: string | null;
}

export interface ERC20MintOutput {
  contractAddress: string;
  epochCount: number;
  accountAddress: string;
  amount: string;
  blockNumber: number;
  lastUpdatedAt: number;
  hashrate_avg8mint: string | null;
  estimatedDifficulty: string | null;
  estimatedDifficultyTarget: string | null;
}

export interface ERC20DifficultyEraRow {
  contract_address: string;
  difficulty_era: number;
  estimated_difficulty_target: string;
  estimated_difficulty: string;
}

export interface MintQueryInput {
  contractAddress: string;
  startEpoch?: number;
  size: number;
  spacing: number;
}

export interface IndexerState {
  contractAddress: string;
  lastIndexedBlock: number;
  lastEstimatedEra: number;
  lastEstimatedEpoch: number;
  lastRunAt: number | null;
  pollIntervalSeconds: number | null;
  status: "idle" | "running" | "error";
  lastError: string | null;
}
