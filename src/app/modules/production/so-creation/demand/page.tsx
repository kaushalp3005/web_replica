"use client";

// Demand: for the SO lines still pending, what RM their FGs need and whether
// Stock Take has it. A tracking page only; nothing is raised from it.
//
// Per FG: pending kg (ordered − invoiced, as on Pending Orders) − FG in stock −
// its canonical SFG in stock = to make, × the active BOM's RM lines = RM needed.
// Per RM: needed − in stock − on order (open POs) = to order. Every name match
// (Stock Take item, PO line, BOM) shows its cosine score so a wrong one can be
// seen. Rows start collapsed: SO details only appear when a row is opened.
// Design: backend docs/superpowers/specs/2026-12-08-demand-material-availability-design.md.

import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useRequireAuth, useRequireModuleAccess } from "@/lib/user";
import { friendlyApiError } from "@/lib/apiErrors";
import {
  downloadDemand,
  fetchDemand,
  type DemandFg,
  type DemandMaterial,
  type DemandResponse,
  type DemandSoLine,
  type SoType,
  type StockMatch,
} from "@/lib/demand";
import { SoChrome } from "../_chrome";
import {
  NOT_COSTED, SFG_LABEL, STATUS_LABEL, fgMatches, fmtKg, fmtScore, materialMatches, materialTotals,
} from "./_view";

type Tab = "materials" | "fgs" | "not_costed";

const SO_TYPE_LABEL: Record<SoType, string> = { all: "All SOs", customer: "Customer SOs", internal: "Internal SOs" };

const TH = "bg-[#f2f3f3] border border-[var(--aws-border)] px-2 py-1.5 font-semibold text-[var(--text-primary)] whitespace-nowrap";
const TD = "border border-[var(--aws-border)] px-2 py-1";
const NUM = `${TD} text-right tabular-nums whitespace-nowrap`;

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

export default function DemandPage() {
  const router = useRouter();
  const authed = useRequireAuth(router.replace);
  useRequireModuleAccess("production/so-creation", router.replace);

  const [company, setCompany] = useState("");
  const [soType, setSoType] = useState<SoType>("all");
  const [reloadKey, setReloadKey] = useState(0);
  const fetchKey = `${reloadKey}|${company}|${soType}`;
  const [result, setResult] = useState<{ key: string; data: DemandResponse | null; error: string | null }>(
    { key: "", data: null, error: null });
  const data = result.data;
  const loading = result.key !== fetchKey;
  const error = result.key === fetchKey ? result.error : null;

  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const onDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadDemand(company, soType);
    } catch (e) {
      setDownloadError(friendlyApiError(e));
    } finally {
      setDownloading(false);
    }
  };

  const [tab, setTab] = useState<Tab>("materials");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k); else n.add(k);
    return n;
  });

  useEffect(() => {
    if (!authed) return;
    const c = new AbortController();
    fetchDemand(company, soType, c.signal)
      .then((d) => setResult({ key: fetchKey, data: d, error: null }))
      .catch((e) => {
        if (!c.signal.aborted) setResult((r) => ({ key: fetchKey, data: r.data, error: friendlyApiError(e) }));
      });
    return () => c.abort();
  }, [authed, company, soType, fetchKey]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim().toLowerCase()), 200);
    return () => clearTimeout(t);
  }, [search]);

  const fgById = useMemo(() => new Map((data?.fgs ?? []).map((f) => [f.id, f])), [data]);
  const materials = useMemo(
    () => (data?.materials ?? []).filter((m) => materialMatches(m, fgById, query)), [data, fgById, query]);
  const fgs = useMemo(() => (data?.fgs ?? []).filter((f) => fgMatches(f, query)), [data, query]);
  const notCosted = useMemo(() => fgs.filter((f) => NOT_COSTED.has(f.status)), [fgs]);
  const s = data?.summary;

  return (
    <SoChrome title="Demand" showBackToSoCreation>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">Demand</h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            RM needed for the pending SOs, against Stock Take{data ? ` · as of ${fmtDate(data.as_of)}` : ""}.
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <CompanyButtons value={company} onChange={setCompany} />
          <select value={soType} onChange={(e) => setSoType(e.target.value as SoType)} aria-label="SO type"
            className="h-8 px-2 text-[12px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] text-[var(--text-primary)]">
            {(Object.keys(SO_TYPE_LABEL) as SoType[]).map((k) => <option key={k} value={k}>{SO_TYPE_LABEL[k]}</option>)}
          </select>
          <button type="button" onClick={() => setReloadKey((k) => k + 1)} disabled={loading}
            className="h-8 px-3 text-[12px] rounded-[2px] border border-[var(--aws-border-strong)] bg-white text-[var(--text-primary)] hover:border-[var(--aws-navy)] disabled:opacity-50">
            {loading ? "Loading…" : "Refresh"}
          </button>
          <button type="button" onClick={onDownload} disabled={downloading || !data}
            title="Excel for the company and SO type picked here: RM to order with a total, RM by FG, and the FG articles not costed"
            className="h-8 px-3 text-[12px] rounded-[2px] font-semibold border bg-[var(--aws-orange)] border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white disabled:opacity-50">
            {downloading ? "Preparing…" : "Download Excel"}
          </button>
        </div>
      </div>

      {error || downloadError ? (
        <div role="alert" className="mb-4 px-3 py-2 text-[12px] rounded-sm border border-[#f5c2c7] bg-[#f8d7da] text-[#842029]">
          {error ?? `Download failed: ${downloadError}`}
        </div>
      ) : null}
      {data?.notes.length ? (
        <div className="mb-4 px-3 py-2 text-[12px] rounded-sm border border-[#ffe69c] bg-[#fff8e6] text-[#664d03]">
          {data.notes.map((n) => <p key={n}>{n}</p>)}
        </div>
      ) : null}

      {!data && loading ? (
        <div className="py-16 text-center text-[13px] text-[var(--text-secondary)]">Working out the demand…</div>
      ) : data && s ? (
        <div className={loading ? "opacity-60" : ""}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-2">
            <Stat label="Pending FG" value={fmtKg(s.pending_kg)}
              sub={`${s.fg_articles.toLocaleString("en-IN")} articles · ${s.so_lines.toLocaleString("en-IN")} SO lines`} />
            <Stat label="Covered by stock" value={fmtKg(s.fg_stock_used_kg + s.sfg_stock_used_kg)}
              sub={`FG ${fmtKg(s.fg_stock_used_kg)} · SFG ${fmtKg(s.sfg_stock_used_kg)}`} />
            <Stat label="To make" value={fmtKg(s.to_make_kg)}
              sub={s.not_costed
                ? `${s.not_costed} article${s.not_costed === 1 ? "" : "s"} (${fmtKg(s.not_costed_kg)}) not costed`
                : "all costed"} />
            <Stat label="RM to order" value={s.to_order_kg > 0 ? fmtKg(s.to_order_kg) : "Nothing"}
              sub={`${s.materials_to_order.toLocaleString("en-IN")} of ${s.materials.toLocaleString("en-IN")} materials short after stock and open POs`} />
          </div>
          <p className="mb-4 text-[11px] text-[var(--text-secondary)]">
            In stock = Stock Take Fresh Stock, every warehouse and floor. On order = open POs (pending or partly
            received) less the boxes already received. Names are matched by cosine similarity
            (score {data.threshold.toFixed(2)} or more; numbers must agree). Material already issued to job
            cards is not counted. Packing material is left out.
          </p>

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div role="tablist" className="inline-flex rounded-[2px] border border-[var(--aws-border-strong)] overflow-hidden">
              {([["materials", `By material (${materials.length})`], ["fgs", `By FG article (${fgs.length})`],
                ["not_costed", `Not costed (${notCosted.length})`]] as [Tab, string][]).map(([k, label], i) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                  className={["h-8 px-3 text-[12px] font-medium", i > 0 ? "border-l border-[var(--aws-border)]" : "",
                    tab === k ? "bg-[var(--aws-navy)] text-white" : "bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"].join(" ")}>
                  {label}
                </button>
              ))}
            </div>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Search material, FG, SO no., customer"
              className="h-8 w-[280px] px-2 text-[12px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[var(--aws-navy)]" />
            {open.size ? (
              <button type="button" onClick={() => setOpen(new Set())}
                className="h-8 px-2 text-[12px] text-[var(--aws-link)] hover:underline">Collapse all</button>
            ) : null}
          </div>

          {tab === "materials" ? (
            <MaterialsTable rows={materials} fgById={fgById} open={open} toggle={toggle} searching={!!query} />
          ) : (
            <FgTable rows={tab === "fgs" ? fgs : notCosted} open={open} toggle={toggle} prefix={tab}
              empty={tab === "fgs" ? "No FG articles match." : "Every pending FG article could be costed."} />
          )}
        </div>
      ) : null}
    </SoChrome>
  );
}

function Chevron({ open }: { open: boolean }) {
  return <span aria-hidden className="inline-block w-3 text-[10px] text-[var(--text-secondary)]">{open ? "▼" : "▶"}</span>;
}

function MaterialsTable({ rows, fgById, open, toggle, searching }: {
  rows: DemandMaterial[]; fgById: Map<number, DemandFg>; open: Set<string>; toggle: (k: string) => void;
  searching: boolean;
}) {
  const t = materialTotals(rows);
  return (
    <div className="overflow-x-auto bg-white border border-[var(--aws-border)] rounded-md">
      <table className="w-full text-[12px] border-collapse">
        <thead>
          <tr>
            <th className={`${TH} text-left`}>RM</th>
            <th className={`${TH} text-right`}>Needed</th>
            <th className={`${TH} text-right`}>In stock</th>
            <th className={`${TH} text-right`}>On order</th>
            <th className={`${TH} text-right`}>To order</th>
            <th className={`${TH} text-left`}>Matched in Stock Take</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={6} className="px-3 py-6 text-center text-[var(--text-secondary)]">No RM needed matches.</td></tr>
          ) : rows.map((m) => {
            const k = `m:${m.key}`;
            const isOpen = open.has(k);
            return (
              <Fragment key={k}>
                <tr className="hover:bg-[#f4f8fd] cursor-pointer" onClick={() => toggle(k)} aria-expanded={isOpen}>
                  <td className={`${TD} font-medium text-[var(--text-primary)]`}><Chevron open={isOpen} /> {m.name}</td>
                  <td className={NUM}>{fmtKg(m.needed_kg)}</td>
                  <td className={NUM}>{fmtKg(m.in_stock_kg)}</td>
                  <td className={NUM}>{fmtKg(m.on_order_kg)}</td>
                  <td className={`${NUM} font-semibold ${m.to_order_kg > 0 ? "text-[var(--aws-error)]" : "text-[var(--text-success)]"}`}>
                    {m.to_order_kg > 0 ? fmtKg(m.to_order_kg) : "Enough"}
                  </td>
                  <td className={`${TD} text-[var(--text-secondary)] max-w-[320px] truncate`}>
                    {m.stock.length ? m.stock.map((x) => `${x.name} (${fmtScore(x.score)})`).join(", ") : "Not found"}
                  </td>
                </tr>
                {isOpen ? (
                  <tr>
                    <td colSpan={6} className="border border-[var(--aws-border)] bg-[#fafbfc] px-4 py-3">
                      <MaterialDetail m={m} fgById={fgById} open={open} toggle={toggle} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
        {rows.length ? (
          <tfoot>
            <tr className="bg-[#f2f3f3] font-semibold">
              <td className={`${TD} text-[var(--text-primary)]`}>
                {searching ? "Total of the rows shown" : "Total"} · {t.rows.toLocaleString("en-IN")} RM, {t.toOrderRows.toLocaleString("en-IN")} to order
              </td>
              <td className={NUM}>{fmtKg(t.needed_kg)}</td>
              <td className={NUM}>{fmtKg(t.in_stock_kg)}</td>
              <td className={NUM}>{fmtKg(t.on_order_kg)}</td>
              <td className={`${NUM} ${t.to_order_kg > 0 ? "text-[var(--aws-error)]" : "text-[var(--text-success)]"}`}>
                {t.to_order_kg > 0 ? fmtKg(t.to_order_kg) : "Enough"}
              </td>
              <td className={`${TD} text-[11px] font-normal text-[var(--text-secondary)]`}>
                To order adds each RM&apos;s own shortfall; spare stock of one RM does not cover another.
              </td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function MaterialDetail({ m, fgById, open, toggle }: {
  m: DemandMaterial; fgById: Map<number, DemandFg>; open: Set<string>; toggle: (k: string) => void;
}) {
  return (
    <div className="grid gap-3">
      <section>
        <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">In Stock Take</h3>
        <Matches items={m.stock} empty="No Stock Take item matches this name." />
      </section>
      <section>
        <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">On open POs</h3>
        {m.orders.length === 0 ? (
          <p className="text-[12px] text-[var(--text-secondary)]">No open PO line matches this name.</p>
        ) : (
          <table className="text-[12px] border-collapse">
            <thead><tr>
              <th className={`${TH} text-left`}>PO no.</th><th className={`${TH} text-left`}>PO date</th>
              <th className={`${TH} text-left`}>Vendor</th><th className={`${TH} text-left`}>PO article</th>
              <th className={`${TH} text-right`}>Still to come</th><th className={`${TH} text-right`}>Match</th>
            </tr></thead>
            <tbody>
              {m.orders.map((o) => (
                <tr key={`${o.transaction_no}:${o.sku_name}`}>
                  <td className={TD}>{o.po_number ?? o.transaction_no}</td>
                  <td className={TD}>{fmtDate(o.po_date)}</td>
                  <td className={TD}>{o.vendor ?? "—"}</td>
                  <td className={TD}>{o.sku_name}</td>
                  <td className={NUM}>{fmtKg(o.open_kg)}</td>
                  <td className={NUM}>{fmtScore(o.score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section>
        <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">Needed for</h3>
        <div className="grid gap-1">
          {m.fgs.map((x) => {
            const f = fgById.get(x.fg_id);
            const k = `m:${m.key}:fg:${x.fg_id}`;
            const isOpen = open.has(k);
            return (
              <div key={k} className="bg-white border border-[var(--aws-border)] rounded-sm">
                <button type="button" onClick={() => toggle(k)} aria-expanded={isOpen}
                  className="w-full flex flex-wrap items-center gap-x-3 gap-y-0.5 px-2 py-1.5 text-left text-[12px] hover:bg-[#f4f8fd]">
                  <Chevron open={isOpen} />
                  <span className="font-medium text-[var(--text-primary)]">{x.name}</span>
                  <span className="text-[var(--text-secondary)]">{x.company}</span>
                  {x.direct ? <span className="text-[var(--text-secondary)]">sold as RM</span> : null}
                  <span className="ml-auto tabular-nums text-[var(--text-primary)]">needs {fmtKg(x.need_kg)}</span>
                  {f ? <span className="tabular-nums text-[var(--text-secondary)]">
                    · pending {fmtKg(f.pending_kg)} · {f.so_lines.length} SO line{f.so_lines.length === 1 ? "" : "s"}
                  </span> : null}
                </button>
                {isOpen && f ? <div className="px-2 pb-2"><SoLines lines={f.so_lines} /></div> : null}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function FgTable({ rows, open, toggle, prefix, empty }: {
  rows: DemandFg[]; open: Set<string>; toggle: (k: string) => void; prefix: string; empty: string;
}) {
  return (
    <div className="overflow-x-auto bg-white border border-[var(--aws-border)] rounded-md">
      <table className="w-full text-[12px] border-collapse">
        <thead>
          <tr>
            <th className={`${TH} text-left`}>FG article</th>
            <th className={`${TH} text-left`}>Co.</th>
            <th className={`${TH} text-right`}>Pending</th>
            <th className={`${TH} text-right`}>FG in stock</th>
            <th className={`${TH} text-right`}>SFG in stock</th>
            <th className={`${TH} text-right`}>To make</th>
            <th className={`${TH} text-left`}>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr><td colSpan={7} className="px-3 py-6 text-center text-[var(--text-secondary)]">{empty}</td></tr>
          ) : rows.map((f) => {
            const k = `${prefix}:${f.id}`;
            const isOpen = open.has(k);
            const bad = NOT_COSTED.has(f.status);
            return (
              <Fragment key={k}>
                <tr className="hover:bg-[#f4f8fd] cursor-pointer" onClick={() => toggle(k)} aria-expanded={isOpen}>
                  <td className={`${TD} font-medium text-[var(--text-primary)]`}><Chevron open={isOpen} /> {f.name}</td>
                  <td className={TD}>{f.company}</td>
                  <td className={NUM}>{fmtKg(f.pending_kg)}</td>
                  <td className={NUM}>{fmtKg(f.fg_stock.used_kg)}</td>
                  <td className={NUM}>{fmtKg(f.sfg.used_kg)}</td>
                  <td className={`${NUM} font-semibold`}>{fmtKg(f.to_make_kg)}</td>
                  <td className={`${TD} whitespace-nowrap ${bad ? "text-[var(--aws-error)]" : "text-[var(--text-secondary)]"}`}>
                    {STATUS_LABEL[f.status]}
                    {f.issues.length ? ` · ${f.issues.length} note${f.issues.length === 1 ? "" : "s"}` : ""}
                  </td>
                </tr>
                {isOpen ? (
                  <tr>
                    <td colSpan={7} className="border border-[var(--aws-border)] bg-[#fafbfc] px-4 py-3">
                      <FgDetail f={f} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FgDetail({ f }: { f: DemandFg }) {
  return (
    <div className="grid gap-3">
      {f.issues.length ? (
        <ul className="list-disc pl-5 text-[12px] text-[#664d03]">{f.issues.map((i) => <li key={i}>{i}</li>)}</ul>
      ) : null}
      <section>
        <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">SO lines</h3>
        <SoLines lines={f.so_lines} />
      </section>
      {f.status !== "rm_direct" ? (
        <>
          <section>
            <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">FG in Stock Take</h3>
            <Matches items={f.fg_stock.items} empty="No Stock Take item typed FG matches this article." />
          </section>
          <section>
            <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">
              SFG{f.sfg.name ? `: ${f.sfg.name}` : ""}
            </h3>
            {f.sfg.name ? <Matches items={f.sfg.items} empty="No Stock Take item matches this SFG." />
              : <p className="text-[12px] text-[var(--text-secondary)]">{SFG_LABEL[f.sfg.status]}.</p>}
          </section>
          <section>
            <h3 className="mb-1 text-[12px] font-semibold text-[var(--text-primary)]">
              BOM{f.bom ? `: ${f.bom.fg_sku_name} · v${f.bom.version}${f.bom.entity ? ` · ${f.bom.entity.toUpperCase()}` : ""}` +
                ` · match ${fmtScore(f.bom.score)} · per ${f.bom.basis === "units" ? `pack (${f.bom.fg_uom} kg)` : "kg"}` : ""}
            </h3>
            {!f.bom ? (
              <p className="text-[12px] text-[var(--text-secondary)]">No active BOM matches this article.</p>
            ) : f.rm.length === 0 ? (
              <p className="text-[12px] text-[var(--text-secondary)]">The BOM has no RM lines.</p>
            ) : (
              <table className="text-[12px] border-collapse">
                <thead><tr>
                  <th className={`${TH} text-left`}>RM</th><th className={`${TH} text-right`}>Qty per {f.bom.basis === "units" ? "pack" : "kg"}</th>
                  <th className={`${TH} text-right`}>Loss %</th><th className={`${TH} text-right`}>Needed</th>
                </tr></thead>
                <tbody>
                  {f.rm.map((r) => (
                    <tr key={r.key}>
                      <td className={TD}>{r.material}</td>
                      <td className={NUM}>{r.qty_per_unit.toLocaleString("en-IN", { maximumFractionDigits: 4 })}{r.uom ? ` ${r.uom}` : ""}</td>
                      <td className={NUM}>{r.loss_pct ? `${r.loss_pct}%` : "—"}</td>
                      <td className={NUM}>{fmtKg(r.need_kg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}

function SoLines({ lines }: { lines: DemandSoLine[] }) {
  return (
    <table className="text-[12px] border-collapse">
      <thead><tr>
        <th className={`${TH} text-left`}>SO no.</th><th className={`${TH} text-left`}>Order date</th>
        <th className={`${TH} text-left`}>Customer</th><th className={`${TH} text-right`}>Pending qty</th>
        <th className={`${TH} text-right`}>Pending kg</th>
      </tr></thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.so_line_id}>
            <td className={`${TD} whitespace-nowrap`}>{l.so_no}</td>
            <td className={`${TD} whitespace-nowrap`}>{fmtDate(l.order_date)}</td>
            <td className={`${TD} max-w-[280px] truncate`} title={l.customer ?? ""}>
              {l.customer ?? "—"}{l.internal ? " (internal)" : ""}
            </td>
            <td className={NUM}>{Number(l.pending_qty).toLocaleString("en-IN", { maximumFractionDigits: 3 })}{l.units ? ` ${l.units}` : ""}</td>
            <td className={NUM}>{l.kg === null ? "no kg" : fmtKg(l.kg)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Matches({ items, empty }: { items: StockMatch[]; empty: string }) {
  if (items.length === 0) return <p className="text-[12px] text-[var(--text-secondary)]">{empty}</p>;
  return (
    <table className="text-[12px] border-collapse">
      <thead><tr>
        <th className={`${TH} text-left`}>Stock Take item</th><th className={`${TH} text-left`}>Type</th>
        <th className={`${TH} text-right`}>Fresh stock</th><th className={`${TH} text-right`}>Match</th>
      </tr></thead>
      <tbody>
        {items.map((x) => (
          <tr key={`${x.name}:${x.type}`}>
            <td className={TD}>{x.name}</td>
            <td className={TD}>{x.type ?? "—"}</td>
            <td className={NUM}>{fmtKg(x.kg)}</td>
            <td className={NUM}>{fmtScore(x.score)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CompanyButtons({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const opts = [{ v: "", label: "All" }, { v: "CFPL", label: "CFPL" }, { v: "CDPL", label: "CDPL" }];
  return (
    <div className="flex items-center bg-white border border-[var(--aws-border-strong)] rounded-[2px] overflow-hidden shrink-0">
      {opts.map((o, i) => (
        <button key={o.v || "all"} type="button" onClick={() => onChange(o.v)} aria-pressed={value === o.v}
          className={["h-8 px-3 text-[12px] font-medium", i > 0 ? "border-l border-[var(--aws-border)]" : "",
            value === o.v ? "bg-[var(--aws-navy)] text-white" : "bg-white text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]"].join(" ")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 bg-white border border-[var(--aws-border)] rounded-md px-3 py-2.5">
      <div className="text-[11px] uppercase tracking-wide font-semibold text-[var(--text-muted)]">{label}</div>
      <div className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)] tabular-nums truncate" title={value}>{value}</div>
      {sub ? <div className="text-[11px] text-[var(--text-secondary)] truncate" title={sub}>{sub}</div> : null}
    </div>
  );
}
