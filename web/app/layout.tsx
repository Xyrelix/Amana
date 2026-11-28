import type { Metadata, Viewport } from "next";
import { Figtree, Outfit } from "next/font/google";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { MotionProvider } from "@/components/motion";
import { Badge } from "@/components/ui";
import "./globals.css";

const display = Outfit({ subsets: ["latin"], variable: "--font-outfit" });
const sans = Figtree({ subsets: ["latin"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: "Amana",
  description: "Money that arrives with its purpose attached.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#fdf9ef" };

const nav = [
  { href: "/sender", label: "Send" },
  { href: "/recipient", label: "Receive" },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable}`}>
      <body className="flex min-h-screen flex-col">
        <MotionProvider>
          <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5">
            <Link href="/" aria-label="Amana home">
              <Logo />
            </Link>
            <nav className="flex items-center gap-1 text-sm font-medium">
              {nav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  className="rounded-lg px-3 py-2 text-muted transition-colors duration-150 hover:bg-forest-tint hover:text-forest"
                >
                  {n.label}
                </Link>
              ))}
              <span className="ml-2">
                <Badge tone="gold">Testnet</Badge>
              </span>
            </nav>
          </header>
          <main className="mx-auto w-full max-w-5xl flex-1 px-5 pb-20">{children}</main>
          <footer className="border-t border-line">
            <p className="mx-auto max-w-5xl px-5 py-6 text-sm text-muted">
              Built on Stellar. This is a testnet demo: no real money moves.
            </p>
          </footer>
        </MotionProvider>
      </body>
    </html>
  );
}
