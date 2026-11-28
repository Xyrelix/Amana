// SEP-24 cash-out behind one interface. Demo uses MockAnchor (always labeled simulated).

export interface WithdrawInput {
  account: string; // recipient G address
  asset: string;   // e.g. "MUSDC"
  amount: string;  // integer, 7-decimal stroops
}

export interface Withdrawal {
  id: string;
  status: "pending" | "completed";
  simulated: boolean;
  fiatCurrency: string;
  fiatAmount: string;
}

export interface Anchor {
  startWithdrawal(input: WithdrawInput): Promise<Withdrawal>;
}

const STROOPS = 10_000_000n;

export class MockAnchor implements Anchor {
  // ponytail: fixed rate and instant completion; real anchors quote and settle asynchronously
  constructor(private ngnPerUsd = 1500n) {}

  async startWithdrawal({ amount }: WithdrawInput): Promise<Withdrawal> {
    const fiat = (BigInt(amount) * this.ngnPerUsd) / STROOPS;
    return {
      id: `sim-${crypto.randomUUID()}`,
      status: "completed",
      simulated: true,
      fiatCurrency: "NGN",
      fiatAmount: fiat.toString(),
    };
  }
}

export class RealAnchor implements Anchor {
  async startWithdrawal(_: WithdrawInput): Promise<Withdrawal> {
    // ponytail: SEP-1/10/24 flow (INTEGRATION.md section 10) once the test anchor is wired up
    throw new Error("RealAnchor not implemented");
  }
}

export const anchorFromEnv = (): Anchor =>
  process.env.ANCHOR_MODE === "real" ? new RealAnchor() : new MockAnchor();
