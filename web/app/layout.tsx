import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { MotionProvider } from "@/components/motion";
import { Badge } from "@/components/ui";
import "./globals.css";

// Self-hosted from npm, so a build never depends on reaching Google Fonts.
const display = localFont({
  src: "../node_modules/@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2",
  variable: "--font-outfit",
  weight: "100 900",
});
const sans = localFont({
  src: "../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  variable: "--font-figtree",
  weight: "300 900",
});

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
          <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5 sm:px-5">
            <Link href="/" aria-label="Amana home">
              <Logo />
            </Link>
            <nav className="flex items-center text-sm font-medium sm:gap-1">
              {nav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  className="rounded-lg px-2.5 py-2 text-muted sm:px-3 transition-colors duration-150 hover:bg-forest-tint hover:text-forest"
                >
                  {n.label}
                </Link>
              ))}
              <span className="ml-1 sm:ml-2">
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
