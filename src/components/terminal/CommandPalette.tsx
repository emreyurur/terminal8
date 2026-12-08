import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, CornerDownLeft, Maximize2, Minimize2, Terminal, Trash2, X } from 'lucide-react'
import { truncatePublicKey } from '../../lib/format'
import { availableCommands, runCommand, type CommandContext, type TerminalLine } from './commandRegistry'
import { TerminalStream } from './TerminalStream'

const AUTOCOMPLETE_WORDS = [
  'pools',
  'pools classic',
  'pools aquarius',
  'pools soroswap',
  'pool ',
  'positions',
  'position ',
  'deposit ',
  'withdraw ',
  'status ',
  'balance',
  'whoami',
  'network',
  'help',
  'clear',
]

const QUICK_COMMANDS = [
  { label: 'pools', command: 'pools', autoRun: true },
  { label: 'positions', command: 'positions', autoRun: true },
  { label: 'balance', command: 'balance', autoRun: true },
  { label: 'network', command: 'network', autoRun: true },
  { label: 'help', command: 'help', autoRun: true },
] as const

function getShortcutPrefix(): string {
  if (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent)) {
    return '⌘'
  }
  return 'Ctrl+'
}

const SHORTCUT_PREFIX = getShortcutPrefix()

function useCommandInput({
  commandContext,
  executing,
  onClear,
  onEmit,
  setExecuting,
}: {
  commandContext: CommandContext | null
  executing: boolean
  onClear: () => void
  onEmit: (lines: TerminalLine[]) => void
  setExecuting: (value: boolean) => void
}) {
  const [input, setInput] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [historyIndex, setHistoryIndex] = useState(-1)
  const draftRef = useRef('')

  const executeRaw = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed || executing) return

      setInput('')
      setHistoryIndex(-1)
      draftRef.current = ''
      setHistory((prev) => (prev[0] === trimmed ? prev : [trimmed, ...prev.slice(0, 49)]))

      if (trimmed.toLowerCase() === 'clear') {
        onClear()
        return
      }

      onEmit([{ id: `cmd-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`, kind: 'command', text: trimmed }])

      if (!commandContext) {
        onEmit([{ id: `err-${Date.now()}`, kind: 'error', text: 'Terminal context not available.' }])
        return
      }

      setExecuting(true)
      try {
        await runCommand(trimmed, commandContext, (line) => onEmit([line]))
      } finally {
        setExecuting(false)
      }
    },
    [commandContext, executing, onClear, onEmit, setExecuting],
  )

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      if (history.length === 0) return
      event.preventDefault()
      if (historyIndex === -1) {
        draftRef.current = input
      }
      const nextIndex = Math.min(historyIndex + 1, history.length - 1)
      setHistoryIndex(nextIndex)
      setInput(history[nextIndex])
      return
    }

    if (event.key === 'ArrowDown') {
      if (historyIndex === -1) return
      event.preventDefault()
      const nextIndex = historyIndex - 1
      setHistoryIndex(nextIndex)
      setInput(nextIndex === -1 ? draftRef.current : history[nextIndex])
      return
    }

    if (event.key === 'Tab') {
      const trimmed = input.trimStart().toLowerCase()
      if (!trimmed) return
      const match = AUTOCOMPLETE_WORDS.find((candidate) => candidate.startsWith(trimmed) && candidate !== trimmed)
      if (match) {
        event.preventDefault()
        setInput(match)
      }
    }
  }

  return {
    input,
    setInput: (value: string) => {
      setHistoryIndex(-1)
      setInput(value)
    },
    executeRaw,
    handleKeyDown,
  }
}

// ─── Command Palette (Ctrl+K / Cmd+K modal) ───────────────────────────────────

type CommandPaletteProps = {
  commandContext: CommandContext | null
  lines: TerminalLine[]
  open: boolean
  onClear: () => void
  onClose: () => void
  onSubmitLines: (lines: TerminalLine[]) => void
}

export function CommandPalette({
  commandContext,
  lines,
  open,
  onClear,
  onClose,
  onSubmitLines,
}: CommandPaletteProps) {
  const [executing, setExecuting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const shortcutPrefix = SHORTCUT_PREFIX

  const { input, setInput, executeRaw, handleKeyDown } = useCommandInput({
    commandContext,
    executing,
    onClear,
    onEmit: onSubmitLines,
    setExecuting,
  })

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  useEffect(() => {
    if (!open) return
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose, open])

  const handleSubmit = async (event: { preventDefault(): void }) => {
    event.preventDefault()
    await executeRaw(input)
  }

  const handleSelectCommand = (cmd: string) => {
    if (cmd.endsWith(' ')) {
      setInput(cmd)
      inputRef.current?.focus()
    } else {
      void executeRaw(cmd)
    }
  }

  if (!open) return null

  return (
    <div
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080B10]/80 px-4 backdrop-blur-md"
      role="dialog"
    >
      <button aria-label="Close" className="absolute inset-0 cursor-default" onClick={onClose} type="button" />
      <section className="relative w-full max-w-3xl overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0C1118] text-[#F0F0F0] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center rounded-lg border border-[#F2C12E]/30 bg-[#F2C12E]/10 text-[#F2C12E]">
              <Terminal className="size-3.5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-xs font-semibold text-white">Command Palette</p>
              <p className="text-[11px] text-[#718096]">
                Multi-protocol Stellar CLI · {shortcutPrefix}K
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              aria-label="Clear terminal output"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 text-[11px] text-[#98A6B7] transition hover:border-white/[0.18] hover:text-white"
              onClick={onClear}
              type="button"
            >
              <Trash2 className="size-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
            <button
              aria-label="Close"
              className="inline-flex size-7 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-[#98A6B7] transition hover:border-[#F2C12E]/45 hover:text-[#F2C12E]"
              onClick={onClose}
              type="button"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <form className="flex items-center gap-2.5 border-b border-white/[0.08] bg-[#080B10]/70 px-5 py-3.5" onSubmit={handleSubmit}>
          <span className={`font-terminal text-sm font-semibold ${executing ? 'text-[#F2C12E]' : 'text-[#35D49A]'}`}>
            {executing ? '⟳' : '❯'}
          </span>
          <input
            ref={inputRef}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent font-terminal text-sm text-white outline-none placeholder:text-[#657284]"
            disabled={executing}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="pools · pool 1 · deposit 1 10 · status <hash> · help"
            value={input}
          />
          <kbd className="hidden rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-[#718096] sm:inline-block">
            Tab
          </kbd>
        </form>

        <div className="space-y-3 p-4 sm:p-5">
          <TerminalStream className="max-h-72 min-h-52" lines={lines} onSelectCommand={handleSelectCommand} />
          <div className="flex flex-wrap items-center gap-1.5">
            {availableCommands.slice(0, 9).map((command) => {
              const token = command.split(' ')[0]
              const needsArg = command.includes('<')
              return (
                <button
                  className="rounded-md border border-white/[0.08] bg-[#101722] px-2.5 py-1 font-terminal text-[11px] text-[#98A6B7] transition hover:border-[#F2C12E]/45 hover:text-[#F2C12E]"
                  key={command}
                  onClick={() => {
                    if (needsArg) {
                      setInput(`${token} `)
                      inputRef.current?.focus()
                    } else {
                      void executeRaw(token)
                    }
                  }}
                  type="button"
                >
                  {command}
                </button>
              )
            })}
          </div>
        </div>
      </section>
    </div>
  )
}

// ─── Bottom Terminal Dock ─────────────────────────────────────────────────────

export function BottomTerminal({
  commandContext,
  lines,
  onClear,
  onClose,
  onOpen,
  onRunCommand,
  open,
}: {
  commandContext: CommandContext | null
  lines: TerminalLine[]
  onClear: () => void
  onClose: () => void
  onOpen: () => void
  onRunCommand: (lines: TerminalLine[]) => void
  open: boolean
}) {
  const [executing, setExecuting] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const shortcutPrefix = SHORTCUT_PREFIX

  const { input, setInput, executeRaw, handleKeyDown } = useCommandInput({
    commandContext,
    executing,
    onClear,
    onEmit: onRunCommand,
    setExecuting,
  })

  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  const handleSubmit = async (event: { preventDefault(): void }) => {
    event.preventDefault()
    await executeRaw(input)
  }

  const handleSelectCommand = (cmd: string) => {
    if (cmd.endsWith(' ')) {
      setInput(cmd)
      inputRef.current?.focus()
    } else {
      void executeRaw(cmd)
    }
  }

  const isConnected = commandContext?.status === 'CONNECTED' && Boolean(commandContext.publicKey)
  const poolCount = commandContext?.pools.length ?? 0
  const positionCount = commandContext?.positions.length ?? 0

  if (!open) {
    return (
      <button
        className="fixed inset-x-0 bottom-0 z-40 hidden h-10 items-center justify-between border-t border-white/[0.08] bg-[#0C1118]/95 px-6 text-left text-xs text-[#D7DEE8] backdrop-blur-xl transition hover:bg-[#111824] md:flex"
        onClick={onOpen}
        type="button"
      >
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-2 font-semibold text-white">
            <span className={`size-2 rounded-full ${isConnected ? 'bg-[#35D49A]' : 'bg-[#657284]'}`} />
            <Terminal className="size-3.5 text-[#F2C12E]" aria-hidden="true" />
            <span>Terminal8 CLI</span>
          </span>
          <span className="hidden text-[#718096] lg:inline">
            {isConnected && commandContext?.publicKey
              ? `${truncatePublicKey(commandContext.publicKey)} · ${positionCount} position${positionCount !== 1 ? 's' : ''}`
              : 'Wallet disconnected'}
            {poolCount > 0 ? ` · ${poolCount} live pools` : ''}
          </span>
        </span>
        <span className="inline-flex items-center gap-2 font-terminal text-[11px] text-[#98A6B7]">
          <kbd className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[10px]">
            {shortcutPrefix}J
          </kbd>
          <ChevronUp className="size-3.5" aria-hidden="true" />
        </span>
      </button>
    )
  }

  return (
    <section
      aria-label="Terminal8 CLI"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.09] bg-[#0C1118]/98 text-[#F0F0F0] shadow-[0_-16px_48px_rgba(0,0,0,0.65)] backdrop-blur-xl"
    >
      {/* Header / Status Bar */}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-1.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-white">
            <Terminal className="size-3.5 text-[#F2C12E]" aria-hidden="true" />
            <span>Terminal8 CLI</span>
          </span>

          {executing ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F2C12E]/30 bg-[#F2C12E]/10 px-2.5 py-0.5 font-terminal text-[11px] text-[#F2C12E]">
              <span className="inline-block size-1.5 animate-pulse rounded-full bg-[#F2C12E]" />
              executing…
            </span>
          ) : (
            <div className="hidden items-center gap-2 text-[11px] sm:flex">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono ${
                  isConnected
                    ? 'border-[#35D49A]/25 bg-[#35D49A]/10 text-[#35D49A]'
                    : 'border-white/[0.08] bg-white/[0.03] text-[#98A6B7]'
                }`}
              >
                <span className={`size-1.5 rounded-full ${isConnected ? 'bg-[#35D49A]' : 'bg-[#657284]'}`} />
                {isConnected && commandContext?.publicKey
                  ? truncatePublicKey(commandContext.publicKey)
                  : 'Disconnected'}
              </span>
              <span className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 py-0.5 text-[#98A6B7]">
                {poolCount} pools · {positionCount} pos
              </span>
            </div>
          )}
        </div>

        {/* Quick Command Chips & Controls */}
        <div className="flex items-center gap-1.5">
          <div className="mr-1 hidden items-center gap-1 lg:flex">
            {QUICK_COMMANDS.map((item) => (
              <button
                className="rounded-md border border-white/[0.07] bg-[#101722] px-2 py-1 font-terminal text-[11px] text-[#98A6B7] transition hover:border-[#F2C12E]/40 hover:text-white disabled:opacity-40"
                disabled={executing}
                key={item.label}
                onClick={() => void executeRaw(item.command)}
                type="button"
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            aria-label="Clear terminal"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 text-[11px] text-[#98A6B7] transition hover:border-white/[0.18] hover:text-white"
            onClick={onClear}
            title="Clear output"
            type="button"
          >
            <Trash2 className="size-3" aria-hidden="true" />
            <span className="hidden sm:inline">Clear</span>
          </button>

          <button
            aria-label={expanded ? 'Compact terminal height' : 'Expand terminal height'}
            className="inline-flex size-7 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-[#98A6B7] transition hover:border-white/[0.18] hover:text-white"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Compact height' : 'Expand height'}
            type="button"
          >
            {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </button>

          <kbd className="hidden rounded border border-white/[0.08] bg-white/[0.03] px-2 py-1 font-terminal text-[10px] text-[#718096] sm:inline-block">
            {shortcutPrefix}J
          </kbd>

          <button
            aria-label="Close terminal"
            className="inline-flex size-7 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-[#98A6B7] transition hover:border-[#F2C12E]/45 hover:text-[#F2C12E]"
            onClick={onClose}
            title="Minimize terminal"
            type="button"
          >
            <ChevronDown className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Stream + Command Input */}
      <div className="mx-auto grid max-w-[1440px] gap-2.5 px-4 py-3 sm:px-6">
        <TerminalStream
          className={expanded ? 'h-80 sm:h-96' : 'h-48 sm:h-56'}
          lines={lines}
          onSelectCommand={handleSelectCommand}
        />

        <form
          className={`flex h-10 items-center gap-2.5 rounded-xl border bg-[#080B10] px-3.5 transition-colors duration-150 ${
            executing
              ? 'border-[#F2C12E]/35'
              : 'border-white/[0.09] focus-within:border-[#F2C12E]/45'
          }`}
          onSubmit={handleSubmit}
        >
          <span className={`font-terminal text-sm font-semibold ${executing ? 'text-[#F2C12E]' : 'text-[#35D49A]'}`}>
            {executing ? '⟳' : '❯'}
          </span>
          <input
            ref={inputRef}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent font-terminal text-xs text-white outline-none placeholder:text-[#657284] sm:text-sm"
            disabled={executing}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={executing ? 'Running command...' : 'help · pools · deposit 1 10 · status <hash> (↑/↓ history, Tab complete)'}
            value={input}
          />
          {input && !executing && (
            <button
              aria-label="Run command"
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-[#F2C12E] px-2 text-[11px] font-semibold text-[#080B10] transition hover:bg-[#FDE047]"
              type="submit"
            >
              <CornerDownLeft className="size-3" aria-hidden="true" />
              <span className="hidden sm:inline">Run</span>
            </button>
          )}
        </form>
      </div>
    </section>
  )
}
