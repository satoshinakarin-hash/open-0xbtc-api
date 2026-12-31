import type { ERC20DifficultyEraRow, ERC20MintOutput, ERC20MintRow } from "./types";

export function toMintOutput(row: ERC20MintRow): ERC20MintOutput {
  return {
    contractAddress: row.contract_address,
    epochCount: row.epoch_count,
    accountAddress: row.account_address,
    amount: row.amount,
    blockNumber: row.block_number,
    lastUpdatedAt: row.last_updated_at,
    hashrate_avg8mint: row.hashrate_avg8mint,
    estimatedDifficulty: row.estimated_difficulty,
    estimatedDifficultyTarget: row.estimated_difficulty_target,
  };
}

export async function findLatestMintEpoch(
  db: D1Database,
  contractAddress: string,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT epoch_count
       FROM erc20_mints
       WHERE contract_address = ?1 AND hashrate_avg8mint IS NOT NULL
       ORDER BY epoch_count DESC
       LIMIT 1`,
    )
    .bind(contractAddress)
    .first<{ epoch_count: number }>();

  return row?.epoch_count ?? 0;
}

export async function findMintByEpoch(
  db: D1Database,
  contractAddress: string,
  epochCount: number,
): Promise<ERC20MintRow | null> {
  return db
    .prepare(
      `SELECT contract_address, epoch_count, account_address, amount, block_number,
              last_updated_at, hashrate_avg8mint, estimated_difficulty, estimated_difficulty_target
       FROM erc20_mints
       WHERE contract_address = ?1 AND epoch_count = ?2
       LIMIT 1`,
    )
    .bind(contractAddress, epochCount)
    .first<ERC20MintRow>();
}

/**
 * Returns requested epochs in descending order (fixes missing sort in legacy APIController.ts).
 */
export async function findERC20Mints(
  db: D1Database,
  contractAddress: string,
  startEpoch: number | undefined,
  size: number,
  spacing: number,
): Promise<ERC20MintOutput[]> {
  const resolvedStart =
    startEpoch !== undefined ? startEpoch : await findLatestMintEpoch(db, contractAddress);

  const epochArray: number[] = [];
  let nextEpoch = resolvedStart;
  for (let i = 0; i < size; i++) {
    if (nextEpoch < 0) break;
    epochArray.push(nextEpoch);
    nextEpoch -= spacing;
  }

  if (epochArray.length === 0) {
    return [];
  }

  // D1 has a bound-parameter cap per statement; chunk large IN clauses cleanly.
  const CHUNK_SIZE = 90;
  const rows: ERC20MintRow[] = [];

  for (let i = 0; i < epochArray.length; i += CHUNK_SIZE) {
    const chunk = epochArray.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map((_, idx) => `?${idx + 2}`).join(", ");
    const result = await db
      .prepare(
        `SELECT contract_address, epoch_count, account_address, amount, block_number,
                last_updated_at, hashrate_avg8mint, estimated_difficulty, estimated_difficulty_target
         FROM erc20_mints
         WHERE contract_address = ?1 AND epoch_count IN (${placeholders})
         ORDER BY epoch_count DESC`,
      )
      .bind(contractAddress, ...chunk)
      .all<ERC20MintRow>();

    if (result.results) {
      rows.push(...result.results);
    }
  }

  rows.sort((a, b) => b.epoch_count - a.epoch_count);
  return rows.map(toMintOutput);
}

export async function findLatestDifficultyEra(
  db: D1Database,
  contractAddress: string,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT difficulty_era
       FROM erc20_difficulty_eras
       WHERE contract_address = ?1
       ORDER BY difficulty_era DESC
       LIMIT 1`,
    )
    .bind(contractAddress)
    .first<{ difficulty_era: number }>();

  return row?.difficulty_era ?? 0;
}

export async function findDifficultyEra(
  db: D1Database,
  contractAddress: string,
  difficultyEra: number,
): Promise<ERC20DifficultyEraRow | null> {
  return db
    .prepare(
      `SELECT contract_address, difficulty_era, estimated_difficulty_target, estimated_difficulty
       FROM erc20_difficulty_eras
       WHERE contract_address = ?1 AND difficulty_era = ?2
       LIMIT 1`,
    )
    .bind(contractAddress, difficultyEra)
    .first<ERC20DifficultyEraRow>();
}

export async function upsertDifficultyEra(
  db: D1Database,
  row: ERC20DifficultyEraRow,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO erc20_difficulty_eras
         (contract_address, difficulty_era, estimated_difficulty_target, estimated_difficulty)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT (contract_address, difficulty_era) DO UPDATE SET
         estimated_difficulty_target = excluded.estimated_difficulty_target,
         estimated_difficulty = excluded.estimated_difficulty`,
    )
    .bind(
      row.contract_address,
      row.difficulty_era,
      row.estimated_difficulty_target,
      row.estimated_difficulty,
    )
    .run();
}

export async function upsertMint(
  db: D1Database,
  mint: Omit<
    ERC20MintRow,
    "hashrate_avg8mint" | "estimated_difficulty" | "estimated_difficulty_target"
  >,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO erc20_mints
         (contract_address, epoch_count, account_address, amount, block_number, last_updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT (contract_address, epoch_count) DO UPDATE SET
         account_address = excluded.account_address,
         amount = excluded.amount,
         block_number = excluded.block_number,
         last_updated_at = excluded.last_updated_at`,
    )
    .bind(
      mint.contract_address,
      mint.epoch_count,
      mint.account_address,
      mint.amount,
      mint.block_number,
      mint.last_updated_at,
    )
    .run();
}

export async function updateMintEstimates(
  db: D1Database,
  contractAddress: string,
  epochCount: number,
  hashrateAvg8Mint: string,
  estimatedDifficulty: string,
  estimatedDifficultyTarget: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE erc20_mints
       SET hashrate_avg8mint = ?3,
           estimated_difficulty = ?4,
           estimated_difficulty_target = ?5
       WHERE contract_address = ?1 AND epoch_count = ?2`,
    )
    .bind(
      contractAddress,
      epochCount,
      hashrateAvg8Mint,
      estimatedDifficulty,
      estimatedDifficultyTarget,
    )
    .run();
}
