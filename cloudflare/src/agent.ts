import { Agent, callable } from "agents";
import {
  findDifficultyEra,
  findLatestDifficultyEra,
  findLatestMintEpoch,
  findMintByEpoch,
  updateMintEstimates,
  upsertDifficultyEra,
} from "./db";
import {
  DEPLOYMENT_BLOCK,
  EPOCHS_PER_ERA,
  estimateDifficultyTargetForEra,
  estimateHashrateForMint,
} from "./estimation";
import type { Env, IndexerState } from "./types";
import { DEFAULT_MAINNET_CONTRACT, normalizeAddress } from "./validation";

const EPOCHS_PER_ERA_NUM = Number(EPOCHS_PER_ERA);
const HASHRATE_AVG_SPAN = 8;

/**
 * Durable Object agent replacing the legacy 1s SingletonLoopMethod loops
 * in server/server.ts with SQLite-backed state, @callable() RPC, and alarms.
 */
export class MintIndexerAgent extends Agent<Env, IndexerState> {
  initialState: IndexerState = {
    contractAddress: normalizeAddress(DEFAULT_MAINNET_CONTRACT),
    lastIndexedBlock: Number(DEPLOYMENT_BLOCK),
    lastEstimatedEra: 0,
    lastEstimatedEpoch: 2,
    lastRunAt: null,
    pollIntervalSeconds: null,
    status: "idle",
    lastError: null,
  };

  @callable()
  getStatus(): IndexerState {
    return this.state;
  }

  @callable()
  async schedulePolling(intervalSeconds: number = 60): Promise<IndexerState> {
    const clamped = Math.max(10, Math.min(Math.trunc(intervalSeconds), 3600));
    await this.scheduleEvery(clamped, "runEstimationCycle");
    this.setState({
      ...this.state,
      pollIntervalSeconds: clamped,
    });
    return this.state;
  }

  @callable()
  async triggerEstimation(): Promise<{
    erasUpdated: number;
    mintsUpdated: number;
    state: IndexerState;
  }> {
    return this.runEstimationCycle();
  }

  async runEstimationCycle(): Promise<{
    erasUpdated: number;
    mintsUpdated: number;
    state: IndexerState;
  }> {
    const contractAddress = normalizeAddress(
      this.env.DEFAULT_CONTRACT_ADDRESS || this.state.contractAddress,
    );

    this.setState({
      ...this.state,
      contractAddress,
      status: "running",
      lastError: null,
    });

    try {
      const erasUpdated = await this.estimateRemainingEras(contractAddress);
      const mintsUpdated = await this.estimateRemainingHashrates(contractAddress);

      const lastEstimatedEra = await findLatestDifficultyEra(this.env.DB, contractAddress);
      const lastEstimatedEpoch = await findLatestMintEpoch(this.env.DB, contractAddress);

      const nextState: IndexerState = {
        ...this.state,
        contractAddress,
        lastEstimatedEra,
        lastEstimatedEpoch,
        lastRunAt: Date.now(),
        status: "idle",
        lastError: null,
      };
      this.setState(nextState);

      console.log(
        JSON.stringify({
          event: "estimation_cycle_complete",
          contractAddress,
          erasUpdated,
          mintsUpdated,
          lastEstimatedEra,
          lastEstimatedEpoch,
        }),
      );

      return { erasUpdated, mintsUpdated, state: nextState };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown estimation error";
      this.setState({
        ...this.state,
        status: "error",
        lastRunAt: Date.now(),
        lastError: message,
      });
      console.error(
        JSON.stringify({
          event: "estimation_cycle_error",
          contractAddress,
          error: message,
        }),
      );
      throw error;
    }
  }

  private async estimateRemainingEras(contractAddress: string): Promise<number> {
    let era = await findLatestDifficultyEra(this.env.DB, contractAddress);
    let updated = 0;

    while (true) {
      if (era === 0) {
        const { miningTarget, difficulty } = estimateDifficultyTargetForEra(0, 0n, 0n, 0n);
        await upsertDifficultyEra(this.env.DB, {
          contract_address: contractAddress,
          difficulty_era: 0,
          estimated_difficulty_target: miningTarget.toString(),
          estimated_difficulty: difficulty.toString(),
        });
        updated++;
        era++;
        continue;
      }

      const initialEpoch = Math.max(2, (era - 1) * EPOCHS_PER_ERA_NUM);
      const finalEpoch = era * EPOCHS_PER_ERA_NUM;

      const firstRow = await findMintByEpoch(this.env.DB, contractAddress, initialEpoch);
      const lastRow = await findMintByEpoch(this.env.DB, contractAddress, finalEpoch);
      if (!firstRow || !lastRow) {
        break;
      }

      const prevEra = await findDifficultyEra(this.env.DB, contractAddress, era - 1);
      if (!prevEra) {
        break;
      }

      const { miningTarget, difficulty } = estimateDifficultyTargetForEra(
        era,
        BigInt(firstRow.block_number),
        BigInt(lastRow.block_number),
        BigInt(prevEra.estimated_difficulty_target),
      );

      await upsertDifficultyEra(this.env.DB, {
        contract_address: contractAddress,
        difficulty_era: era,
        estimated_difficulty_target: miningTarget.toString(),
        estimated_difficulty: difficulty.toString(),
      });

      updated++;
      era++;
    }

    return updated;
  }

  private async estimateRemainingHashrates(contractAddress: string): Promise<number> {
    const latestEpoch = await findLatestMintEpoch(this.env.DB, contractAddress);
    let epochCount = latestEpoch >= 2 ? latestEpoch : 2;
    let updated = 0;

    while (true) {
      const endRow = await findMintByEpoch(this.env.DB, contractAddress, epochCount);
      if (!endRow) {
        break;
      }

      const startEpochCount = epochCount - HASHRATE_AVG_SPAN;
      if (startEpochCount >= 2) {
        const startRow = await findMintByEpoch(this.env.DB, contractAddress, startEpochCount);
        const eraCount = Math.floor(epochCount / EPOCHS_PER_ERA_NUM);
        const eraData = await findDifficultyEra(this.env.DB, contractAddress, eraCount);

        if (startRow && eraData) {
          const hashrate = estimateHashrateForMint(
            BigInt(startRow.block_number),
            BigInt(endRow.block_number),
            BigInt(eraData.estimated_difficulty),
            BigInt(HASHRATE_AVG_SPAN),
          );

          if (hashrate !== null) {
            await updateMintEstimates(
              this.env.DB,
              contractAddress,
              epochCount,
              hashrate.toString(),
              eraData.estimated_difficulty,
              eraData.estimated_difficulty_target,
            );
            updated++;

            // Forward enriched mint events to optional K2 / Basin bindings if configured.
            await this.emitOptionalStreams({
              contractAddress,
              epochCount,
              blockNumber: endRow.block_number,
              hashrate_avg8mint: hashrate.toString(),
              estimatedDifficulty: eraData.estimated_difficulty,
              estimatedDifficultyTarget: eraData.estimated_difficulty_target,
              updatedAt: Date.now(),
            });
          }
        }
      }

      epochCount++;
    }

    return updated;
  }

  private async emitOptionalStreams(record: Record<string, unknown>): Promise<void> {
    if (this.env.K2_MINTS) {
      await this.env.K2_MINTS.send([{ value: JSON.stringify(record) }]);
    }
    if (this.env.BASIN_PIPELINE) {
      await this.env.BASIN_PIPELINE.send([record]);
    }
  }
}
