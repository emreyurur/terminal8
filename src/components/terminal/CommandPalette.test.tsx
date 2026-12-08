import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BottomTerminal, CommandPalette } from './CommandPalette'
import type { CommandContext, TerminalLine } from './commandRegistry'

const mockContext: CommandContext = {
  balances: [
    { id: 'native', code: 'XLM', issuer: '', balance: '123.45', assetType: 'native', isNative: true },
    { id: 'aqua', code: 'AQUA', issuer: 'GBNZ', balance: '500', assetType: 'credit_alphanum4', isNative: false },
  ],
  networkPassphrase: 'Test SDF Network ; September 2015',
  networkUrl: 'https://horizon-testnet.stellar.org',
  pools: [],
  positions: [],
  publicKey: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  status: 'CONNECTED',
  xlmBalance: 123.45,
  usdcBalance: 0,
  onPositionAdded: vi.fn(),
  onWithdrawn: vi.fn(),
}

function Harness({ open = true }: { open?: boolean }) {
  const [lines, setLines] = useState<TerminalLine[]>([])
  const [isOpen, setIsOpen] = useState(open)
  return (
    <BottomTerminal
      commandContext={mockContext}
      lines={lines}
      onClear={() => setLines([])}
      onClose={() => setIsOpen(false)}
      onOpen={() => setIsOpen(true)}
      onRunCommand={(next) => setLines((prev) => [...prev, ...next])}
      open={isOpen}
    />
  )
}

describe('BottomTerminal and CommandPalette UI/UX', () => {
  it('supports Tab autocomplete, ArrowUp/ArrowDown command history, quick chips, and Clear', async () => {
    render(<Harness />)

    const input = screen.getByRole('textbox')

    // Tab autocomplete: "bal" -> "balance"
    fireEvent.change(input, { target: { value: 'bal' } })
    fireEvent.keyDown(input, { key: 'Tab' })
    expect(input).toHaveValue('balance')

    // Submit command and verify multi-token balance output
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(screen.getByText(/AQUA/)).toBeInTheDocument())
    expect(screen.getByText(/123\.4500000/)).toBeInTheDocument()

    // ArrowUp recalls previous command
    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(input).toHaveValue('balance')

    // ArrowDown returns to empty draft
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input).toHaveValue('')

    // Clicking quick chip "help" renders interactive command reference
    fireEvent.click(screen.getByRole('button', { name: 'help' }))
    await waitFor(() => expect(screen.getByText('Command Reference')).toBeInTheDocument())

    // Clicking Clear resets output
    fireEvent.click(screen.getByRole('button', { name: 'Clear terminal' }))
    expect(screen.getByText(/Terminal cleared/i)).toBeInTheDocument()
  })

  it('keeps CommandPalette open to show output when running a command', async () => {
    const onClose = vi.fn()
    function PaletteHarness() {
      const [lines, setLines] = useState<TerminalLine[]>([])
      return (
        <CommandPalette
          commandContext={mockContext}
          lines={lines}
          onClear={() => setLines([])}
          onClose={onClose}
          onSubmitLines={(next) => setLines((prev) => [...prev, ...next])}
          open={true}
        />
      )
    }

    render(<PaletteHarness />)
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'whoami' } })
    fireEvent.submit(input.closest('form')!)

    await waitFor(() => expect(screen.getByText(/TESTNET/)).toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()
  })
})
