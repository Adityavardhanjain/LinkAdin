"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui";

const NAV = [
  { href: "/", label: "Overview", icon: "M3 12l9-8 9 8M5 10v10h14V10" },
  { href: "/research", label: "Research Feed", icon: "M4 6h16M4 12h16M4 18h10" },
  { href: "/editorial", label: "Editorial", icon: "M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z" },
  { href: "/engage", label: "Engage", icon: "M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" },
  { href: "/calendar", label: "Calendar", icon: "M4 7h16v13H4zM4 11h16M9 3v4M15 3v4" },
  { href: "/analytics", label: "Analytics", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
];
const SETUP = [
  { href: "/profile", label: "Writing Profile", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" },
  { href: "/sources", label: "Sources", icon: "M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16M5 19h.01" },
  { href: "/accounts", label: "Account Registry", icon: "M16 11a4 4 0 1 0-8 0M3 21v-1a6 6 0 0 1 6-6h6a6 6 0 0 1 6 6v1" },
  { href: "/settings", label: "Settings", icon: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" },
];

function Item({ href, label, icon, badge }: { href: string; label: string; icon: string; badge?: number }) {
  const path = usePathname();
  const active = href === "/" ? path === "/" : path.startsWith(href);
  return (
    <Link
      href={href}
      className={cn(
        "group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors",
        active ? "bg-surface font-medium text-ink shadow-[0_1px_2px_rgba(0,0,0,0.05)] ring-1 ring-line" : "text-ink-soft hover:bg-white/60 hover:text-ink",
      )}
    >
      <svg viewBox="0 0 24 24" className={cn("h-4 w-4 shrink-0", active ? "text-ink" : "text-ink-faint group-hover:text-ink-soft")} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={icon} />
      </svg>
      <span className="flex-1">{label}</span>
      {badge ? <span className="rounded-full bg-ink px-1.5 text-[10px] font-semibold leading-4 text-white">{badge}</span> : null}
    </Link>
  );
}

export function Sidebar({ email, pendingDrafts, attention }: { email: string; pendingDrafts: number; attention: number }) {
  return (
    <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-[#f1efea] px-3 py-5 lg:flex">
      <Link href="/" className="mb-7 px-2.5">
        <p className="font-serif text-[19px] leading-none tracking-tight text-ink">Editorial Desk</p>
        <p className="mt-1 text-[11px] text-ink-faint">Research · Write · Publish</p>
      </Link>
      <nav className="space-y-0.5">
        {NAV.map((n) => (
          <Item key={n.href} {...n} badge={n.href === "/editorial" ? pendingDrafts : n.href === "/calendar" ? attention : undefined} />
        ))}
      </nav>
      <p className="mb-1.5 mt-7 px-2.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-faint">Setup</p>
      <nav className="space-y-0.5">
        {SETUP.map((n) => (
          <Item key={n.href} {...n} />
        ))}
      </nav>
      <div className="mt-auto border-t border-line px-2.5 pt-4">
        <a
          href="/showcase"
          target="_blank"
          rel="noopener noreferrer"
          className="mb-3 flex items-center justify-between rounded-lg border border-line bg-surface/80 px-2.5 py-1.5 text-xs font-medium text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <span>Public Showcase</span>
          <span aria-hidden>↗</span>
        </a>
        <p className="truncate text-xs text-ink-soft" title={email}>
          {email}
        </p>
        <form action="/auth/signout" method="post">
          <button className="mt-1 text-xs text-ink-faint hover:text-ink">Sign out</button>
        </form>
      </div>
    </aside>
  );
}

export function MobileNav() {
  const path = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-line bg-[#f1efea] px-3 py-2 lg:hidden">
      {[...NAV, ...SETUP].map((n) => (
        <Link key={n.href} href={n.href} className={cn("whitespace-nowrap rounded-md px-2.5 py-1 text-xs", (n.href === "/" ? path === "/" : path.startsWith(n.href)) ? "bg-surface font-medium text-ink ring-1 ring-line" : "text-ink-soft")}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}
