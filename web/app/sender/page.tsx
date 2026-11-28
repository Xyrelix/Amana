"use client";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ConnectCard, CreateVaultCard, useWallet } from "@/components/sender-panels";
import { Card, ErrorText } from "@/components/ui";
import { listVaults, shortAddr, type Vault } from "@/lib/api";

export default function Sender() {
  const router = useRouter();
  const { address, connectWallet } = useWallet();
  const [vaults, setVaults] = useState<Vault[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async (a: string) => {
    try {
      setVaults(await listVaults(a));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    if (address) load(address);
  }, [address, load]);

  return (
    <section className="mx-auto max-w-2xl space-y-6 py-8">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Sender console</h1>
        <p className="mt-1.5 text-muted">Set the rules, add money, and approve one-off payments.</p>
      </div>

      {address === undefined && <p className="text-sm text-muted">Checking your wallet…</p>}
      {address === null && <ConnectCard onConnect={connectWallet} />}

      {address && (
        <>
          <p className="text-sm text-muted">Signed in as {shortAddr(address)}</p>
          <ErrorText>{error}</ErrorText>
          <div className="space-y-3">
            <h2 className="font-semibold">Your vaults</h2>
            {vaults?.length === 0 && <p className="text-sm text-muted">No vaults yet. Create your first one below.</p>}
            {vaults?.map((v) => (
              <Link key={v.id} href={`/sender/vault/${v.id}`} className="group block">
                <Card className="flex items-center justify-between gap-4 transition-colors duration-150 group-hover:border-forest/40">
                  <div className="min-w-0">
                    <p className="font-semibold">Vault {shortAddr(v.id)}</p>
                    <p className="text-sm text-muted">Created {new Date(v.created_at).toLocaleDateString()}</p>
                  </div>
                  <ChevronRight className="size-5 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5" />
                </Card>
              </Link>
            ))}
          </div>
          <CreateVaultCard address={address} onCreated={(id) => router.push(`/sender/vault/${id}`)} />
        </>
      )}
    </section>
  );
}
