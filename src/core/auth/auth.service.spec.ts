import { JwtService } from "@nestjs/jwt";
import { Keypair, Networks, Transaction } from "@stellar/stellar-sdk";
import { AuthService } from "./auth.service";

describe("AuthService", () => {
  it("authenticates a wallet after signing a Stellar challenge", async () => {
    const nonces = new Map<string, string>();
    const jwt = new JwtService({ secret: "auth-service-test" });
    const auth = new AuthService(
      jwt,
      {
        set: async (key: string, value: string) => nonces.set(key, value),
        get: async (key: string) => nonces.get(key),
        del: async (key: string) => nonces.delete(key),
      } as never,
      { networkPassphrase: Networks.TESTNET } as never,
    );
    const wallet = Keypair.random();
    const publicKey = wallet.publicKey();
    const tx = new Transaction(
      await auth.createChallenge(publicKey),
      Networks.TESTNET,
    );
    tx.sign(wallet);

    const { accessToken } = await auth.verifyChallenge(tx.toXDR());

    expect(jwt.verify(accessToken)).toMatchObject({ sub: publicKey });
    await expect(auth.verifyChallenge(tx.toXDR())).rejects.toThrow(
      "Challenge expired or invalid",
    );
  });
});
