import { useEffect, useRef, useState } from 'react'
import { RefreshCw, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { formatUsdCompact } from '../../hooks/usePools'
import type { RiskProfileModel } from '../../hooks/useRiskProfile'
import {
  isPreferredLevelAllowed,
  reasonCodeLabel,
  riskLevelLabel,
  type RecommendedPoolItem,
} from '../../services/riskProfileApi'
import type { RiskLevel } from '../../types/stellar'

const RISK_LEVEL_OPTIONS: Array<{ level: RiskLevel; label: string; short: string }> = [
  { level: 'LOW', label: 'Conservative', short: 'LOW' },
  { level: 'MEDIUM', label: 'Balanced', short: 'MEDIUM' },
  { level: 'HIGH', label: 'Aggressive', short: 'HIGH' },
]

function levelBadgeStyle(level: RiskLevel): string {
  if (level === 'LOW') return 'border-[#35D49A]/25 bg-[#35D49A]/10 text-[#35D49A]'
  if (level === 'MEDIUM') return 'border-[#F2C12E]/25 bg-[#F2C12E]/10 text-[#F2C12E]'
  return 'border-[#EF4444]/25 bg-[#EF4444]/10 text-[#EF4444]'
}

function levelDotColor(level: RiskLevel): string {
  if (level === 'LOW') return 'bg-[#35D49A]'
  if (level === 'MEDIUM') return 'bg-[#F2C12E]'
  return 'bg-[#EF4444]'
}

function healthTone(score: number): string {
  if (score >= 75) return 'text-[#35D49A]'
  if (score >= 50) return 'text-[#F2C12E]'
  return 'text-red-400'
}

function protocolBadgeMeta(protocol?: string): { label: string; className: string } {
  const normalized = String(protocol ?? 'classic').toLowerCase()
  if (normalized === 'aquarius') {
    return { label: 'Aquarius', className: 'border-[#06B6D4]/30 bg-[#06B6D4]/10 text-[#22D3EE]' }
  }
  if (normalized === 'soroswap') {
    return { label: 'Soroswap', className: 'border-[#A855F7]/30 bg-[#A855F7]/10 text-[#C084FC]' }
  }
  return { label: 'Classic', className: 'border-[#3B82F6]/30 bg-[#3B82F6]/10 text-[#93C5FD]' }
}

function RecommendedPoolCard({
  item,
  onSelect,
}: {
  item: RecommendedPoolItem
  onSelect: () => void
}) {
  const apyPct = item.estimatedApy !== null && Number.isFinite(item.estimatedApy)
    ? `${(item.estimatedApy * 100).toFixed(2)}%`
    : '--'
  const tvlText = item.tvlUsd !== null && Number.isFinite(item.tvlUsd)
    ? formatUsdCompact(item.tvlUsd)
    : '--'
  const protocolBadge = protocolBadgeMeta(item.protocol)

  return (
    <div className="group flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#101823] p-4 transition hover:border-[#F2C12E]/40 hover:bg-[#131D2B]">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-white">
                {item.assetACode} / {item.assetBCode}
              </span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${protocolBadge.className}`}>
                {protocolBadge.label}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#718096]">
              Fee {(item.feeBp / 100).toFixed(2)}% &middot; {item.depositSupported ? 'Deposit supported' : 'Inspect only'}
            </p>
          </div>
          <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${levelBadgeStyle(item.poolRiskLevel)}`}>
            {riskLevelLabel(item.poolRiskLevel)}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-white/[0.06] bg-[#0B1017] p-2.5">
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#718096]">Est. APY</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-[#35D49A]">{apyPct}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#718096]">TVL</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-white">{tvlText}</p>
          </div>
          <div>
            <p className="text-[10px] uppercase tracking-wider text-[#718096]">Health</p>
            <p className={`mt-0.5 font-mono text-sm font-semibold ${healthTone(item.healthScore)}`}>
              {Math.round(item.healthScore)}/100
            </p>
          </div>
        </div>

        {item.reasonCodes.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.reasonCodes.slice(0, 3).map((code) => (
              <span
                key={code}
                className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[10px] text-[#A5B1C2]"
              >
                {reasonCodeLabel(code)}
              </span>
            ))}
          </div>
        )}
      </div>

      <button
        className="mt-4 inline-flex h-9 w-full items-center justify-center rounded-lg bg-[#F2C12E] px-3 text-xs font-semibold text-[#0D0D12] transition hover:bg-[#FDE047]"
        onClick={onSelect}
        type="button"
      >
        Deposit into Pool
      </button>
    </div>
  )
}

export function RiskRecommendationsSection({
  model,
  connected,
  onConnectWallet,
  onOpenQuiz,
  onSelectPool,
}: {
  model: RiskProfileModel
  connected: boolean
  onConnectWallet: () => void
  onOpenQuiz: () => void
  onSelectPool: (poolId: string) => void
}) {
  const completed = model.completedProfile
  const recs = model.recommendations
  const [refreshSpinning, setRefreshSpinning] = useState(false)
  const spinTimerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (spinTimerRef.current !== null) window.clearTimeout(spinTimerRef.current)
  }, [])

  const handleRefresh = () => {
    if (spinTimerRef.current !== null) window.clearTimeout(spinTimerRef.current)
    setRefreshSpinning(true)
    void model.refresh()
    spinTimerRef.current = window.setTimeout(() => {
      setRefreshSpinning(false)
      spinTimerRef.current = null
    }, 650)
  }

  const isRefreshing = refreshSpinning || model.loading

  return (
    <section className="rounded-2xl border border-white/[0.08] bg-[#0C1118] p-5 sm:p-6" aria-labelledby="risk-recs-heading">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="risk-recs-heading" className="text-base font-semibold text-white">
            Risk Profile &amp; Personalized Recommendations
          </h2>
          <p className="mt-1 text-xs text-[#98A6B7]">
            Complete a 4-question assessment to get deposit-ready liquidity pools matched to your risk tolerance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {completed && (
            <button
              aria-label="Refresh recommendations"
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition disabled:opacity-40 ${
                isRefreshing
                  ? 'border-[#F2C12E]/40 bg-[#141C27] text-white'
                  : 'border-white/[0.09] bg-white/[0.03] text-[#D7DEE8] hover:border-white/[0.2] hover:text-white'
              }`}
              disabled={model.updatingPreference}
              onClick={handleRefresh}
              type="button"
            >
              <RefreshCw
                className={`size-3.5 ${isRefreshing ? 'animate-spin text-[#F2C12E]' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          )}
          <button
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#F2C12E] px-3.5 text-xs font-semibold text-[#0D0D12] transition hover:bg-[#FDE047]"
            onClick={onOpenQuiz}
            type="button"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
            <span>{completed ? 'Retake Assessment' : 'Take Risk Assessment'}</span>
          </button>
        </div>
      </div>

      {model.error && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          <span>{model.error}</span>
          <button className="underline hover:text-white" onClick={model.clearError} type="button">
            Dismiss
          </button>
        </div>
      )}

      {!connected ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-[#101722] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-white">Connect your Stellar Testnet wallet</p>
            <p className="mt-0.5 text-xs text-[#98A6B7]">
              Save your risk profile, adjust tolerance at any time, and jump straight into matched pools.
            </p>
          </div>
          <button
            className="h-9 shrink-0 rounded-lg bg-[#3B82F6] px-4 text-xs font-semibold text-white transition hover:bg-[#2563EB]"
            onClick={onConnectWallet}
            type="button"
          >
            Connect Wallet
          </button>
        </div>
      ) : !model.signedIn ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[#3B82F6]/25 bg-[#101722] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-white">Sign in to load your risk profile</p>
            <p className="mt-0.5 text-xs text-[#98A6B7]">
              Sign a free Testnet challenge with your connected wallet to load saved preferences and tailored pool recommendations.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              className="h-9 rounded-lg border border-white/[0.12] bg-white/[0.05] px-3.5 text-xs font-semibold text-white transition hover:border-white/[0.25]"
              onClick={() => void model.signIn()}
              type="button"
            >
              Sign In
            </button>
            <button
              className="h-9 rounded-lg bg-[#F2C12E] px-3.5 text-xs font-semibold text-[#0D0D12] transition hover:bg-[#FDE047]"
              onClick={onOpenQuiz}
              type="button"
            >
              Start Assessment
            </button>
          </div>
        </div>
      ) : model.loading && !completed ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.03]" />
          ))}
        </div>
      ) : !completed ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-[#F2C12E]/25 bg-[#F2C12E]/[0.05] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-white">No risk profile saved yet</p>
            <p className="mt-0.5 text-xs text-[#98A6B7]">
              Answer 4 quick questions on holding horizon, volatility, impermanent loss, and LP experience to unlock personalized recommendations.
            </p>
          </div>
          <button
            className="h-9 shrink-0 rounded-lg bg-[#F2C12E] px-4 text-xs font-semibold text-[#0D0D12] transition hover:bg-[#FDE047]"
            onClick={onOpenQuiz}
            type="button"
          >
            Start 4-Question Assessment
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Active Risk Profile & Inline Preference Control */}
          <div className="flex flex-col gap-4 rounded-xl border border-white/[0.07] bg-[#101722] p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold ${levelBadgeStyle(completed.effectiveLevel)}`}>
                <span className={`size-2 rounded-full ${levelDotColor(completed.effectiveLevel)}`} aria-hidden="true" />
                <span>Active Profile: {riskLevelLabel(completed.effectiveLevel)}</span>
                <span className="font-mono opacity-75">({completed.effectiveLevel})</span>
              </div>
              <div className="text-xs text-[#98A6B7]">
                Assessment: <strong className="text-white">{riskLevelLabel(completed.calculatedLevel)}</strong>{' '}
                <span className="font-mono text-[#718096]">({completed.calculatedScore}/8)</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-[#718096]">Risk preference:</span>
              <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0B1017] p-0.5" role="group" aria-label="Risk tolerance preference">
                {RISK_LEVEL_OPTIONS.map((opt) => {
                  const allowed = isPreferredLevelAllowed(completed.calculatedLevel, opt.level)
                  const active = completed.effectiveLevel === opt.level
                  return (
                    <button
                      key={opt.level}
                      aria-pressed={active}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? 'bg-[#F2C12E] text-[#0D0D12]'
                          : allowed
                            ? 'text-[#D7DEE8] hover:bg-white/[0.06] hover:text-white'
                            : 'cursor-not-allowed text-[#4B5563]'
                      }`}
                      disabled={!allowed || model.updatingPreference || active}
                      onClick={() => void model.setPreferredLevel(opt.level)}
                      title={
                        allowed
                          ? `Set risk preference to ${opt.label}`
                          : `Higher than assessed level (${riskLevelLabel(completed.calculatedLevel)}). Retake assessment to increase tolerance.`
                      }
                      type="button"
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>

              {completed.preferredLevel !== completed.calculatedLevel && (
                <button
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.1] px-2.5 text-[11px] font-medium text-[#D7DEE8] transition hover:border-white/[0.2] hover:text-white disabled:opacity-40"
                  disabled={model.updatingPreference}
                  onClick={() => void model.resetPreferredLevel()}
                  type="button"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {completed.calculatedLevel !== 'HIGH' && (
            <p className="text-[11px] text-[#718096]">
              You can tighten your preference to a more conservative tier anytime. To raise tolerance above{' '}
              <span className="text-[#D7DEE8]">{riskLevelLabel(completed.calculatedLevel)}</span>, retake the assessment.
            </p>
          )}

          {/* Recommendations Grid */}
          {model.updatingPreference || model.loading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-44 animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.03]" />
              ))}
            </div>
          ) : recs && recs.status === 'ok' && recs.items.length > 0 ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {recs.items.map((item) => (
                  <RecommendedPoolCard
                    key={item.poolId}
                    item={item}
                    onSelect={() => onSelectPool(item.poolId)}
                  />
                ))}
              </div>

              {recs.totalPages > 1 && (
                <div className="flex items-center justify-between pt-1 text-xs text-[#98A6B7]">
                  <span>
                    Page {recs.page} of {recs.totalPages} ({recs.total} matched pools)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      className="inline-flex h-8 items-center rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white transition hover:bg-white/[0.08] disabled:opacity-40"
                      disabled={recs.page <= 1}
                      onClick={() => model.setPage(recs.page - 1)}
                      type="button"
                    >
                      Prev
                    </button>
                    <button
                      className="inline-flex h-8 items-center rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-xs text-white transition hover:bg-white/[0.08] disabled:opacity-40"
                      disabled={recs.page >= recs.totalPages}
                      onClick={() => model.setPage(recs.page + 1)}
                      type="button"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="rounded-xl border border-white/[0.07] bg-[#101722] p-6 text-center">
              <p className="text-sm font-medium text-white">No eligible pools match your current preference</p>
              <p className="mt-1 text-xs text-[#98A6B7]">
                Only fresh, priced deposit-supported pools within your {riskLevelLabel(completed.effectiveLevel)} risk tolerance appear here. You can adjust your preference, retake the assessment, or explore all live pools below.
              </p>
            </div>
          )}
        </div>
      )}

      <p className="mt-4 border-t border-white/[0.06] pt-3 text-[11px] text-[#657284]">
        Risk assessment recommendations are informational and based on your selected preferences. They do not constitute financial advice or a guarantee of returns.
      </p>
    </section>
  )
}
