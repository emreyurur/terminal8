import { useEffect, useRef, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import type { TerminalLine } from './commandRegistry'

export function TerminalStream({
  className = 'h-64',
  lines,
  onSelectCommand,
}: {
  className?: string
  lines: TerminalLine[]
  onSelectCommand?: (cmd: string) => void
}) {
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth' })
  }, [lines])

  return (
    <div
      className={`${className} terminal-scroll font-terminal overflow-y-auto rounded-xl border border-white/[0.08] bg-[#080B10]/95 p-4 text-[13px] leading-relaxed`}
    >
      <div className="space-y-1.5">
        {lines.length === 0 ? (
          <p className="text-xs text-[#657284]">
            Terminal cleared. Type <code className="text-[#F2C12E]">help</code> or pick a command below.
          </p>
        ) : (
          lines.map((line) => {
            if (line.kind === 'help') {
              return <HelpBlock key={line.id} onSelectCommand={onSelectCommand} />
            }

            if (line.kind === 'transaction') {
              return <TransactionLine hash={line.hash} href={line.href} key={line.id} />
            }

            const prefix =
              line.kind === 'command'
                ? '❯'
                : line.kind === 'success'
                  ? '✓'
                  : line.kind === 'error'
                    ? '✕'
                    : '·'

            const textColor =
              line.kind === 'success'
                ? 'text-[#35D49A]'
                : line.kind === 'error'
                  ? 'text-[#FF5C6C]'
                  : line.kind === 'command'
                    ? 'text-[#F2C12E]'
                    : 'text-[#C8D2DF]'

            return (
              <div
                className={`flex items-start gap-2.5 ${line.kind === 'command' ? 'pt-1.5 first:pt-0' : ''}`}
                key={line.id}
              >
                <span className={`shrink-0 select-none text-xs leading-5 opacity-75 ${textColor}`}>
                  {prefix}
                </span>
                <p className={`min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap break-words text-xs leading-5 ${textColor}`}>
                  {line.text}
                </p>
              </div>
            )
          })
        )}
        <div ref={endRef} />
      </div>
    </div>
  )
}

function TransactionLine({ hash, href }: { hash: string; href: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(hash)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="my-1 flex items-center gap-2 rounded-lg border border-[#35D49A]/25 bg-[#35D49A]/[0.06] px-3 py-2 text-[#35D49A]">
      <a
        aria-label={`Open transaction ${hash} in Stellar Explorer`}
        className="group flex min-w-0 flex-1 items-start gap-2.5 transition hover:text-[#6EE7B7]"
        href={href}
        rel="noopener noreferrer"
        target="_blank"
      >
        <ExternalLink className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#7FA99B]">
            Stellar Expert Transaction
          </span>
          <span className="block break-all font-mono text-xs leading-5 underline decoration-[#35D49A]/35 underline-offset-2 group-hover:decoration-[#35D49A]">
            {hash}
          </span>
        </span>
      </a>
      <button
        aria-label={copied ? 'Transaction hash copied' : 'Copy transaction hash'}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04] text-[#98A6B7] transition hover:border-[#35D49A]/40 hover:text-white"
        onClick={() => void handleCopy()}
        title={copied ? 'Copied' : 'Copy hash'}
        type="button"
      >
        {copied ? <Check className="size-3.5 text-[#35D49A]" /> : <Copy className="size-3.5" />}
      </button>
    </div>
  )
}

function HelpBlock({ onSelectCommand }: { onSelectCommand?: (cmd: string) => void }) {
  const groups = [
    {
      label: 'Pools',
      cmds: [
        { cmd: 'pools [classic|aquarius|soroswap]', fill: 'pools', desc: 'List live pools (optional protocol filter)' },
        { cmd: 'pool <number>', fill: 'pool 1', desc: 'Show pool metrics, capabilities, and full ID' },
      ],
    },
    {
      label: 'Positions & Transactions',
      cmds: [
        { cmd: 'positions', fill: 'positions', desc: 'List active wallet positions' },
        { cmd: 'position <number>', fill: 'position 1', desc: 'Inspect one position' },
        { cmd: 'deposit <pool> <amount-a> [amount-b]', fill: 'deposit 1 ', desc: 'Build & sign Classic or Soroban deposit' },
        { cmd: 'withdraw <position> [amount|--full]', fill: 'withdraw 1 --full', desc: 'Build & sign Classic withdrawal' },
        { cmd: 'status <tx-hash>', fill: 'status ', desc: 'Check Soroban transaction ledger finality' },
      ],
    },
    {
      label: 'Wallet & Terminal',
      cmds: [
        { cmd: 'balance', fill: 'balance', desc: 'Show connected wallet token balances' },
        { cmd: 'whoami', fill: 'whoami', desc: 'Show connected wallet address' },
        { cmd: 'network', fill: 'network', desc: 'Show Stellar network & Horizon endpoint' },
        { cmd: 'clear', fill: 'clear', desc: 'Clear terminal output' },
      ],
    },
  ]

  return (
    <div className="my-1 space-y-3 rounded-xl border border-white/[0.08] bg-[#0F141C] p-4">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#F2C12E]">
          Command Reference
        </p>
        <span className="text-[10px] text-[#718096]">↑/↓ history · Tab autocomplete</span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {groups.map((group) => (
          <div className="space-y-1.5" key={group.label}>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#718096]">
              {group.label}
            </p>
            <div className="space-y-1">
              {group.cmds.map(({ cmd, desc, fill }) => (
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5" key={cmd}>
                  {onSelectCommand ? (
                    <button
                      className="rounded border border-white/[0.08] bg-[#080B10] px-2 py-0.5 text-left font-mono text-[11px] text-[#F2C12E] transition hover:border-[#F2C12E]/45 hover:bg-[#F2C12E]/10"
                      onClick={() => onSelectCommand(fill)}
                      type="button"
                    >
                      {cmd}
                    </button>
                  ) : (
                    <code className="rounded border border-white/[0.08] bg-[#080B10] px-2 py-0.5 font-mono text-[11px] text-[#F2C12E]">
                      {cmd}
                    </code>
                  )}
                  <span className="text-[11px] text-[#98A6B7]">{desc}</span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
