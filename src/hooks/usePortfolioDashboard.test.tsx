import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearStoredJwtToken, setStoredJwtToken } from '../services/terminal8Api'
import { usePortfolioDashboard } from './usePortfolioDashboard'

const PUBLIC_KEY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
    text: vi.fn().mockResolvedValue(JSON.stringify(body)),
  } as unknown as Response
}

describe('usePortfolioDashboard', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    clearStoredJwtToken()
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('reports auth_required when wallet is connected without a JWT and auto-loads on AUTH_CHANGED_EVENT', async () => {
    const { result } = renderHook(() => usePortfolioDashboard(PUBLIC_KEY))

    await waitFor(() => expect(result.current.state.status).toBe('auth_required'))
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          userPublicKey: PUBLIC_KEY,
          totalValueUsd: 425.5,
          totalPnlUsd: 12.34,
          positions: [
            { poolId: 'pool-1', sharesOwned: '50', currentValueUsd: 425.5, pnlUsd: 12.34 },
          ],
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ globalStats: { marketSizeUsd: 1_000_000 } }))

    act(() => {
      setStoredJwtToken('fresh-jwt', PUBLIC_KEY)
    })

    await waitFor(() => expect(result.current.state.status).toBe('success'))
    if (result.current.state.status === 'success') {
      expect(result.current.state.data.portfolio.totalValueUsd).toBe(425.5)
      expect(result.current.state.data.portfolio.positions[0]).toMatchObject({
        poolId: 'pool-1',
        currentValueUsd: 425.5,
        pnlUsd: 12.34,
      })
    }
  })

  it('transitions to auth_required and clears token when backend rejects expired JWT with 401', async () => {
    setStoredJwtToken('expired-jwt', PUBLIC_KEY)

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ statusCode: 401, message: 'Unauthorized' }, 401))
      .mockResolvedValueOnce(jsonResponse({ statusCode: 401, message: 'Unauthorized' }, 401))

    const { result } = renderHook(() => usePortfolioDashboard(PUBLIC_KEY))

    await waitFor(() => expect(result.current.state.status).toBe('auth_required'))
    expect(localStorage.getItem('terminal8_jwt_token')).toBeNull()
  })
})
