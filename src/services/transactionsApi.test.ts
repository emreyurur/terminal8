import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildTransactionFromApi,
  executeApiPoolTransaction,
  submitPreparedTransactionWithRetry,
  Terminal8ApiError,
  TESTNET_NETWORK_PASSPHRASE,
} from './terminal8Api'
import { previewSingleAssetDeposit, type SingleAssetBuild } from './singleAssetDeposit'

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(JSON.stringify(body)),
  } as unknown as Response
}

describe('transaction API contracts', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.setItem('terminal8_jwt_token', 'jwt-token')
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('builds a both-assets deposit using only the documented DTO fields', async () => {
    fetchMock.mockResolvedValueOnce(response({ xdr: 'unsigned-xdr', networkPassphrase: 'testnet' }, 201))

    await buildTransactionFromApi({
      poolId: 'pool-id',
      action: 'DEPOSIT',
      amountA: 12.5,
      amountB: 8.75,
      shareAmount: 999,
      slippageBps: 50,
      userAddress: 'GUSER',
      publicKey: 'GUSER',
    }, 'jwt-token')

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/v1\/transactions\/build$/)
    expect(init).toMatchObject({ method: 'POST' })
    expect(init.headers).toMatchObject({ Authorization: 'Bearer jwt-token' })
    expect(JSON.parse(init.body)).toEqual({
      poolId: 'pool-id',
      action: 'DEPOSIT',
      amountA: 12.5,
      amountB: 8.75,
      slippageBps: 50,
    })
  })

  it('preserves decimal strings and avoids scientific notation on deposits', async () => {
    fetchMock.mockResolvedValueOnce(response({ xdr: 'unsigned-xdr', networkPassphrase: TESTNET_NETWORK_PASSPHRASE }, 201))

    await buildTransactionFromApi({
      poolId: 'CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX',
      action: 'DEPOSIT',
      amountA: '1.5000000',
      amountB: 1e-7,
      slippageBps: 100,
    }, 'jwt-token')

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      poolId: 'CD3LFMMLBQ6RBJUD3Z2LFDFE6544WDRMWHEZYPI5YDVESYRSO2TT32BX',
      action: 'DEPOSIT',
      amountA: '1.5000000',
      amountB: '0.0000001',
      slippageBps: 100,
    })
  })

  it('builds a withdrawal omitting deposit amounts so backend @IsPositiveAmount passes', async () => {
    fetchMock.mockResolvedValueOnce(response({ xdr: 'unsigned-xdr', networkPassphrase: 'testnet' }, 201))

    await buildTransactionFromApi({
      poolId: 'pool-id',
      action: 'WITHDRAW',
      amountA: 55,
      amountB: 34,
      shareAmount: 4.25,
      slippageBps: 100,
    }, 'jwt-token')

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      poolId: 'pool-id',
      action: 'WITHDRAW',
      shareAmount: 4.25,
      slippageBps: 100,
    })
  })

  it('retries POST /api/v1/transactions/submit idempotently on 503 RPC_SUBMISSION_RETRY', async () => {
    fetchMock
      .mockResolvedValueOnce(
        response(
          {
            statusCode: 503,
            message: 'Soroban RPC could not confirm submission. Retry with the same signed XDR before expiration.',
            code: 'RPC_SUBMISSION_RETRY',
            preparationId: 'prep-uuid-1',
            hash: 'a'.repeat(64),
            retryable: true,
          },
          503,
        ),
      )
      .mockResolvedValueOnce(
        response(
          {
            preparationId: 'prep-uuid-1',
            hash: 'a'.repeat(64),
            status: 'pending',
          },
          201,
        ),
      )

    const result = await submitPreparedTransactionWithRetry(
      { preparationId: 'prep-uuid-1', signedXdr: 'signed-xdr-1' },
      { token: 'jwt-token', retryDelayMs: 0, maxAttempts: 3 },
    )

    expect(result).toEqual({
      preparationId: 'prep-uuid-1',
      hash: 'a'.repeat(64),
      status: 'pending',
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/transactions\/submit$/)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      preparationId: 'prep-uuid-1',
      signedXdr: 'signed-xdr-1',
    })
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      preparationId: 'prep-uuid-1',
      signedXdr: 'signed-xdr-1',
    })
  })

  it('surfaces structured error metadata on non-retryable build failures', async () => {
    fetchMock.mockResolvedValueOnce(
      response(
        {
          statusCode: 400,
          message: 'Soroban simulation failed: insufficient balance',
          code: 'AUTHORIZATION_OR_BALANCE_REQUIRED',
        },
        400,
      ),
    )

    try {
      await buildTransactionFromApi(
        { poolId: 'aqua-pool', action: 'DEPOSIT', amountA: '1', amountB: '2' },
        'jwt-token',
      )
      expect.unreachable('should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(Terminal8ApiError)
      expect((err as Terminal8ApiError).code).toBe('AUTHORIZATION_OR_BALANCE_REQUIRED')
      expect((err as Terminal8ApiError).statusCode).toBe(400)
    }
  })

  it('executes full Soroban RPC deposit lifecycle: build -> sign -> /submit -> /:hash/status polling', async () => {
    const txHash = 'b'.repeat(64)
    const sign = vi.fn().mockResolvedValue({ signedTxXdr: 'signed-soroban-xdr' })
    const stages: string[] = []

    fetchMock
      // 1. POST /api/v1/transactions/build
      .mockResolvedValueOnce(
        response(
          {
            xdr: 'unsigned-soroban-xdr',
            networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
            submissionMethod: 'rpc',
            preparationId: 'prep-uuid-2',
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            estimatedDepositA: '4.8071430',
            estimatedDepositB: '60.0000000',
            estimatedShares: '16.8706190',
            minShares: '16.7019128',
            resourceFee: '212500',
          },
          201,
        ),
      )
      // 2. POST /api/v1/transactions/submit -> pending
      .mockResolvedValueOnce(
        response(
          {
            preparationId: 'prep-uuid-2',
            hash: txHash,
            status: 'pending',
          },
          201,
        ),
      )
      // 3. GET /api/v1/transactions/:hash/status -> pending
      .mockResolvedValueOnce(
        response({
          hash: txHash,
          status: 'pending',
          protocol: 'aquarius',
          poolId: 'aqua-pool',
          sourcePoolId: 'aqua-pool',
          actualDepositA: null,
          actualDepositB: null,
          actualShares: null,
          estimatedDepositA: '4.8071430',
          estimatedDepositB: '60.0000000',
          estimatedShares: '16.8706190',
          failureReason: null,
          updatedAt: '2026-11-29T19:00:10.000Z',
        }),
      )
      // 4. GET /api/v1/transactions/:hash/status -> success
      .mockResolvedValueOnce(
        response({
          hash: txHash,
          status: 'success',
          protocol: 'aquarius',
          poolId: 'aqua-pool',
          sourcePoolId: 'aqua-pool',
          actualDepositA: '4.8071430',
          actualDepositB: '60.0000000',
          actualShares: '16.8706190',
          estimatedDepositA: '4.8071430',
          estimatedDepositB: '60.0000000',
          estimatedShares: '16.8706190',
          failureReason: null,
          updatedAt: '2026-11-29T19:00:15.000Z',
        }),
      )

    const result = await executeApiPoolTransaction({
      publicKey: 'GUSER',
      signTransactionFn: sign,
      onStageChange: (stage) => stages.push(stage),
      pollIntervalMs: 0,
      maxPollAttempts: 5,
      params: {
        poolId: 'aqua-pool',
        action: 'DEPOSIT',
        amountA: '4.8071430',
        amountB: '60.0000000',
        slippageBps: 100,
      },
    })

    expect(result).toEqual({
      hash: txHash,
      status: 'SUCCESS',
      xdr: 'unsigned-soroban-xdr',
      submissionMethod: 'rpc',
      preparationId: 'prep-uuid-2',
      estimatedDepositA: '4.8071430',
      estimatedDepositB: '60.0000000',
      estimatedShares: '16.8706190',
      actualDepositA: '4.8071430',
      actualDepositB: '60.0000000',
      actualShares: '16.8706190',
      minShares: '16.7019128',
      resourceFee: '212500',
    })
    expect(stages).toEqual(['building', 'signing', 'submitting', 'confirming'])
    expect(fetchMock).toHaveBeenCalledTimes(4)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/transactions\/build$/)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/api\/v1\/transactions\/submit$/)
    expect(fetchMock.mock.calls[2][0]).toMatch(new RegExp(`/api/v1/transactions/${txHash}/status$`))
    expect(fetchMock.mock.calls[3][0]).toMatch(new RegExp(`/api/v1/transactions/${txHash}/status$`))
  })

  it('throws the ledger failureReason when Soroban transaction status becomes failed', async () => {
    const txHash = 'c'.repeat(64)
    const sign = vi.fn().mockResolvedValue('signed-soroban-xdr')

    fetchMock
      .mockResolvedValueOnce(
        response(
          {
            xdr: 'unsigned-soroban-xdr',
            networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
            submissionMethod: 'rpc',
            preparationId: 'prep-uuid-3',
          },
          201,
        ),
      )
      .mockResolvedValueOnce(
        response({ preparationId: 'prep-uuid-3', hash: txHash, status: 'pending' }, 201),
      )
      .mockResolvedValueOnce(
        response({
          hash: txHash,
          status: 'failed',
          protocol: 'soroswap',
          poolId: 'soroswap-pool',
          sourcePoolId: 'soroswap-pool',
          actualDepositA: null,
          actualDepositB: null,
          actualShares: null,
          estimatedDepositA: '10',
          estimatedDepositB: '20',
          estimatedShares: '5',
          failureReason: 'Transaction failed on Stellar ledger.',
          updatedAt: '2026-11-29T19:00:20.000Z',
        }),
      )

    await expect(
      executeApiPoolTransaction({
        publicKey: 'GUSER',
        signTransactionFn: sign,
        pollIntervalMs: 0,
        maxPollAttempts: 3,
        params: { poolId: 'soroswap-pool', action: 'DEPOSIT', amountA: '10', amountB: '20' },
      }),
    ).rejects.toThrow('Transaction failed on Stellar ledger.')
  })

  it('requests the atomic single-asset swap and deposit plan', async () => {
    const built: SingleAssetBuild = {
      xdr: 'atomic-xdr',
      networkPassphrase: 'Test SDF Network ; September 2015',
      plan: {
        sourceAsset: 'XLM',
        destAsset: 'USDC',
        swapAmount: 5,
        receiveAmount: 1,
        sendMax: 5.1,
        expectedDepositSource: 5,
        expectedDepositDest: 1,
        priceImpactPct: 0.4,
        estimatedLeftoverSource: 0,
        slippageBps: 50,
        addsTrustlines: [],
      },
    }
    fetchMock.mockResolvedValueOnce(response(built, 201))
    const sign = vi.fn()

    await expect(previewSingleAssetDeposit('GUSER', sign, {
      poolId: 'a'.repeat(64),
      sourceAsset: 'XLM',
      amount: 10,
      slippageBps: 50,
    })).resolves.toEqual(built)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/api\/v1\/transactions\/single-asset-deposit$/)
    expect(init.headers).toMatchObject({ Authorization: 'Bearer jwt-token' })
    expect(JSON.parse(init.body)).toEqual({
      poolId: 'a'.repeat(64),
      sourceAsset: 'XLM',
      amount: 10,
      slippageBps: 50,
    })
    expect(sign).not.toHaveBeenCalled()
  })

  it('rejects invalid single-asset amounts before calling the backend', async () => {
    await expect(previewSingleAssetDeposit('GUSER', vi.fn(), {
      poolId: 'a'.repeat(64),
      sourceAsset: 'XLM',
      amount: 0,
      slippageBps: 50,
    })).rejects.toThrow('Amount must be greater than zero.')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
