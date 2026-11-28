const roles = [
  {
    href: "/sender",
    title: "I'm sending money",
    body: "Set the rules, fund the vault, and approve one-off requests.",
  },
  {
    href: "/recipient",
    title: "I'm receiving money",
    body: "Pay school and rent, ask for approval, and cash out your allowance.",
  },
];

export default function Home() {
  return (
    <>
      <section className="py-10">
        <h1 className="text-4xl font-semibold tracking-tight">
          Money that arrives with its purpose attached.
        </h1>
        <p className="mt-4 text-lg text-stone-600">
          Fund a family member&apos;s vault. School fees can only go to the school, rent to the
          landlord, and the allowance is capped. Anything else needs your one-tap approval.
        </p>
      </section>
      <div className="grid gap-4 sm:grid-cols-2">
        {roles.map((r) => (
          <a
            key={r.href}
            href={r.href}
            className="rounded-2xl border border-stone-200 bg-white p-5 transition hover:border-stone-400"
          >
            <h2 className="font-semibold">{r.title}</h2>
            <p className="mt-1 text-sm text-stone-600">{r.body}</p>
          </a>
        ))}
      </div>
    </>
  );
}
