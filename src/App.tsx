import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { DefiOperations } from './components/dashboard/DefiOperations'
import { Header } from './components/dashboard/Header'
import { RiskQuiz } from './components/dashboard/RiskQuiz'
import { NotificationsPanel } from './components/dashboard/NotificationsPanel'
import type { AlertNotification } from './services/alertsApi'
import { BottomTerminal, CommandPalette } from './components/terminal/CommandPalette'
import type { CommandContext, TerminalLine } from './components/terminal/commandRegistry'
import { WalletProvider } from './context/WalletContext'
import { useWallet } from './context/useWallet'
import { useWalletBalances } from './hooks/useWalletBalances'
import { useAlertNotifications } from './hooks/useAlertNotifications'
import { useRiskProfile } from './hooks/useRiskProfile'
import { buildAppPath, getRouteMetadata, parseAppRoute, type AppPage, type AppRoute } from './lib/appRoutes'
import { addPosition, mergePositionsByPool } from './lib/positions'
import { recoverLpPositions } from './services/positionRecovery'
import { riskLevelToProfile } from './services/riskProfileApi'
import type { DeFiPool, LocalPosition, WalletBalance } from './types/stellar'

const LandingPage = lazy(() =>
  import('./components/landing/LandingPage').then((m) => ({ default: m.LandingPage })),
)
const DocsPage = lazy(() =>
  import('./components/docs/DocsPage').then((m) => ({ default: m.DocsPage })),
)
const ApiTesterView = lazy(() =>
  import('./components/dashboard/ApiTesterView').then((m) => ({ default: m.ApiTesterView })),
)

export type { AppPage } from './lib/appRoutes'

const initialLines: TerminalLine[] = [
  { id: 'boot-1', kind: 'log', text: 'Terminal8 wallet session ready. Type help for commands.' },
  { id: 'boot-2', kind: 'log', text: 'positions - deposit - withdraw - balance - network' },
]

function getBestTokenBalance(balances: WalletBalance[], code: string): number {
  const matching = balances.filter((b) => b.code.toUpperCase() === code.toUpperCase())
  if (matching.length === 0) return 0
  return matching.reduce((max, b) => Math.max(max, Number(b.balance) || 0), 0)
}

const STORAGE_KEY_PREFIX = 'terminal8_user_positions'

function loadPositionsFromStorage(pubKey?: string | null): LocalPosition[] {
  if (!pubKey) return []
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}_${pubKey}`)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return mergePositionsByPool(parsed)
    }
  } catch {
    /* ignore storage read errors */
  }
  return []
}

function savePositionsToStorage(positions: LocalPosition[], pubKey?: string | null) {
  if (!pubKey) return
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}_${pubKey}`, JSON.stringify(positions))
  } catch {
    /* ignore storage write errors */
  }
}

function PageFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center bg-[#080B10] text-sm text-[#98A6B7]">
      Loading Terminal8...
    </div>
  )
}

function AppInner() {
  const { connect, networkPassphrase, networkUrl, publicKey, status } = useWallet()
  const { balances, refreshBalances } = useWalletBalances()

  const [route, setRoute] = useState<AppRoute>(() => parseAppRoute(window.location.pathname))

  const navigate = useCallback((nextRoute: AppRoute, replace = false) => {
    const path = buildAppPath(nextRoute)
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== path) {
      window.history[replace ? 'replaceState' : 'pushState']({}, '', path)
    }
    setRoute(nextRoute)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }, [])

  const setActivePage = useCallback((page: AppPage) => {
    navigate({ page })
  }, [navigate])

  useEffect(() => {
    const handlePopState = () => setRoute(parseAppRoute(window.location.pathname))
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  useEffect(() => {
    const canonicalPath = buildAppPath(route)
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState({}, '', canonicalPath)
    }

    const metadata = getRouteMetadata(route)
    document.title = metadata.title

    let description = document.querySelector<HTMLMetaElement>('meta[name="description"]')
    if (!description) {
      description = document.createElement('meta')
      description.name = 'description'
      document.head.appendChild(description)
    }
    description.content = metadata.description

    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
    if (!canonical) {
      canonical = document.createElement('link')
      canonical.rel = 'canonical'
      document.head.appendChild(canonical)
    }
    canonical.href = `${window.location.origin}${canonicalPath}`
  }, [route])

  const activePage = route.page
  const connected = status === 'CONNECTED' && Boolean(publicKey)
  const [notificationPanel, setNotificationPanel] = useState<{ scope: string; notification?: AlertNotification } | null>(null)
  const notificationScope = `${status}:${publicKey}:${networkPassphrase}`
  const openNotifications = useCallback((notification?: AlertNotification) => {
    setNotificationPanel({ scope: notificationScope, notification })
    if (route.page === 'landing') setActivePage('home')
  }, [notificationScope, route.page, setActivePage])
  const alertsModel = useAlertNotifications(
    connected ? publicKey : null,
    openNotifications,
    networkPassphrase ?? '',
  )
  const riskProfileModel = useRiskProfile(connected ? publicKey : null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [terminalOpen, setTerminalOpen] = useState(false)
  const [terminalLines, setTerminalLines] = useState<TerminalLine[]>(initialLines)
  const [terminalPools, setTerminalPools] = useState<DeFiPool[]>([])
  const [showQuiz, setShowQuiz] = useState(false)
  const [localPositions, setLocalPositions] = useState<LocalPosition[]>(() =>
    loadPositionsFromStorage(publicKey),
  )

  const riskProfile = riskProfileModel.completedProfile
    ? riskLevelToProfile(riskProfileModel.completedProfile.effectiveLevel)
    : null

  useEffect(() => {
    queueMicrotask(() => {
      setLocalPositions(loadPositionsFromStorage(publicKey))
    })
  }, [publicKey])

  useEffect(() => {
    if (!connected || !publicKey || !networkUrl) return
    const controller = new AbortController()
    const known = new Set(loadPositionsFromStorage(publicKey).map((p) => p.poolId))

    recoverLpPositions(networkUrl, publicKey, known, controller.signal)
      .then((recovered) => {
        if (controller.signal.aborted || recovered.length === 0) return
        setLocalPositions((current) => {
          const have = new Set(current.map((p) => p.poolId))
          const additions = recovered.filter((p) => !have.has(p.poolId))
          if (additions.length === 0) return current
          const next = mergePositionsByPool([...current, ...additions])
          savePositionsToStorage(next, publicKey)
          return next
        })
      })
      .catch(() => {
        /* recovery is best effort; local records keep working */
      })

    return () => controller.abort()
  }, [connected, publicKey, networkUrl])

  useEffect(() => {
    let lastCtrlKTime = 0
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        lastCtrlKTime = Date.now()
        setPaletteOpen((v) => !v)
      }
      if (
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') ||
        (e.key.toLowerCase() === 'j' && Date.now() - lastCtrlKTime < 1500)
      ) {
        e.preventDefault()
        setTerminalOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  const appendLines = useCallback((lines: TerminalLine[]) => {
    setTerminalLines((current) => [...current, ...lines])
    setTerminalOpen(true)
  }, [])

  const handleWithdrawn = useCallback((idOrPoolId: string, withdrawnAmount: number) => {
    setLocalPositions((current) => {
      const pos = current.find((p) => p.id === idOrPoolId || p.poolId === idOrPoolId || p.asset === idOrPoolId)
      if (!pos) return current
      let next: LocalPosition[]
      if (withdrawnAmount >= pos.amount || withdrawnAmount <= 0) {
        next = current.filter((p) => p.id !== pos.id)
      } else {
        next = current.map((p) =>
          p.id === pos.id ? { ...p, amount: Math.max(0, p.amount - withdrawnAmount) } : p,
        )
      }
      savePositionsToStorage(next, publicKey)
      return next
    })
    refreshBalances()
  }, [publicKey, refreshBalances])

  const handlePositionAdded = useCallback((pos: Omit<LocalPosition, 'id'>) => {
    setLocalPositions((current) => {
      const next = addPosition(current, { ...pos, id: `${pos.hash || pos.poolId}-${Date.now()}` })
      savePositionsToStorage(next, publicKey)
      return next
    })
    refreshBalances()
  }, [publicKey, refreshBalances])

  useEffect(() => {
    if (activePage === 'home') refreshBalances()
  }, [activePage, refreshBalances])

  const xlmBalance = getBestTokenBalance(balances, 'XLM')
  const usdcBalance = getBestTokenBalance(balances, 'USDC')

  const commandContext = useMemo<CommandContext>(
    () => ({
      networkPassphrase,
      networkUrl,
      pools: terminalPools,
      positions: localPositions,
      publicKey,
      status,
      xlmBalance,
      usdcBalance,
      onPositionAdded: handlePositionAdded,
      onWithdrawn: handleWithdrawn,
    }),
    [networkPassphrase, networkUrl, terminalPools, localPositions, publicKey, status, xlmBalance, usdcBalance, handlePositionAdded, handleWithdrawn],
  )

  const handleLaunchApp = () => {
    setActivePage('home')
  }

  if (activePage === 'landing') {
    return (
      <Suspense fallback={<PageFallback />}>
        <LandingPage
          onLaunch={handleLaunchApp}
          onOpenDocs={() => setActivePage('docs')}
        />
      </Suspense>
    )
  }

  return (
    <div className="min-h-screen bg-[#080B10] text-[#F0F0F0]">
      <Header
        activePage={activePage}
        onPageChange={setActivePage}
        onToggleTerminal={() => setTerminalOpen(true)}
        unreadAlerts={alertsModel.unreadCount}
        notificationsOpen={notificationPanel?.scope === notificationScope}
        onOpenNotifications={() => openNotifications()}
        riskLevel={riskProfileModel.completedProfile?.effectiveLevel ?? null}
        onOpenRiskAssessment={() => setShowQuiz(true)}
      />

      <main
        className={`terminal8-product-ui mx-auto w-full ${
          activePage === 'docs'
            ? 'max-w-[1440px] px-4 py-0 sm:px-6'
            : 'max-w-[1280px] px-4 py-8 sm:px-6 sm:py-10'
        } ${
          terminalOpen ? 'pb-8 md:pb-88' : 'pb-8 md:pb-20'
        }`}
      >
        {activePage === 'home' ? (
          <div className="space-y-6">
            <DefiOperations
              balances={balances}
              onCatalogPoolsChange={setTerminalPools}
              onPositionAdded={handlePositionAdded}
              onRetakeQuiz={() => setShowQuiz(true)}
              onWithdrawn={handleWithdrawn}
              positions={localPositions}
              riskProfile={riskProfile}
              riskProfileModel={riskProfileModel}
              routeDetailTab={route.detailTab ?? 'overview'}
              routePoolId={route.poolId ?? null}
              onDetailRouteChange={(poolId, detailTab) => {
                navigate(poolId ? { page: 'home', poolId, detailTab } : { page: 'home' })
              }}
              usdcBalance={usdcBalance}
              xlmBalance={xlmBalance}
            />
          </div>
        ) : activePage === 'tester' ? (
          <Suspense fallback={<PageFallback />}>
            <ApiTesterView />
          </Suspense>
        ) : (
          <Suspense fallback={<PageFallback />}>
            <DocsPage onOpenDashboard={() => setActivePage('home')} />
          </Suspense>
        )}
      </main>

      {notificationPanel?.scope === notificationScope && (
        <NotificationsPanel key={notificationScope} model={alertsModel} positions={localPositions} initialNotification={notificationPanel.notification} onClose={() => setNotificationPanel(null)} />
      )}
      {showQuiz && (
        <RiskQuiz
          connected={connected}
          model={riskProfileModel}
          onClose={() => setShowQuiz(false)}
          onConnectWallet={() => void connect()}
        />
      )}

      <CommandPalette
        commandContext={commandContext}
        lines={terminalLines}
        onClear={() => setTerminalLines([])}
        onClose={() => setPaletteOpen(false)}
        onSubmitLines={appendLines}
        open={paletteOpen}
      />
      <BottomTerminal
        commandContext={commandContext}
        lines={terminalLines}
        onClear={() => setTerminalLines([])}
        onClose={() => setTerminalOpen(false)}
        onOpen={() => setTerminalOpen(true)}
        onRunCommand={appendLines}
        open={terminalOpen}
      />
    </div>
  )
}

function App() {
  return (
    <WalletProvider>
      <AppInner />
    </WalletProvider>
  )
}

export default App
