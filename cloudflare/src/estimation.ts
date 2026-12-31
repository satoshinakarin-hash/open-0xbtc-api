/**
 * Pure BigInt port of server/tasks/mint-estimate-tasks.ts.
 * Eliminates bignumber.js and web3 runtime overhead in Cloudflare Workers.
 */

export const MINIMUM_TARGET = 2n ** 16n;
export const MAXIMUM_TARGET = 2n ** 234n;
export const DEPLOYMENT_BLOCK = 5039000n;
export const EPOCHS_PER_ERA = 1024n;
export const TARGET_ETH_BLOCKS_PER_DIFF_PERIOD = EPOCHS_PER_ERA * 60n;
export const ETH_BLOCK_SOLVE_TIME_SECONDS = 15n;
export const DIFFICULTY_FACTOR = 4194304n; // 2^22

export function limitLessThan(a: bigint, b: bigint): bigint {
  return a > b ? b : a;
}

export interface DifficultyEstimate {
  miningTarget: bigint;
  difficulty: bigint;
}

/**
 * Estimates the 0xBTC mining target and difficulty for a given difficulty adjustment era.
 * Matches integer floor rounding behavior from MintEstimateTasks.estimateDifficultyTargetForEra.
 */
export function estimateDifficultyTargetForEra(
  eraCount: number,
  firstBlockNumber: bigint,
  lastBlockNumber: bigint,
  previousTarget: bigint,
  deploymentBlock: bigint = DEPLOYMENT_BLOCK,
): DifficultyEstimate {
  if (eraCount === 0) {
    return { miningTarget: MAXIMUM_TARGET, difficulty: 1n };
  }

  let ethBlocksSinceLastDifficultyPeriod =
    eraCount === 1 ? lastBlockNumber - deploymentBlock : lastBlockNumber - firstBlockNumber;

  if (ethBlocksSinceLastDifficultyPeriod <= 0n) {
    ethBlocksSinceLastDifficultyPeriod = 1n;
  }

  let miningTarget = previousTarget;

  if (ethBlocksSinceLastDifficultyPeriod < TARGET_ETH_BLOCKS_PER_DIFF_PERIOD) {
    const excessBlockPct =
      (TARGET_ETH_BLOCKS_PER_DIFF_PERIOD * 100n) / ethBlocksSinceLastDifficultyPeriod;
    const excessBlockPctExtra = limitLessThan(excessBlockPct - 100n, 1000n);
    miningTarget = miningTarget - (miningTarget / 2000n) * excessBlockPctExtra;
  } else {
    const shortageBlockPct =
      (ethBlocksSinceLastDifficultyPeriod * 100n) / TARGET_ETH_BLOCKS_PER_DIFF_PERIOD;
    const shortageBlockPctExtra = limitLessThan(shortageBlockPct - 100n, 1000n);
    miningTarget = miningTarget + (miningTarget / 2000n) * shortageBlockPctExtra;
  }

  if (miningTarget < MINIMUM_TARGET) {
    miningTarget = MINIMUM_TARGET;
  } else if (miningTarget > MAXIMUM_TARGET) {
    miningTarget = MAXIMUM_TARGET;
  }

  const difficulty = MAXIMUM_TARGET / miningTarget;
  return { miningTarget, difficulty };
}

/**
 * Estimates the N-mint moving average hashrate in H/s using exact BigInt arithmetic.
 * Returns null if the block span is non-positive or averageBlockSpan is invalid.
 */
export function estimateHashrateForMint(
  startBlockNumber: bigint,
  endBlockNumber: bigint,
  eraDifficulty: bigint,
  averageBlockSpan: bigint = 8n,
): bigint | null {
  if (averageBlockSpan <= 0n || eraDifficulty <= 0n) {
    return null;
  }

  const blockNumberDelta = endBlockNumber - startBlockNumber;
  if (blockNumberDelta <= 0n) {
    return null;
  }

  const denominator = blockNumberDelta * ETH_BLOCK_SOLVE_TIME_SECONDS;
  return (eraDifficulty * DIFFICULTY_FACTOR * averageBlockSpan) / denominator;
}
