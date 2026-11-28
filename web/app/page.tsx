import { ArrowRight, Banknote, LockKeyhole, SlidersHorizontal, Wallet } from "lucide-react";
import { Reveal } from "@/components/motion";
import { ButtonLink, Card } from "@/components/ui";

const steps = [
  {
    icon: SlidersHorizontal,
    title: "Set the rules",
    body: "Choose who can be paid and how much per period: the school, the landlord, a weekly allowance.",
  },
  {
    icon: Wallet,
    title: "Fund the vault",
    body: "Send from any supported asset. A Stellar path payment converts it in one step.",
  },
  {
    icon: LockKeyhole,
    title: "The contract enforces it",
    body: "Every payment is checked on-chain against your rules. Nothing outside them goes through.",
  },
  {
    icon: Banknote,
    title: "Cash out locally",
    body: "Your family member withdraws the allowance to local currency through a Stellar anchor.",
  },
];

// Illustrative only: shows how a vault's rules read to the recipient.
const rules = [
  { label: "School fees", detail: "School only, per term", used: 300, cap: 500 },
  { label: "Rent", detail: "Landlord only, per month", used: 0, cap: 400 },
  { label: "Weekly allowance", detail: "Own account, per week", used: 45, cap: 100 },
];

export default function Home() {
  return (
    <>
      <section className="grid items-center gap-12 py-12 md:grid-cols-[1.1fr_1fr] md:py-20">
        <Reveal>
          <p className="mb-4 text-sm font-medium tracking-wide text-gold-deep uppercase">
            Remittance with rules
          </p>
          <h1 className="text-4xl leading-[1.08] font-semibold tracking-tight sm:text-5xl lg:text-6xl">
            Money that arrives with its{" "}
            <span className="relative whitespace-nowrap text-forest">
              purpose
              <span aria-hidden className="absolute inset-x-0 -bottom-1 h-[0.18em] rounded-full bg-gold" />
            </span>{" "}
            attached.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-muted">
            Fund a family member&apos;s vault. School fees can only go to the school, rent to the
            landlord, and the allowance is capped. Anything else needs your one-tap approval.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/sender" size="lg">
              I&apos;m sending money <ArrowRight className="size-4" strokeWidth={2} />
            </ButtonLink>
            <ButtonLink href="/recipient" variant="outline" size="lg">
              I&apos;m receiving money
            </ButtonLink>
          </div>
        </Reveal>

        <Reveal delay={0.12}>
          <Card className="space-y-5 p-6">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-semibold">Your vault</h2>
              <span className="text-xs text-muted">Example</span>
            </div>
            {rules.map((r) => (
              <div key={r.label}>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="font-medium">{r.label}</span>
                  <span className="text-muted tabular-nums">
                    {r.cap - r.used} of {r.cap} left
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-cream-deep">
                  <div className="h-full rounded-full bg-forest" style={{ width: `${((r.cap - r.used) / r.cap) * 100}%` }} />
                </div>
                <p className="mt-1.5 text-xs text-muted">{r.detail}</p>
              </div>
            ))}
          </Card>
        </Reveal>
      </section>

      <section className="py-12">
        <Reveal>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
        </Reveal>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <Reveal key={s.title} delay={i * 0.07}>
              <Card className="h-full">
                <span className="grid size-10 place-items-center rounded-xl bg-forest-tint text-forest">
                  <s.icon className="size-5" strokeWidth={1.75} />
                </span>
                <h3 className="mt-4 font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-muted">{s.body}</p>
              </Card>
            </Reveal>
          ))}
        </div>
      </section>
    </>
  );
}
