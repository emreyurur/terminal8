import { Injectable, Logger } from "@nestjs/common";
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
import { parseAquariusSwapEvent } from "./soroban-swap-event.parser";

interface AquariusApiPool {
  readonly index: string;
  readonly address: string;
  readonly tokens_addresses: string[];
  readonly tokens_str?: string[];
  readonly pool_type?: string;
  readonly fee?: string;
}

interface AquariusApiPage {
  readonly next: string | null;
  readonly results: AquariusApiPool[];
}

const AQUARIUS_API_BASE = {
  [POOL_NETWORKS.TESTNET]: "https://amm-api-testnet.aqua.network",
  [POOL_NETWORKS.MAINNET]: "https://amm-api.aqua.network",
} as const;

const API_TIMEOUT_MS = 10_000;
const MAX_API_PAGES = 5;
const MAX_POOLS_PER_SYNC = 25;
const SECONDS_24H = 86_400;

@Injectable()
export class AquariusPoolProvider implements PoolProvider {
  readonly protocol = POOL_PROTOCOLS.AQUARIUS;
  private readonly logger = new Logger(AquariusPoolProvider.name);

  constructor(private readonly sorobanRpc: SorobanRpcClient) {}

  async fetchPools(
    network: PoolNetwork,
    cursor?: string | null,
  ): Promise<{
    pools: NormalizedPoolRecord[];
    isCompleteScan: boolean;
    nextCursor: string | null;
  }> {
    const baseUrl = AQUARIUS_API_BASE[network];
    const defaultUrl = `${baseUrl}/api/external/v2/pools/?limit=20`;
    let currentUrl: string | null = defaultUrl;
    let currentOffset = 0;

    if (cursor) {
      try {
        const parsed = JSON.parse(cursor) as {
          nextUrl?: string | null;
          offset?: number;
        };
        currentUrl = parsed.nextUrl ?? defaultUrl;
        currentOffset =
          typeof parsed.offset === "number" && parsed.offset > 0
            ? parsed.offset
            : 0;
      } catch {
        currentUrl = cursor;
      }
    }

    const candidates: AquariusApiPool[] = [];
    let isCompleteScan = false;
    let outCursor: string | null = null;

    for (let page = 0; page < MAX_API_PAGES && currentUrl; page++) {
      const response = await axios.get<AquariusApiPage>(currentUrl, {
        timeout: API_TIMEOUT_MS,
      });
      const results = response.data?.results ?? [];
      const remainingOnPage = results.slice(currentOffset);
      const roomLeft = MAX_POOLS_PER_SYNC - candidates.length;

      if (remainingOnPage.length > roomLeft) {
        candidates.push(...remainingOnPage.slice(0, roomLeft));
        outCursor = JSON.stringify({
          nextUrl: currentUrl,
          offset: currentOffset + roomLeft,
        });
        isCompleteScan = false;
        break;
      }

      candidates.push(...remainingOnPage);
      currentUrl = response.data?.next ?? null;
      currentOffset = 0;

      if (!currentUrl) {
        isCompleteScan = true;
        outCursor = null;
        break;
      }

      if (candidates.length >= MAX_POOLS_PER_SYNC) {
        isCompleteScan = false;
        outCursor = JSON.stringify({ nextUrl: currentUrl, offset: 0 });
        break;
      }
    }

    if (currentUrl && outCursor === null && !isCompleteScan) {
      outCursor = JSON.stringify({
        nextUrl: currentUrl,
        offset: currentOffset,
      });
    }

    const pools: NormalizedPoolRecord[] = [];
    for (const item of candidates) {
      if (
        !item.address ||
        !item.tokens_addresses ||
        item.tokens_addresses.length < 2
      ) {
        continue;
      }
      try {
        const normalized = await this.verifyAndNormalizePool(item, network);
        if (normalized) {
          pools.push(normalized);
        }
      } catch (err) {
        this.logger.warn(
          `Aquarius RPC verification failed for ${item.address}: ${(err as Error).message}`,
        );
      }
    }

    return {
      pools,
      isCompleteScan,
      nextCursor: isCompleteScan ? null : outCursor,
    };
  }

  async verifyAndNormalizePool(
    item: AquariusApiPool,
    network: PoolNetwork,
  ): Promise<NormalizedPoolRecord | null> {
    const [reservesRaw, totalSharesRaw, feeFractionRaw, tokensRaw] =
      await Promise.all([
        this.sorobanRpc.readContract<bigint[]>(item.address, "get_reserves"),
        this.sorobanRpc.readContract<bigint>(item.address, "get_total_shares"),
        this.sorobanRpc
          .readContract<number>(item.address, "get_fee_fraction")
          .catch(() => 30),
        this.sorobanRpc
          .readContract<string[]>(item.address, "get_tokens")
          .catch(() => item.tokens_addresses),
      ]);

    if (!Array.isArray(reservesRaw) || reservesRaw.length < 2) {
      return null;
    }

    const tokenAddresses =
      Array.isArray(tokensRaw) && tokensRaw.length >= 2
        ? tokensRaw
        : item.tokens_addresses;

    const [metaA, metaB] = await Promise.all([
      this.sorobanRpc.readTokenMetadata(tokenAddresses[0]),
      this.sorobanRpc.readTokenMetadata(tokenAddresses[1]),
    ]);

    const assetA = this.buildSorobanAsset(
      metaA.contractId,
      metaA.symbol,
      metaA.decimals,
      item.tokens_str?.[0],
    );
    const assetB = this.buildSorobanAsset(
      metaB.contractId,
      metaB.symbol,
      metaB.decimals,
      item.tokens_str?.[1],
    );

    const feeBp =
      typeof feeFractionRaw === "number" && Number.isFinite(feeFractionRaw)
        ? feeFractionRaw
        : Math.round(parseFloat(item.fee ?? "0.003") * 10_000);

    return {
      id: item.address,
      network,
      protocol: POOL_PROTOCOLS.AQUARIUS,
      sourcePoolId: item.address,
      type: item.pool_type || "constant_product",
      assetCount:
        tokenAddresses.length === reservesRaw.length
          ? reservesRaw.length
          : null,
      feeBp,
      totalShares: formatRawAmount(totalSharesRaw ?? 0n, 7),
      assetA,
      assetB,
      reserveA: formatRawAmount(reservesRaw[0], assetA.decimals),
      reserveB: formatRawAmount(reservesRaw[1], assetB.decimals),
      totalTrustlines: null,
      observedAt: new Date(),
      source: "aquarius-api+rpc",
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
      return topic0.includes("swap") || topic0.includes("trade");
    });

    const lpFeeShare =
      pool.type === "constant_product" || pool.type === "stable" ? 1 : null;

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
      const parsed = parseAquariusSwapEvent(ev, pool, priceAUsd, priceBUsd);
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

  private buildSorobanAsset(
    contractId: string,
    symbol: string,
    decimals: number,
    tokenStr?: string,
  ): CatalogAsset {
    const isNative = tokenStr === "native" || symbol === "native";
    const resolvedCode = isNative ? "XLM" : symbol.slice(0, 12);

    return {
      code: resolvedCode,
      issuer: null,
      contractId,
      decimals,
      assetKey: contractId,
    };
  }
}
