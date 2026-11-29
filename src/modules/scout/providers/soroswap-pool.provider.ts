import { Injectable, Logger } from "@nestjs/common";
import { nativeToScVal } from "@stellar/stellar-sdk";
import axios from "axios";
import {
  POOL_NETWORKS,
  POOL_PROTOCOLS,
  PoolNetwork,
} from "../../../core/database/pool-identity-backfill";
import { formatRawAmount } from "./decimal-amount.util";
import {
  CatalogAsset,
  NormalizedPoolRecord,
  PoolProvider,
  PoolVolumeObservation,
} from "./pool-provider.types";
import { SorobanRpcClient } from "./soroban-rpc.client";
import { parseSoroswapSwapEvent } from "./soroban-swap-event.parser";

const SOROSWAP_FACTORY_ADDRESSES: Record<PoolNetwork, string> = {
  [POOL_NETWORKS.TESTNET]:
    "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY",
  [POOL_NETWORKS.MAINNET]:
    "CA4HEQTL2WPEUYKYKCDOHCDNIV4QHNJ7EL4J4NQ6VADP7SYHVRYZ7AW2",
};

const SOROSWAP_API_URL = "https://api.soroswap.finance/pools";
const SOROSWAP_DEFAULT_FEE_BP = 30;
const API_TIMEOUT_MS = 10_000;
const MAX_FACTORY_PAIRS_PER_SYNC = 20;
const SECONDS_24H = 86_400;

@Injectable()
export class SoroswapPoolProvider implements PoolProvider {
  readonly protocol = POOL_PROTOCOLS.SOROSWAP;
  private readonly logger = new Logger(SoroswapPoolProvider.name);

  constructor(private readonly sorobanRpc: SorobanRpcClient) {}

  async fetchPools(
    network: PoolNetwork,
    cursor?: string | null,
  ): Promise<{
    pools: NormalizedPoolRecord[];
    isCompleteScan: boolean;
    nextCursor: string | null;
  }> {
    const apiKey = process.env.SOROSWAP_API_KEY?.trim();
    if (apiKey) {
      const apiPools = await this.fetchFromApi(network, apiKey, cursor);
      if (apiPools !== null) {
        return apiPools;
      }
    }

    return this.fetchFromFactoryRpc(network, cursor);
  }

  private async fetchFromApi(
    network: PoolNetwork,
    apiKey: string,
    cursor?: string | null,
  ): Promise<{
    pools: NormalizedPoolRecord[];
    isCompleteScan: boolean;
    nextCursor: string | null;
  } | null> {
    try {
      const response = await axios.get<Array<{ address: string }>>(
        SOROSWAP_API_URL,
        {
          params: { network, protocol: "soroswap" },
          headers: { Authorization: `Bearer ${apiKey}` },
          timeout: API_TIMEOUT_MS,
        },
      );

      const items = Array.isArray(response.data) ? response.data : [];
      const parsedOffset = cursor ? parseInt(cursor, 10) : 0;
      const offset =
        Number.isFinite(parsedOffset) &&
        parsedOffset >= 0 &&
        parsedOffset < items.length
          ? parsedOffset
          : 0;
      const selected = items.slice(offset, offset + MAX_FACTORY_PAIRS_PER_SYNC);
      const pools: NormalizedPoolRecord[] = [];

      for (const item of selected) {
        if (!item.address) continue;
        const normalized = await this.readAndNormalizePair(
          item.address,
          network,
          "soroswap-api+rpc",
        );
        if (normalized) {
          pools.push(normalized);
        }
      }

      const end = offset + selected.length;
      const isCompleteScan = end >= items.length;
      return {
        pools,
        isCompleteScan,
        nextCursor: isCompleteScan ? null : String(end),
      };
    } catch (err) {
      this.logger.warn(
        `Soroswap API unavailable, falling back to Factory RPC: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private async fetchFromFactoryRpc(
    network: PoolNetwork,
    cursor?: string | null,
  ): Promise<{
    pools: NormalizedPoolRecord[];
    isCompleteScan: boolean;
    nextCursor: string | null;
  }> {
    const factoryId = SOROSWAP_FACTORY_ADDRESSES[network];
    const totalPairsRaw = await this.sorobanRpc.readContract<number | bigint>(
      factoryId,
      "all_pairs_length",
    );
    const totalPairs = Number(totalPairsRaw ?? 0);

    const parsedCursor = cursor ? parseInt(cursor, 10) : NaN;
    const endIndex =
      Number.isFinite(parsedCursor) &&
      parsedCursor >= 0 &&
      parsedCursor < totalPairs
        ? parsedCursor
        : totalPairs - 1;
    const startIndex = Math.max(0, endIndex - MAX_FACTORY_PAIRS_PER_SYNC + 1);
    const pools: NormalizedPoolRecord[] = [];

    for (let i = endIndex; i >= startIndex; i--) {
      try {
        const pairAddress = await this.sorobanRpc.readContract<string>(
          factoryId,
          "all_pairs",
          [nativeToScVal(i, { type: "u32" })],
        );
        if (!pairAddress) continue;

        const normalized = await this.readAndNormalizePair(
          pairAddress,
          network,
          "soroswap-factory-rpc",
        );
        if (normalized) {
          pools.push(normalized);
        }
      } catch (err) {
        this.logger.warn(
          `Soroswap pair[${i}] RPC read failed: ${(err as Error).message}`,
        );
      }
    }

    const isCompleteScan = startIndex === 0;
    const nextCursor = isCompleteScan ? null : String(startIndex - 1);

    return {
      pools,
      isCompleteScan,
      nextCursor,
    };
  }

  async readAndNormalizePair(
    pairAddress: string,
    network: PoolNetwork,
    source: string,
  ): Promise<NormalizedPoolRecord | null> {
    const [token0, token1, reservesRaw, totalSupplyRaw, lpDecimalsRaw] =
      await Promise.all([
        this.sorobanRpc.readContract<string>(pairAddress, "token_0"),
        this.sorobanRpc.readContract<string>(pairAddress, "token_1"),
        this.sorobanRpc.readContract<bigint[]>(pairAddress, "get_reserves"),
        this.sorobanRpc.readContract<bigint>(pairAddress, "total_supply"),
        this.sorobanRpc
          .readContract<number>(pairAddress, "decimals")
          .catch(() => 7),
      ]);

    if (
      !token0 ||
      !token1 ||
      !Array.isArray(reservesRaw) ||
      reservesRaw.length < 2
    ) {
      return null;
    }

    const [meta0, meta1] = await Promise.all([
      this.sorobanRpc.readTokenMetadata(token0),
      this.sorobanRpc.readTokenMetadata(token1),
    ]);

    const assetA = this.buildAsset(
      meta0.contractId,
      meta0.symbol,
      meta0.decimals,
    );
    const assetB = this.buildAsset(
      meta1.contractId,
      meta1.symbol,
      meta1.decimals,
    );
    const lpDecimals =
      typeof lpDecimalsRaw === "number" && Number.isFinite(lpDecimalsRaw)
        ? lpDecimalsRaw
        : 7;

    return {
      id: pairAddress,
      network,
      protocol: POOL_PROTOCOLS.SOROSWAP,
      sourcePoolId: pairAddress,
      type: "constant_product",
      feeBp: SOROSWAP_DEFAULT_FEE_BP,
      totalShares: formatRawAmount(totalSupplyRaw ?? 0n, lpDecimals),
      assetA,
      assetB,
      reserveA: formatRawAmount(reservesRaw[0], assetA.decimals),
      reserveB: formatRawAmount(reservesRaw[1], assetB.decimals),
      totalTrustlines: null,
      observedAt: new Date(),
      source,
    };
  }

  async fetch24hVolume(
    pool: NormalizedPoolRecord,
    priceAUsd: number | null,
    priceBUsd: number | null,
  ): Promise<PoolVolumeObservation> {
    const scan = await this.sorobanRpc.fetch24hContractEvents(
      pool.sourcePoolId,
    );

    if (!scan.isCompleteScan) {
      return {
        volume24hUsd: null,
        status: "incomplete",
        observationWindowSeconds: SECONDS_24H,
        observedFrom: scan.observedFrom,
        observedTo: scan.observedTo,
        swapCount: null,
      };
    }

    const swapEvents = scan.events.filter((ev) => {
      const topic0 = String(ev.topics[0] ?? "").toLowerCase();
      return topic0.includes("swap");
    });

    const lpFeeShare = pool.type === "constant_product" ? 1 : null;

    if (swapEvents.length === 0) {
      return {
        volume24hUsd: 0,
        status: "verified_zero",
        observationWindowSeconds: SECONDS_24H,
        observedFrom: scan.observedFrom,
        observedTo: scan.observedTo,
        swapCount: 0,
        lpFeeShare,
      };
    }

    let volumeUsd = 0;
    let unparseableCount = 0;
    let missingPriceCount = 0;

    for (const ev of swapEvents) {
      const parsed = parseSoroswapSwapEvent(ev, pool, priceAUsd, priceBUsd);
      if (parsed.unparseable) {
        unparseableCount++;
      } else if (parsed.missingPrice) {
        missingPriceCount++;
      } else if (parsed.usdVolume !== null) {
        volumeUsd += parsed.usdVolume;
      }
    }

    if (unparseableCount > 0) {
      return {
        volume24hUsd: null,
        status: "incomplete",
        observationWindowSeconds: SECONDS_24H,
        observedFrom: scan.observedFrom,
        observedTo: scan.observedTo,
        swapCount: swapEvents.length,
        lpFeeShare,
      };
    }

    if (missingPriceCount > 0) {
      return {
        volume24hUsd: null,
        status: "missing_price",
        observationWindowSeconds: SECONDS_24H,
        observedFrom: scan.observedFrom,
        observedTo: scan.observedTo,
        swapCount: swapEvents.length,
        lpFeeShare,
      };
    }

    return {
      volume24hUsd: volumeUsd,
      status: "verified",
      observationWindowSeconds: SECONDS_24H,
      observedFrom: scan.observedFrom,
      observedTo: scan.observedTo,
      swapCount: swapEvents.length,
      lpFeeShare,
    };
  }

  private buildAsset(
    contractId: string,
    symbol: string,
    decimals: number,
  ): CatalogAsset {
    const resolvedCode = symbol === "native" ? "XLM" : symbol.slice(0, 12);
    return {
      code: resolvedCode,
      issuer: null,
      contractId,
      decimals,
      assetKey: contractId,
    };
  }
}
