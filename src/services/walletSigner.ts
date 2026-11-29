import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit'
import type { FreighterSignFn } from './terminal8Api'

/**
 * Signs a Stellar XDR transaction using whichever wallet is currently active
 * in StellarWalletsKit (Freighter, xBull, LOBSTR, Albedo).
 */
export const signWithConnectedWallet: FreighterSignFn = (xdr, opts) =>
  StellarWalletsKit.signTransaction(xdr, {
    networkPassphrase: opts.networkPassphrase,
    address: opts.accountToSign,
  })
