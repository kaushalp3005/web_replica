"use client";

// Shared header/footer chrome for the Outward module. Mirrors stores/_chrome.tsx
// so the navy bar, breadcrumb, avatar button and footer read identically to
// every other module — only the breadcrumb ("Modules / Outward / …") differs.

import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { BackLink } from "@/components/BackLink";
import { useUserInitial } from "@/lib/user";

export function OutwardChrome({ title, children }: {
  /** Breadcrumb tail (the invoice). Omit on the Outward list itself. */
  title?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const initial = useUserInitial();

  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)]">
      <header className="bg-[var(--aws-navy)] h-[45px] flex items-center px-6 gap-4">
        <BrandMark />
        <span className="text-[#d5dbdb] text-[13px] hidden sm:inline">Console</span>
        <nav className="text-[12px] text-[#d5dbdb] hidden md:flex items-center gap-2 ml-2">
          <button onClick={() => router.push("/modules")} className="hover:underline">Modules</button>
          <span>/</span>
          {title ? (
            <>
              <button onClick={() => router.push("/modules/outward")} className="hover:underline">Outward</button>
              <span>/</span>
              <span className="text-white">{title}</span>
            </>
          ) : (
            <span className="text-white">Outward</span>
          )}
        </nav>
        <div className="flex-1" />
        <button
          onClick={() => router.push("/modules/profile")}
          aria-label="Open profile"
          title="Profile"
          className="w-8 h-8 rounded-full bg-[var(--aws-orange)] text-white text-[13px] font-bold flex items-center justify-center hover:bg-[var(--aws-orange-hover)]"
        >
          {initial}
        </button>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6">
        <div className="mb-3">
          {title
            ? <BackLink parentHref="/modules/outward" label="outward" />
            : <BackLink parentHref="/modules" label="modules" />}
        </div>
        {children}
      </main>

      <footer className="border-t border-[var(--aws-border)] bg-white py-3 px-6 text-[11px] text-[var(--text-secondary)] flex flex-wrap justify-center gap-x-4 gap-y-1">
        <a href="#" className="hover:underline">Privacy</a>
        <span>© {new Date().getFullYear()}</span>
      </footer>
    </div>
  );
}

/** A saved time as the operator reads it: 21 Dec 2026, 3:05 pm. */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  });
}

export const PRIMARY_BTN =
  "h-9 px-4 rounded-[2px] text-[13px] font-semibold border border-[var(--aws-orange-active)] bg-[var(--aws-orange)] hover:bg-[var(--aws-orange-hover)] text-white disabled:opacity-60 disabled:cursor-not-allowed";
export const PLAIN_BTN =
  "h-9 px-4 rounded-[2px] text-[13px] font-semibold border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-navy)] text-[var(--text-primary)] disabled:opacity-60 disabled:cursor-not-allowed";
