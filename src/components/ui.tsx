import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export function Card({ className, children, ...rest }: ComponentProps<"div">) {
  return (
    <div className={cn("rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(28,27,25,0.04)]", className)} {...rest}>
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-ink-faint">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("px-5 py-4", className)}>{children}</div>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-ink-soft">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

type Tone = "neutral" | "accent" | "good" | "warn" | "bad";
const toneClasses: Record<Tone, string> = {
  neutral: "bg-stone-100 text-ink-soft border-line",
  accent: "bg-accent-soft text-accent border-[#d3deee]",
  good: "bg-good-soft text-good border-[#cfe5d8]",
  warn: "bg-warn-soft text-warn border-[#f0e0b8]",
  bad: "bg-bad-soft text-bad border-[#f2cfcc]",
};

export function Badge({ tone = "neutral", children, className, title }: { tone?: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium", toneClasses[tone], className)}>
      {children}
    </span>
  );
}

const buttonBase =
  "inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap";
const buttonVariants = {
  primary: "bg-ink text-white hover:bg-black",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-stone-50",
  ghost: "text-ink-soft hover:bg-stone-100 hover:text-ink",
  danger: "border border-[#f2cfcc] bg-surface text-bad hover:bg-bad-soft",
  accent: "bg-accent text-white hover:bg-[#223d66]",
};
const buttonSizes = { sm: "h-8 px-3 text-[13px]", md: "h-9 px-3.5", lg: "h-10 px-4" };

export type ButtonVariant = keyof typeof buttonVariants;

export function buttonClass(variant: ButtonVariant = "secondary", size: keyof typeof buttonSizes = "md", className?: string) {
  return cn(buttonBase, buttonVariants[variant], buttonSizes[size], className);
}

export function Button({ variant = "secondary", size = "md", className, ...rest }: ComponentProps<"button"> & { variant?: ButtonVariant; size?: keyof typeof buttonSizes }) {
  return <button className={buttonClass(variant, size, className)} {...rest} />;
}

export function LinkButton({ href, variant = "secondary", size = "md", className, children }: { href: string; variant?: ButtonVariant; size?: keyof typeof buttonSizes; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}

const fieldBase =
  "w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15";

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cn(fieldBase, "h-9", className)} {...rest} />;
}

export function Textarea({ className, ...rest }: ComponentProps<"textarea">) {
  return <textarea className={cn(fieldBase, "py-2 leading-relaxed", className)} {...rest} />;
}

export function Select({ className, children, ...rest }: ComponentProps<"select">) {
  return (
    <select className={cn(fieldBase, "h-9 pr-8", className)} {...rest}>
      {children}
    </select>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 block text-xs font-medium text-ink-soft">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-ink-faint">{hint}</span>}
    </label>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface/60 px-6 py-12 text-center">
      <p className="font-serif text-lg text-ink">{title}</p>
      {description && <p className="mt-1.5 max-w-md text-sm text-ink-soft">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Notice({ tone = "neutral", title, children }: { tone?: Tone; title?: string; children?: ReactNode }) {
  return (
    <div className={cn("rounded-lg border px-4 py-3 text-sm", toneClasses[tone])}>
      {title && <p className="font-medium">{title}</p>}
      {children && <div className={cn(title && "mt-0.5", "opacity-90")}>{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-xs font-medium text-ink-faint">{label}</p>
      <p className={cn("mt-1.5 font-serif text-[28px] leading-none tracking-tight", tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink")}>{value}</p>
      {hint && <p className="mt-1.5 text-xs text-ink-soft">{hint}</p>}
    </Card>
  );
}

export function scoreTone(score: number | null | undefined, threshold = 80): Tone {
  if (score === null || score === undefined) return "neutral";
  if (score >= threshold) return "good";
  if (score >= threshold - 15) return "warn";
  return "bad";
}

export function ScoreBadge({ score, threshold = 80, label }: { score: number | null | undefined; threshold?: number; label?: string }) {
  return (
    <Badge tone={scoreTone(score, threshold)} title={label}>
      {score === null || score === undefined ? "—" : Math.round(score)}
      {label ? <span className="font-normal opacity-75">{label}</span> : null}
    </Badge>
  );
}

export function ScoreBar({ label, value, hint, threshold }: { label: string; value: number | null | undefined; hint?: string; threshold?: number }) {
  const v = value === null || value === undefined ? null : Math.max(0, Math.min(100, value));
  const color = v === null ? "bg-stone-200" : threshold !== undefined && v < threshold ? "bg-bad" : v >= 75 ? "bg-good" : v >= 55 ? "bg-[#c08a1e]" : "bg-bad";
  return (
    <div title={hint}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-soft">{label}</span>
        <span className="font-mono tabular-nums text-ink">{v === null ? "—" : Math.round(v)}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-stone-100">
        <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${v ?? 0}%` }} />
      </div>
    </div>
  );
}

export function Tabs({ tabs, active }: { tabs: { key: string; label: string; href: string; count?: number }[]; active: string }) {
  return (
    <nav className="mb-6 flex flex-wrap gap-1 border-b border-line">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={cn(
            "-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm transition-colors",
            t.key === active ? "border-ink font-medium text-ink" : "border-transparent text-ink-soft hover:text-ink",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="rounded bg-stone-100 px-1.5 text-[11px] tabular-nums text-ink-soft">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function ExternalLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn("text-accent underline decoration-accent/30 underline-offset-2 hover:decoration-accent", className)}>
      {children}
    </a>
  );
}
