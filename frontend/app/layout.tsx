import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Amana",
  description: "Money that arrives with its purpose attached.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-stone-50 text-stone-900">
        <header className="mx-auto flex max-w-2xl items-center justify-between px-5 py-4">
          <a href="/" className="text-lg font-semibold tracking-tight">Amana</a>
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
            Testnet
          </span>
        </header>
        <main className="mx-auto max-w-2xl px-5 pb-16">{children}</main>
      </body>
    </html>
  );
}
