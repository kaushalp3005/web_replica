"use client";

// Outward — boxes sent out against an invoice.
//
// This page lists the outwards, newest first, and opens a new one. "New
// outward" asks for the invoice number, the transport details and the weight of
// one empty carton; once saved it goes straight to the outward's own page
// ([id]), where the camera opens and each box is scanned and weighed.
//
// An invoice has one outward. Saving an invoice number that already has one is
// not an error to fix: the form offers to open that outward instead.
//
// Server: /api/v1/outward (lib/outward.ts). The tile shows for admins and the
// `outward` role (lib/modules.tsx); the server's `outward` permission is the
// real gate, and someone without it is told so here instead of shown errors.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMe, useRequireAuth, useRequireModuleAccess, useHasPermission } from "@/lib/user";
import { createOutward, listOutwards, OutwardApiError, type Outward } from "@/lib/outward";
import { checkOutwardForm, formatKg, type OutwardFormInput } from "@/lib/outward-rules";
import { OutwardChrome, formatWhen, PLAIN_BTN, PRIMARY_BTN } from "./_chrome";

const PAGE_SIZE = 50;

const BLANK_FORM: OutwardFormInput = {
  invoiceNumber: "", vehicleNumber: "", transporterName: "", driverName: "", driverPhone: "",
  lrNumber: "", emptyCartonWeight: "",
};

function message(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export default function OutwardListPage() {
  const router = useRouter();
  const authed = useRequireAuth(router.replace);
  const scopeOk = useRequireModuleAccess("outward", router.replace);
  // UX gates only; the server checks the permission on every route. Admins and
  // the `outward` role hold both (backend migrations 156, 157).
  const me = useMe();
  const canView = useHasPermission("outward");
  const canCreate = useHasPermission("outward", null, null, "create");
  // Known only once the signed-in user has loaded, so the notice cannot flash
  // at someone who does have access.
  const noAccess = me !== null && !canView;

  const [rows, setRows] = useState<Outward[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  // Only the latest request may fill the table (a slow earlier page must not
  // overwrite a newer search).
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const data = await listOutwards({ search, page, pageSize: PAGE_SIZE });
      if (seq !== loadSeq.current) return;
      setRows(data.outwards);
      setTotal(data.total);
      setError(null);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(message(e, "Couldn't load the outwards."));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [search, page]);

  useEffect(() => {
    if (!authed || !scopeOk || !canView) return;
    // Deferred past the effect body (load() sets state) — the idiom the job
    // card's Raw Material tab uses.
    queueMicrotask(() => { void load(); });
  }, [authed, scopeOk, canView, load]);

  // Search as typed, after a short pause.
  useEffect(() => {
    const t = window.setTimeout(() => { setPage(1); setSearch(searchText.trim()); }, 300);
    return () => window.clearTimeout(t);
  }, [searchText]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <OutwardChrome>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">Outward</h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            Boxes sent out against an invoice. Open an outward, then scan each box and type its gross weight.
          </p>
        </div>
        {canCreate ? (
          <button type="button" className={PRIMARY_BTN} onClick={() => setShowNew(true)}>
            + New outward
          </button>
        ) : null}
      </div>

      {noAccess ? (
        <section className="bg-white border border-[var(--aws-border)] rounded-md p-6 text-[13px] text-[var(--text-secondary)]">
          You don&rsquo;t have access to the Outward module. Ask an administrator to give you the outward role, or
          switch to a different account.
        </section>
      ) : (
        <OutwardTable
          rows={rows} total={total} page={page} pages={pages} loading={loading} error={error}
          search={search} searchText={searchText} canCreate={canCreate}
          onSearchText={setSearchText} onPage={setPage} onRetry={() => void load()}
          onOpen={(id) => router.push(`/modules/outward/${id}`)}
        />
      )}

      {showNew ? (
        <NewOutwardDialog
          onClose={() => setShowNew(false)}
          onOpen={(id) => router.push(`/modules/outward/${id}`)}
        />
      ) : null}
    </OutwardChrome>
  );
}

// ── The list ────────────────────────────────────────────────────────────────

function OutwardTable({ rows, total, page, pages, loading, error, search, searchText, canCreate,
  onSearchText, onPage, onRetry, onOpen }: {
  rows: Outward[];
  total: number;
  page: number;
  pages: number;
  loading: boolean;
  error: string | null;
  search: string;
  searchText: string;
  canCreate: boolean;
  onSearchText: (text: string) => void;
  onPage: (page: number) => void;
  onRetry: () => void;
  onOpen: (outwardId: number) => void;
}) {
  return (
    <>
      <div className="mb-3 max-w-[360px]">
        <input
          className="form-input"
          placeholder="Search invoice, vehicle or transporter"
          value={searchText}
          onChange={(e) => onSearchText(e.target.value)}
          aria-label="Search outwards"
        />
      </div>

      {error ? (
        <div role="alert" className="mb-3 border border-[var(--aws-error)] bg-[#fdf3f1] text-[var(--aws-error)] text-[13px] rounded-[2px] px-3 py-2 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" className="underline font-semibold" onClick={onRetry}>Try again</button>
        </div>
      ) : null}

      <section className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="bg-[var(--surface-subtle)] text-[var(--text-secondary)] text-[12px]">
            <tr>
              <th className="text-left font-semibold px-3 py-2">Invoice</th>
              <th className="text-left font-semibold px-3 py-2">Vehicle</th>
              <th className="text-left font-semibold px-3 py-2">Transporter</th>
              <th className="text-right font-semibold px-3 py-2">Empty carton (kg)</th>
              <th className="text-right font-semibold px-3 py-2">Boxes</th>
              <th className="text-right font-semibold px-3 py-2">Gross (kg)</th>
              <th className="text-right font-semibold px-3 py-2">Net (kg)</th>
              <th className="text-left font-semibold px-3 py-2">Opened</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr
                key={o.outward_id}
                tabIndex={0}
                onClick={() => onOpen(o.outward_id)}
                onKeyDown={(e) => { if (e.key === "Enter") onOpen(o.outward_id); }}
                className="border-t border-[var(--surface-divider)] cursor-pointer hover:bg-[var(--surface-subtle)] focus:bg-[var(--surface-subtle)] outline-none"
              >
                <td className="px-3 py-2 font-semibold text-[var(--aws-link)]">{o.invoice_number}</td>
                <td className="px-3 py-2">{o.vehicle_number}</td>
                <td className="px-3 py-2">{o.transporter_name ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatKg(o.empty_carton_weight)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{o.totals.boxes}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatKg(o.totals.gross_weight)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatKg(o.totals.net_weight)}</td>
                <td className="px-3 py-2 whitespace-nowrap text-[var(--text-secondary)]">
                  {formatWhen(o.created_at)}
                  <span className="text-[var(--text-muted)]"> · {o.created_by}</span>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-[var(--text-muted)]">
                  {loading ? "Loading…"
                    : error ? "Nothing to show."
                    : search ? `No outward matches "${search}".`
                    : canCreate ? "No outwards yet. Use New outward to open the first one."
                    : "No outwards yet."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>

      {total > PAGE_SIZE ? (
        <div className="mt-3 flex items-center justify-end gap-3 text-[12px] text-[var(--text-secondary)]">
          <span>Page {page} of {pages} · {total} outwards</span>
          <button type="button" className={PLAIN_BTN} disabled={page <= 1 || loading} onClick={() => onPage(page - 1)}>Previous</button>
          <button type="button" className={PLAIN_BTN} disabled={page >= pages || loading} onClick={() => onPage(page + 1)}>Next</button>
        </div>
      ) : null}
    </>
  );
}

// ── New outward ─────────────────────────────────────────────────────────────

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[12px] font-semibold text-[var(--text-secondary)] mb-1">
        {label}{required ? <span className="text-[var(--aws-error)]"> *</span> : null}
      </span>
      {children}
    </label>
  );
}

function NewOutwardDialog({ onClose, onOpen }: { onClose: () => void; onOpen: (outwardId: number) => void }) {
  const [form, setForm] = useState<OutwardFormInput>(BLANK_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the invoice already has an outward: the id to open instead.
  const [existingId, setExistingId] = useState<number | null>(null);

  const set = (key: keyof OutwardFormInput) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setError(null);
    setExistingId(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, saving]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const checked = checkOutwardForm(form);
    if (!checked.ok) { setError(checked.message); return; }
    setSaving(true);
    setError(null);
    setExistingId(null);
    try {
      const saved = await createOutward(checked.body);
      onOpen(saved.outward_id); // straight to scanning
    } catch (err) {
      if (err instanceof OutwardApiError && err.code === "invoice_exists") {
        const id = Number(err.details.outward_id);
        setExistingId(Number.isFinite(id) && id > 0 ? id : null);
      }
      setError(message(err, "Couldn't save the outward."));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-start sm:items-center justify-center p-3 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="new-outward-title">
      <form onSubmit={submit} noValidate className="bg-white rounded-md shadow-xl w-full max-w-[560px] p-4 sm:p-5">
        <h2 id="new-outward-title" className="text-[16px] font-semibold text-[var(--text-primary)]">New outward</h2>
        <p className="text-[12px] text-[var(--text-secondary)] mt-1 mb-4">
          Save these details and the camera opens to scan the boxes.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Invoice number" required>
            <input className="form-input" autoFocus value={form.invoiceNumber} onChange={set("invoiceNumber")} maxLength={100} />
          </Field>
          <Field label="Empty carton weight (kg)" required>
            <input className="form-input no-spinner" inputMode="decimal" placeholder="e.g. 0.450"
              value={form.emptyCartonWeight} onChange={set("emptyCartonWeight")} />
          </Field>
        </div>

        <h3 className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-secondary)] mt-5 mb-2">Transport details</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Vehicle number" required>
            <input className="form-input" value={form.vehicleNumber} onChange={set("vehicleNumber")} maxLength={50} />
          </Field>
          <Field label="Transporter">
            <input className="form-input" value={form.transporterName} onChange={set("transporterName")} maxLength={200} />
          </Field>
          <Field label="Driver name">
            <input className="form-input" value={form.driverName} onChange={set("driverName")} maxLength={200} />
          </Field>
          <Field label="Driver phone">
            <input className="form-input" inputMode="tel" value={form.driverPhone} onChange={set("driverPhone")} maxLength={30} />
          </Field>
          <Field label="LR number">
            <input className="form-input" value={form.lrNumber} onChange={set("lrNumber")} maxLength={100} />
          </Field>
        </div>

        <p className="text-[12px] text-[var(--text-muted)] mt-3">
          Each box is saved with net weight = gross weight − empty carton weight.
        </p>

        {error ? (
          <div role="alert" className="mt-3 border border-[var(--aws-error)] bg-[#fdf3f1] text-[var(--aws-error)] text-[13px] rounded-[2px] px-3 py-2">
            {error}
            {existingId !== null ? (
              <button type="button" className="ml-2 underline font-semibold" onClick={() => onOpen(existingId)}>
                Open that outward
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={PLAIN_BTN} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={PRIMARY_BTN} disabled={saving}>
            {saving ? "Saving…" : "Save and scan boxes"}
          </button>
        </div>
      </form>
    </div>
  );
}
