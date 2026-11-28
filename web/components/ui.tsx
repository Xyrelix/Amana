import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";

type Variant = "primary" | "gold" | "outline" | "ghost";
type Size = "md" | "lg";

const base =
  "inline-flex items-center justify-center gap-2 rounded-xl font-medium whitespace-nowrap " +
  "transition-[transform,background-color,box-shadow,border-color] duration-150 active:scale-[0.97] " +
  "disabled:pointer-events-none disabled:opacity-50 " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest";

const variants: Record<Variant, string> = {
  primary: "bg-forest text-cream shadow-sm hover:bg-forest-hover",
  gold: "bg-gold text-forest-ink shadow-sm hover:brightness-105",
  outline: "border border-forest/25 bg-white/60 text-forest hover:border-forest/50 hover:bg-white",
  ghost: "text-forest hover:bg-forest-tint",
};

const sizes: Record<Size, string> = { md: "h-11 px-5 text-sm", lg: "h-12 px-6 text-base" };

export const buttonStyles = (variant: Variant = "primary", size: Size = "md", className?: string) =>
  cn(base, variants[variant], sizes[size], className);

export function Button({
  variant,
  size,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button className={buttonStyles(variant, size, className)} {...props} />;
}

export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={buttonStyles(variant, size, className)} {...props} />;
}

export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line bg-white/70 p-5",
        "shadow-[0_1px_0_rgba(11,45,35,0.04),0_10px_28px_-14px_rgba(11,45,35,0.18)]",
        className,
      )}
      {...props}
    />
  );
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      className={cn(
        "h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm text-forest-ink",
        "placeholder:text-muted/70 transition-[border-color,box-shadow] duration-150",
        "focus-visible:border-forest focus-visible:outline-2 focus-visible:outline-forest/25",
        className,
      )}
      {...props}
    />
  );
}

type Tone = "neutral" | "green" | "gold" | "danger";

const tones: Record<Tone, string> = {
  neutral: "bg-cream-deep text-muted",
  green: "bg-forest-tint text-forest",
  gold: "bg-gold-tint text-gold-deep",
  danger: "bg-danger-tint text-danger",
};

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone])}>
      {children}
    </span>
  );
}

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? (
    <p role="alert" className="text-sm text-danger">
      {children}
    </p>
  ) : null;
}
