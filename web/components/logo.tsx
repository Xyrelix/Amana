import { cn } from "@/lib/cn";

// ponytail: hand-drawn approximation of the Amana mark (shield, hands, keyhole). Swap in the
// official vector when available; the same shape lives in app/icon.svg.
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="Amana" className={cn("size-8", className)}>
      <path
        d="M32 3.5c2.6 0 4.7 1.3 6 3.7l21.6 40.1c2.6 4.8-.9 10.7-6.4 10.7H10.8c-5.5 0-9-5.9-6.4-10.7L26 7.2c1.3-2.4 3.4-3.7 6-3.7Z"
        fill="#0c5e4b"
      />
      <circle cx="32" cy="27" r="10.5" fill="#fdf9ef" />
      <circle cx="32" cy="24.5" r="3.6" fill="#e2a63d" />
      <path d="M30.2 27.5h3.6l1.4 9h-6.4l1.4-9Z" fill="#e2a63d" />
      <path d="M12.5 45.5c5.5-5.8 14-6.6 19.5-1.8-5 5.6-13.8 7.2-19.5 1.8Z" fill="#fdf9ef" />
      <path d="M51.5 45.5c-5.5-5.8-14-6.6-19.5-1.8 5 5.6 13.8 7.2 19.5 1.8Z" fill="#fdf9ef" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="font-display text-xl font-semibold tracking-tight text-forest-ink">Amana</span>
    </span>
  );
}
