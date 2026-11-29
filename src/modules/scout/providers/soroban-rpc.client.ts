import { Injectable, Inject, Logger } from "@nestjs/common";
import { ConfigType } from "@nestjs/config";
import {
  Account,
  Contract,
  TransactionBuilder,
  xdr,
  scValToNative,
} from "@stellar/stellar-sdk";
import { appConfig } from "../../../config/app.config";

const DUMMY_SOURCE_ACCOUNT =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const DEFAULT_RPC_TIMEOUT_MS = 10_000;
const LEDGERS_PER_24H = 17_280;
const MAX_EVENT_PAGES = 10;

export interface SorobanTokenMetadata {
  readonly contractId: string;
  readonly symbol: string;
  readonly decimals: number;
}

export interface SorobanEventRecord {
  readonly id: string;
  readonly ledger: number;
  readonly ledgerClosedAt: string;
  readonly topics: unknown[];
  readonly value: unknown;
}

export interface SorobanEventsScanResult {
  readonly events: SorobanEventRecord[];
  readonly isCompleteScan: boolean;
  readonly observedFrom: Date;
  readonly observedTo: Date;
  readonly lastLedger: number | null;
  readonly lastCursor: string | null;
}

@Injectable()
export class SorobanRpcClient {
  private readonly logger = new Logger(SorobanRpcClient.name);

  constructor(
    @Inject(appConfig.KEY)
    private readonly config: ConfigType<typeof appConfig>,
  ) {}

  async readContract<T = unknown>(
    contractId: string,
    method: string,
    args: xdr.ScVal[] = [],
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
  ): Promise<T> {
    const contract = new Contract(contractId);
    const sourceAccount = new Account(DUMMY_SOURCE_ACCOUNT, "0");
    const tx = new TransactionBuilder(sourceAccount, {
      fee: "100",
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    const json = await this.postRpc(
      "simulateTransaction",
      { transaction: tx.toXDR() },
      timeoutMs,
    );

    if (json.result?.error) {
      throw new Error(
        `Soroban RPC ${contractId}.${method}: ${json.result.error}`,
      );
    }

    const resultXdr = json.result?.results?.[0]?.xdr;
    if (!resultXdr) {
      return null as T;
    }

    return scValToNative(xdr.ScVal.fromXDR(resultXdr, "base64")) as T;
  }

  async readTokenMetadata(contractId: string): Promise<SorobanTokenMetadata> {
    const [symbolRaw, decimalsRaw] = await Promise.all([
      this.readContract<string>(contractId, "symbol").catch(() => "UNKNOWN"),
      this.readContract<number>(contractId, "decimals").catch(() => 7),
    ]);

    return {
      contractId,
      symbol:
        typeof symbolRaw === "string" && symbolRaw ? symbolRaw : "UNKNOWN",
      decimals:
        typeof decimalsRaw === "number" && Number.isFinite(decimalsRaw)
          ? decimalsRaw
          : 7,
    };
  }

  async fetch24hContractEvents(
    contractId: string,
    timeoutMs = DEFAULT_RPC_TIMEOUT_MS,
    resumeFrom?: { lastLedger?: number | null; lastCursor?: string | null },
  ): Promise<SorobanEventsScanResult> {
    const observedTo = new Date();
    const observedFrom = new Date(observedTo.getTime() - 86_400_000);

    try {
      const health = await this.postRpc("getHealth", {}, timeoutMs);
      const latestLedger = Number(health.result?.latestLedger ?? 0);
      const oldestLedger = Number(health.result?.oldestLedger ?? 0);
      const oldestCloseSec = Number(health.result?.oldestLedgerCloseTime ?? 0);

      if (!latestLedger || !oldestLedger) {
        return {
          events: [],
          isCompleteScan: false,
          observedFrom,
          observedTo,
          lastLedger: null,
          lastCursor: null,
        };
      }

      const targetStart = Math.max(
        oldestLedger,
        latestLedger - LEDGERS_PER_24H,
      );
      const effectiveStart =
        resumeFrom?.lastLedger && resumeFrom.lastLedger >= targetStart
          ? resumeFrom.lastLedger
          : targetStart;
      const rpcCoversFull24h =
        oldestCloseSec > 0
          ? oldestCloseSec * 1000 <= observedFrom.getTime()
          : latestLedger - oldestLedger >= LEDGERS_PER_24H;

      const events: SorobanEventRecord[] = [];
      const seenIds = new Set<string>();
      let cursor: string | undefined = resumeFrom?.lastCursor ?? undefined;
      let lastLedger: number | null = effectiveStart;
      let isCompleteScan = false;

      for (let page = 0; page < MAX_EVENT_PAGES; page++) {
        const params: Record<string, unknown> = cursor
          ? {
              filters: [{ type: "contract", contractIds: [contractId] }],
              pagination: { cursor, limit: 100 },
            }
          : {
              startLedger: effectiveStart,
              filters: [{ type: "contract", contractIds: [contractId] }],
              pagination: { limit: 100 },
            };

        const res = await this.postRpc("getEvents", params, timeoutMs);
        if (res.error) {
          this.logger.warn(
            `getEvents error for ${contractId}: ${JSON.stringify(res.error)}`,
          );
          break;
        }

        const batch = (res.result?.events ?? []) as Array<{
          id?: string;
          ledger: number;
          ledgerClosedAt: string;
          txHash?: string;
          topic?: string[];
          value?: string;
        }>;

        for (let idx = 0; idx < batch.length; idx++) {
          const item = batch[idx];
          lastLedger = item.ledger;
          const closedMs = new Date(item.ledgerClosedAt).getTime();
          if (
            !Number.isFinite(closedMs) ||
            closedMs < observedFrom.getTime() ||
            closedMs > observedTo.getTime()
          ) {
            continue;
          }

          const eventId =
            item.id ?? `${item.ledger}-${item.txHash ?? "tx"}-${idx}`;
          if (seenIds.has(eventId)) {
            continue;
          }
          seenIds.add(eventId);

          events.push({
            id: eventId,
            ledger: item.ledger,
            ledgerClosedAt: item.ledgerClosedAt,
            topics: (item.topic ?? []).map((t) => this.safeDecodeScVal(t)),
            value: item.value ? this.safeDecodeScVal(item.value) : null,
          });
        }

        if (batch.length < 100 || !res.result?.cursor) {
          isCompleteScan = rpcCoversFull24h;
          break;
        }

        cursor = res.result.cursor as string;
      }

      return {
        events,
        isCompleteScan,
        observedFrom,
        observedTo,
        lastLedger,
        lastCursor: cursor ?? null,
      };
    } catch (err) {
      this.logger.warn(
        `Failed to fetch 24h events for ${contractId}: ${(err as Error).message}`,
      );
      return {
        events: [],
        isCompleteScan: false,
        observedFrom,
        observedTo,
        lastLedger: null,
        lastCursor: null,
      };
    }
  }

  private safeDecodeScVal(base64Xdr: string): unknown {
    try {
      return scValToNative(xdr.ScVal.fromXDR(base64Xdr, "base64"));
    } catch {
      return base64Xdr;
    }
  }

  protected async postRpc(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<{ result?: Record<string, any>; error?: unknown }> {
    const response = await fetch(this.config.sorobanRpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      throw new Error(`Soroban RPC HTTP ${response.status}`);
    }

    return (await response.json()) as {
      result?: Record<string, any>;
      error?: unknown;
    };
  }
}
