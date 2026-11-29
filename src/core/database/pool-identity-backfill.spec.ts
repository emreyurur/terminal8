import {
  assertExistingPoolsMatchNetwork,
  POOL_NETWORKS,
  resolveDeploymentNetwork,
} from "./pool-identity-backfill";

const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";
const TESTNET_USDC = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const MAINNET_USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

describe("pool-identity-backfill", () => {
  describe("resolveDeploymentNetwork", () => {
    it("resolves testnet from the Stellar Testnet passphrase", () => {
      expect(resolveDeploymentNetwork(TESTNET_PASSPHRASE)).toBe(
        POOL_NETWORKS.TESTNET,
      );
    });

    it("resolves mainnet from the Stellar Mainnet passphrase", () => {
      expect(resolveDeploymentNetwork(MAINNET_PASSPHRASE)).toBe(
        POOL_NETWORKS.MAINNET,
      );
    });

    it("throws when NETWORK_PASSPHRASE is missing or ambiguous", () => {
      expect(() => resolveDeploymentNetwork(undefined)).toThrow(/ambiguous/);
      expect(() => resolveDeploymentNetwork("")).toThrow(/ambiguous/);
      expect(() => resolveDeploymentNetwork("Custom Network")).toThrow(
        /ambiguous/,
      );
    });
  });

  describe("assertExistingPoolsMatchNetwork", () => {
    it("passes when existing issuers match the target network", () => {
      expect(() =>
        assertExistingPoolsMatchNetwork(
          [{ assetAIssuer: null, assetBIssuer: TESTNET_USDC }],
          POOL_NETWORKS.TESTNET,
        ),
      ).not.toThrow();

      expect(() =>
        assertExistingPoolsMatchNetwork(
          [{ assetAIssuer: MAINNET_USDC, assetBIssuer: null }],
          POOL_NETWORKS.MAINNET,
        ),
      ).not.toThrow();
    });

    it("throws when Mainnet USDC issuer is present on a Testnet backfill", () => {
      expect(() =>
        assertExistingPoolsMatchNetwork(
          [{ assetAIssuer: null, assetBIssuer: MAINNET_USDC }],
          POOL_NETWORKS.TESTNET,
        ),
      ).toThrow(/belonging to another Stellar network/);
    });

    it("throws when Testnet USDC issuer is present on a Mainnet backfill", () => {
      expect(() =>
        assertExistingPoolsMatchNetwork(
          [{ assetAIssuer: TESTNET_USDC, assetBIssuer: null }],
          POOL_NETWORKS.MAINNET,
        ),
      ).toThrow(/belonging to another Stellar network/);
    });
  });
});
