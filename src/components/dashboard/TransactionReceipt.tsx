import { useState } from 'react'
import { Check, CheckCircle2, Clock3, Copy, ExternalLink } from 'lucide-react'

export function TransactionReceipt({
  details,
  hash,
  status = 'confirmed',
  subtitle = 'Your position is now active.',
  title = 'Deposit confirmed',
}: {
  details?: Array<{ label: string; value: string }>
  hash: string
  status?: 'confirmed' | 'pending'
  subtitle?: string
  title?: string
}) {
  const [copied, setCopied] = useState(false)
  const shortHash = hash.length > 20 ? `${hash.slice(0, 10)}...${hash.slice(-8)}` : hash
  const isPending = status === 'pending'

  const copyHash = async () => {
    try {
      await navigator.clipboard.writeText(hash)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div
      className={`mt-4 overflow-hidden rounded-lg border ${
        isPending ? 'border-[#F2C12E]/25 bg-[#15130C]' : 'border-[#35D49A]/25 bg-[#0C1513]'
      }`}
    >
      <div className="flex items-start gap-3 px-4 py-4">
        <span
          className={`flex size-8 shrink-0 items-center justify-center rounded-full ${
            isPending ? 'bg-[#F2C12E]/10 text-[#F2C12E]' : 'bg-[#35D49A]/10 text-[#35D49A]'
          }`}
        >
          {isPending ? <Clock3 size={17} strokeWidth={2} /> : <CheckCircle2 size={17} strokeWidth={2} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-white">{title}</p>
            <span
              className={`rounded border px-2 py-1 text-[10px] font-medium ${
                isPending
                  ? 'border-[#F2C12E]/25 bg-[#F2C12E]/[0.08] text-[#F2C12E]'
                  : 'border-[#35D49A]/20 bg-[#35D49A]/[0.06] text-[#35D49A]'
              }`}
            >
              {isPending ? 'Pending' : 'Confirmed'}
            </span>
          </div>
          <p className="mt-1 text-xs text-[#98A6B7]">{subtitle}</p>
        </div>
      </div>
      {details && details.length > 0 && (
        <div className="space-y-1.5 border-t border-white/[0.07] bg-black/15 px-4 py-3 text-[11px]">
          {details.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3">
              <span className="text-[#718096]">{row.label}</span>
              <span className="font-mono text-[#D7DEE8]">{row.value}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-white/[0.07] bg-black/10 px-4 py-3">
        <span className="text-[11px] text-[#718096]">Transaction</span>
        <code className="min-w-0 flex-1 truncate text-right text-[11px] text-[#D7DEE8]" title={hash}>{shortHash}</code>
        <button
          aria-label={copied ? 'Transaction ID copied' : 'Copy transaction ID'}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-[#718096] transition hover:bg-white/[0.06] hover:text-white"
          onClick={() => void copyHash()}
          title={copied ? 'Copied' : 'Copy transaction ID'}
          type="button"
        >
          {copied ? <Check size={14} className="text-[#35D49A]" /> : <Copy size={14} />}
        </button>
        <a
          aria-label="View transaction on Stellar Expert"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-[#718096] transition hover:bg-white/[0.06] hover:text-white"
          href={`https://stellar.expert/explorer/testnet/tx/${hash}`}
          rel="noreferrer"
          target="_blank"
          title="View on Stellar Expert"
        >
          <ExternalLink size={14} />
        </a>
      </div>
    </div>
  )
}
