import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import {
  Account,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import * as request from "supertest";
import { DataSource } from "typeorm";
import { GlobalExceptionFilter } from "../src/core/filters/global-exception.filter";
import { appConfig } from "../src/config/app.config";
import { JwtStrategy } from "../src/core/auth/strategies/jwt.strategy";
import { InitialSchema1700000000001 } from "../src/core/database/migrations/1700000000001-InitialSchema";
import { AddPoolIdentityColumns1700000000002 } from "../src/core/database/migrations/1700000000002-AddPoolIdentityColumns";
import { AddMissingEntityTables1700000000003 } from "../src/core/database/migrations/1700000000003-AddMissingEntityTables";
import { MakePoolIdentityAdditiveForRollout1700000000004 } from "../src/core/database/migrations/1700000000004-MakePoolIdentityAdditiveForRollout";
import { AddPoolCatalogAndMetricColumns1700000000005 } from "../src/core/database/migrations/1700000000005-AddPoolCatalogAndMetricColumns";
import { WidenPoolReservePrecision1700000000006 } from "../src/core/database/migrations/1700000000006-WidenPoolReservePrecision";
import { CreateUserRiskProfiles1700000000007 } from "../src/core/database/migrations/1700000000007-CreateUserRiskProfiles";
import { AddVolatilityDataStatus1700000000008 } from "../src/core/database/migrations/1700000000008-AddVolatilityDataStatus";
import { CreatePreparedTransactions1700000000009 } from "../src/core/database/migrations/1700000000009-CreatePreparedTransactions";
import { AddLiquidityPoolAssetCount1700000000010 } from "../src/core/database/migrations/1700000000010-AddLiquidityPoolAssetCount";
import { PreparedTransaction } from "../src/modules/orchestrator/entities/prepared-transaction.entity";
import { OrchestratorController } from "../src/modules/orchestrator/orchestrator.controller";
import { OrchestratorService } from "../src/modules/orchestrator/orchestrator.service";
import { SingleAssetDepositService } from "../src/modules/orchestrator/services/single-asset-deposit.service";
import { SlippageService } from "../src/modules/orchestrator/services/slippage.service";
import { SorobanDepositService } from "../src/modules/orchestrator/services/soroban-deposit.service";
import { XdrBuilderService } from "../src/modules/orchestrator/services/xdr-builder.service";
import { RiskService } from "../src/modules/risk/risk.service";
import { SorobanRpcClient } from "../src/modules/scout/providers/soroban-rpc.client";
import { ScoutService } from "../src/modules/scout/scout.service";

const KP_A = Keypair.random();
const WALLET_A = KP_A.publicKey();
const WALLET_B = Keypair.random().publicKey();
const AQUA_POOL_ID = "CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX";
const TOKEN_A = "CAZRY5GSFBFXD7H6GAFBA5YGYQTDXU4QKWKMYFWBAZFUCURN3WKX6LF5";
const TOKEN_B = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

function resolveIsolatedTestDbConfig(env: NodeJS.ProcessEnv) {
  const testDbName = env.TEST_DB_NAME?.trim();
  if (!testDbName) {
    throw new Error(
      "TEST_DB_NAME must be explicitly set to run soroban deposit e2e tests.",
    );
  }
  if (testDbName === (env.DB_NAME ?? "terminal8").trim()) {
    throw new Error(
      "TEST_DB_NAME must differ from the application database name.",
    );
  }
  return {
    host: env.TEST_DB_HOST ?? env.DB_HOST ?? "localhost",
    port: parseInt(env.TEST_DB_PORT ?? env.DB_PORT ?? "5432", 10),
    username: env.TEST_DB_USER ?? env.DB_USER ?? "terminal8",
    password: env.TEST_DB_PASSWORD ?? env.DB_PASSWORD ?? "supersecret",
    database: testDbName,
  };
}

describe("Soroban Deposit HTTP & PostgreSQL (e2e)", () => {
  let dataSource: DataSource;
  let app: INestApplication;
  let jwtService: JwtService;
  let mockServer: {
    getAccount: jest.Mock;
    simulateTransaction: jest.Mock;
    sendTransaction: jest.Mock;
    getTransaction: jest.Mock;
  };
  let assembleSpy: jest.SpyInstance;

  beforeAll(async () => {
    const config = resolveIsolatedTestDbConfig(process.env);
    dataSource = new DataSource({
      type: "postgres",
      ...config,
      entities: [PreparedTransaction],
      migrations: [
        InitialSchema1700000000001,
        AddPoolIdentityColumns1700000000002,
        AddMissingEntityTables1700000000003,
        MakePoolIdentityAdditiveForRollout1700000000004,
        AddPoolCatalogAndMetricColumns1700000000005,
        WidenPoolReservePrecision1700000000006,
        CreateUserRiskProfiles1700000000007,
        AddVolatilityDataStatus1700000000008,
        CreatePreparedTransactions1700000000009,
        AddLiquidityPoolAssetCount1700000000010,
      ],
      synchronize: false,
    });
    await dataSource.initialize();
    await dataSource.query(`DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
    await dataSource.runMigrations();

    mockServer = {
      getAccount: jest.fn().mockResolvedValue(new Account(WALLET_A, "10")),
      simulateTransaction: jest.fn().mockResolvedValue({
        id: "sim-http",
        latestLedger: 100,
        minResourceFee: "150000",
        transactionData: {} as never,
        result: {
          retval: xdr.ScVal.scvVec([
            xdr.ScVal.scvVec([
              nativeToScVal(10_000_000n, { type: "u128" }),
              nativeToScVal(20_000_000n, { type: "u128" }),
            ]),
            nativeToScVal(5_000_000n, { type: "u128" }),
          ]),
          auth: [],
        },
        _parsed: true,
      }),
      sendTransaction: jest.fn().mockResolvedValue({ status: "PENDING" }),
      getTransaction: jest.fn(),
    };

    assembleSpy = jest
      .spyOn(rpc, "assembleTransaction")
      .mockImplementation((tx) => ({ build: () => tx }) as never);

    const testJwtSecret = "test-soroban-http-e2e-secret";
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: "jwt" }),
        JwtModule.register({ secret: testJwtSecret }),
      ],
      controllers: [OrchestratorController],
      providers: [
        OrchestratorService,
        SorobanDepositService,
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === "JWT_SECRET" ? testJwtSecret : undefined,
          },
        },
        {
          provide: getRepositoryToken(PreparedTransaction),
          useValue: dataSource.getRepository(PreparedTransaction),
        },
        {
          provide: appConfig.KEY,
          useValue: {
            isMainnet: false,
            networkPassphrase: Networks.TESTNET,
            sorobanRpcUrl: "https://soroban-testnet.stellar.org:443",
            soroswapFactoryAddress:
              "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY",
            soroswapRouterAddress:
              "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
            sorobanTxTtlSeconds: 300,
            defaultSlippageBps: 100,
            maxSlippageBps: 500,
          },
        },
        {
          provide: ScoutService,
          useValue: {
            getPool: jest.fn().mockResolvedValue({
              id: AQUA_POOL_ID,
              network: "testnet",
              protocol: "aquarius",
              assetCount: 2,
              type: "constant_product",
              sourcePoolId: AQUA_POOL_ID,
              assetACode: "USDC",
              assetAContractId: TOKEN_A,
              assetADecimals: 7,
              assetBCode: "XLM",
              assetBContractId: TOKEN_B,
              assetBDecimals: 7,
              reserveA: "1000",
              reserveB: "2000",
              isActive: true,
            }),
          },
        },
        { provide: RiskService, useValue: {} },
        { provide: XdrBuilderService, useValue: {} },
        { provide: SlippageService, useValue: {} },
        { provide: SingleAssetDepositService, useValue: {} },
        { provide: SorobanRpcClient, useValue: { readContract: jest.fn() } },
      ],
    }).compile();

    const sorobanDepositService = moduleRef.get(SorobanDepositService);
    jest
      .spyOn(
        sorobanDepositService as unknown as {
          createRpcServer: () => unknown;
        },
        "createRpcServer",
      )
      .mockReturnValue(mockServer);

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true }));
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    jwtService = moduleRef.get(JwtService);
  });

  afterAll(async () => {
    assembleSpy.mockRestore();
    if (app) {
      await app.close();
    }
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  beforeEach(async () => {
    await dataSource.query(`TRUNCATE TABLE prepared_transactions CASCADE;`);
  });

  it("enforces JWT, validates build/submit payloads, isolates wallets, and handles pending & error RPC status", async () => {
    const tokenA = jwtService.sign({ sub: WALLET_A });
    const tokenB = jwtService.sign({ sub: WALLET_B });

    await request(app.getHttpServer())
      .post("/api/v1/transactions/build")
      .send({})
      .expect(401);

    await request(app.getHttpServer())
      .post("/api/v1/transactions/build")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        poolId: AQUA_POOL_ID,
        action: "DEPOSIT",
        amountA: "-5",
        amountB: "10",
      })
      .expect(400);

    const invalidSlippage = await request(app.getHttpServer())
      .post("/api/v1/transactions/build")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        poolId: AQUA_POOL_ID,
        action: "DEPOSIT",
        amountA: "1",
        amountB: "2",
        slippageBps: 10_000,
      })
      .expect(400);
    expect(invalidSlippage.body.code).toBe("INVALID_SLIPPAGE");

    const now = jest.spyOn(Date, "now").mockReturnValue(Date.now());
    const build = () =>
      request(app.getHttpServer())
        .post("/api/v1/transactions/build")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({
          poolId: AQUA_POOL_ID,
          action: "DEPOSIT",
          amountA: "1.0000000",
          amountB: "2.0000000",
        });
    const [buildRes, duplicateBuild] = await Promise.all([
      build(),
      build(),
    ]).finally(() => now.mockRestore());
    expect(buildRes.status).toBe(201);
    expect(duplicateBuild.status).toBe(201);
    expect(duplicateBuild.body).toEqual(buildRes.body);

    expect(buildRes.body.submissionMethod).toBe("rpc");
    expect(buildRes.body.preparationId).toBeDefined();

    const tx = TransactionBuilder.fromXDR(buildRes.body.xdr, Networks.TESTNET);
    tx.sign(KP_A);

    mockServer.sendTransaction.mockResolvedValueOnce({
      status: "TRY_AGAIN_LATER",
    });
    const retryRes = await request(app.getHttpServer())
      .post("/api/v1/transactions/submit")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        preparationId: buildRes.body.preparationId,
        signedXdr: tx.toXDR(),
      })
      .expect(503);
    expect(retryRes.body).toMatchObject({
      code: "RPC_SUBMISSION_RETRY",
      preparationId: buildRes.body.preparationId,
      retryable: true,
    });

    const submitRes = await request(app.getHttpServer())
      .post("/api/v1/transactions/submit")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        preparationId: buildRes.body.preparationId,
        signedXdr: tx.toXDR(),
      })
      .expect(201);

    expect(submitRes.body.status).toBe("pending");
    expect(submitRes.body.hash).toBe(retryRes.body.hash);

    // Wallet B cannot read Wallet A's transaction status
    await request(app.getHttpServer())
      .get(`/api/v1/transactions/${submitRes.body.hash}/status`)
      .set("Authorization", `Bearer ${tokenB}`)
      .expect(404);

    // RPC NOT_FOUND -> pending
    mockServer.getTransaction.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.NOT_FOUND,
    });
    const pendingRes = await request(app.getHttpServer())
      .get(`/api/v1/transactions/${submitRes.body.hash}/status`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(pendingRes.body.status).toBe("pending");
    expect(pendingRes.body.actualShares).toBeNull();

    // RPC FAILED -> failed
    mockServer.getTransaction.mockResolvedValueOnce({
      status: rpc.Api.GetTransactionStatus.FAILED,
    });
    const failedRes = await request(app.getHttpServer())
      .get(`/api/v1/transactions/${submitRes.body.hash}/status`)
      .set("Authorization", `Bearer ${tokenA}`)
      .expect(200);
    expect(failedRes.body.status).toBe("failed");
  });
});
