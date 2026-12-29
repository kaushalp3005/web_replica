"use client";

// Cold storage report — upload the Savla / Rishi stock report into Stock Take.
//
//   1. Choose the file. The server reads it and loads it in a transaction that
//      is rolled back, so the preview shows exactly what would be written:
//      per store against the last load, articles that drop to 0, and anything
//      left out (A-185 Cold, stores Stock Take does not have).
//   2. "Update stock & send mail": the same load, for real; Stock Take is read
//      back per store; then the stock summary mail goes to the inventory
//      managers, admins and the standing list. If the mail fails the stock stays
//      in, and the mail can be sent again from the list below.
//
// Inventory managers and admins only (stock_take / upload, migration 164). The
// server enforces it; hiding the page is only for the people who cannot use it.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandMark } from "@/components/BrandMark";
import { BackLink } from "@/components/BackLink";
import { useRequireAuth, useUserInitial, useHasPermission } from "@/lib/user";
import {
  ColdReportError,
  applyColdReport,
  fetchColdReportHistory,
  formatDate,
  formatDayTime,
  formatNumber,
  previewColdReport,
  resendColdReportMail,
  type ColdMailResult,
  type ColdReportApplied,
  type ColdReportLoad,
  type ColdReportPreview,
} from "@/lib/stock-take";

const CELL = "border border-[var(--aws-border)] px-3 py-2 text-left align-top";
const NUM = "border border-[var(--aws-border)] px-3 py-2 text-right align-top tabular-nums";
const BTN = "h-9 px-4 rounded-[2px] text-[13px] font-medium disabled:opacity-40";

const kg = (n: number | null | undefined) => (n == null ? "-" : formatNumber(n, 2));

function MailLine({ mail }: { mail: ColdMailResult }) {
  const to = mail.to?.length ?? 0;
  if (mail.status === "sent")
    return <span className="text-[#1d7324]">Stock summary mail sent to {to} address{to === 1 ? "" : "es"}{mail.sent_at ? `, ${formatDayTime(mail.sent_at)}` : ""}.</span>;
  if (mail.status === "not_configured")
    return <span className="text-[#a8500a]">Mail is not set up on this server, so no mail went out. {mail.error ?? ""}</span>;
  if (mail.status === "no_recipients")
    return <span className="text-[#a8500a]">No mail sent: nobody on the list has an email address.</span>;
  return <span className="text-[#d13212]">The mail did not go: {mail.error ?? "unknown error"}</span>;
}

function ErrorDetails({ err }: { err: ColdReportError }) {
  const d = err.details as { lines?: { row: number; problem: string }[]; missing?: string[] } | null;
  if (d?.lines?.length) {
    return (
      <table className="mt-3 border-collapse text-[13px] text-[var(--text-primary)]">
        <thead className="bg-[#fafafa]">
          <tr><th className={CELL}>Sheet row</th><th className={CELL}>Tally Name / problem</th></tr>
        </thead>
        <tbody>
          {d.lines.map((l) => (
            <tr key={l.row}><td className={NUM}>{l.row}</td><td className={CELL}>{l.problem}</td></tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (d?.missing?.length) return <p className="mt-2">Missing: {d.missing.join(", ")}</p>;
  return null;
}

export default function ColdReportPage() {
  const router = useRouter();
  const initial = useUserInitial();
  useRequireAuth(router.replace);
  const canUpload = useHasPermission("stock_take", null, null, "upload");

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ColdReportPreview | null>(null);
  const [applied, setApplied] = useState<ColdReportApplied | null>(null);
  const [err, setErr] = useState<ColdReportError | Error | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [history, setHistory] = useState<ColdReportLoad[] | null>(null);
  const [showTo, setShowTo] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadHistory = useCallback((signal?: AbortSignal) => {
    fetchColdReportHistory(signal).then(setHistory, (e: Error) => {
      if (e.name !== "AbortError") setHistory([]);
    });
  }, []);

  useEffect(() => {
    if (!canUpload) return;
    const c = new AbortController();
    loadHistory(c.signal);
    return () => c.abort();
  }, [canUpload, loadHistory]);

  function reset() {
    setFile(null); setPreview(null); setApplied(null); setErr(null); setShowTo(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function onPreview() {
    if (!file) return;
    setBusy("preview"); setErr(null); setPreview(null); setApplied(null); setFlash(null);
    try {
      setPreview(await previewColdReport(file));
    } catch (e) {
      setErr(e instanceof Error ? e : new Error("The file could not be read"));
    } finally {
      setBusy(null);
    }
  }

  async function onApply() {
    if (!preview) return;
    const ok = window.confirm(
      `Load ${preview.entry_id} (opening stock ${formatDate(preview.day)}) into Stock Take, ` +
      `replacing the cold stores' stock, and mail the stock summary to ${preview.mail_to.length} addresses?`);
    if (!ok) return;
    setBusy("apply"); setErr(null);
    try {
      const done = await applyColdReport(preview.token);
      setApplied(done); setPreview(null);
      loadHistory();
    } catch (e) {
      setErr(e instanceof Error ? e : new Error("The stock could not be loaded"));
    } finally {
      setBusy(null);
    }
  }

  async function onResend(entryId: string) {
    if (!window.confirm(`Send the stock summary mail for ${entryId} again?`)) return;
    setBusy(entryId); setErr(null); setFlash(null);
    try {
      const r = await resendColdReportMail(entryId);
      if (applied && applied.entry_id === entryId) setApplied({ ...applied, mail: r.mail });
      setFlash(r.mail.status === "sent"
        ? `Mail for ${entryId} sent to ${r.mail.to?.length ?? 0} addresses.`
        : `Mail for ${entryId}: ${r.mail.error ?? r.mail.status}`);
      loadHistory();
    } catch (e) {
      setErr(e instanceof Error ? e : new Error("The mail could not be sent"));
    } finally {
      setBusy(null);
    }
  }

  const r = applied ?? preview;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)]">
      <header className="bg-[var(--aws-navy)] h-[45px] flex items-center px-6 gap-4">
        <BrandMark />
        <span className="text-[#d5dbdb] text-[13px] hidden sm:inline">Console</span>
        <nav className="text-[12px] text-[#d5dbdb] hidden md:flex items-center gap-2 ml-2">
          <button onClick={() => router.push("/modules")} className="hover:underline">Modules</button>
          <span>/</span>
          <button onClick={() => router.push("/modules/stock-take")} className="hover:underline">Stock Take</button>
          <span>/</span>
          <span className="text-white">Cold storage report</span>
        </nav>
        <div className="flex-1" />
        <button onClick={() => router.push("/modules/profile")} aria-label="Open profile"
                className="w-8 h-8 rounded-full bg-[var(--aws-orange)] text-white text-[13px] font-bold flex items-center justify-center hover:bg-[var(--aws-orange-hover)]">
          {initial}
        </button>
      </header>

      <main className="flex-1 max-w-[1200px] w-full mx-auto px-4 sm:px-6 py-6">
        <div className="mb-3"><BackLink parentHref="/modules/stock-take" label="stock take" /></div>

        <div className="mb-5">
          <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">Cold storage report</h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            Upload the Savla / Rishi stock report (Savla_Rishi_Inventory_….xlsx). You see what it would change
            first; then the cold stores&rsquo; stock in Stock Take is replaced with the report&rsquo;s opening stock
            and the stock summary mail goes out.
          </p>
        </div>

        {!canUpload && (
          <section className="bg-white border border-[var(--aws-border)] rounded-md p-6 mb-4 text-[13px] text-[var(--text-secondary)]">
            Only inventory managers and admins can upload the cold storage report.
          </section>
        )}
        {flash && <section className="bg-white border border-[#1d7324] rounded-md p-3 mb-4 text-[13px] text-[#1d7324]">{flash}</section>}
        {err && (
          <section className="bg-white border border-[#d13212] rounded-md p-4 mb-4 text-[13px] text-[#d13212]">
            {err.message}
            {err instanceof ColdReportError && <ErrorDetails err={err} />}
          </section>
        )}

        {canUpload && !applied && (
          <section className="bg-white border border-[var(--aws-border)] rounded-md p-4 mb-4">
            <label className="block text-[12px] font-medium text-[var(--text-primary)] mb-1" htmlFor="cold-file">
              Report file (.xlsx)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input id="cold-file" ref={inputRef} type="file"
                     accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                     onChange={(e) => { setFile(e.target.files?.[0] ?? null); setPreview(null); setErr(null); setFlash(null); }}
                     className="text-[13px]" />
              <button onClick={onPreview} disabled={!file || busy !== null}
                      className={`${BTN} border border-[var(--aws-border-strong)] bg-white hover:border-[var(--aws-orange)]`}>
                {busy === "preview" ? "Reading the report…" : "Check file"}
              </button>
            </div>
          </section>
        )}

        {canUpload && r && (
          <section className={`bg-white border rounded-md p-4 mb-4 ${applied ? "border-[#1d7324]" : "border-[var(--aws-orange)]"}`}>
            <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
              {applied ? "Stock updated: " : "Ready to load: "}{r.entry_id} · opening stock {formatDate(r.day)}
            </h2>
            <p className="text-[13px] text-[var(--text-secondary)] mt-1">
              {r.source} · sheet &lsquo;{r.sheet}&rsquo; · stock as on {r.as_on}
              {applied && <> · loaded by {applied.uploaded_by}, {formatDayTime(applied.loaded_at)}</>}
            </p>

            <div className="mt-3 flex flex-wrap gap-2 text-[12px]">
              <span className="px-2 py-0.5 rounded-sm bg-[#e9f5ea] text-[#1d7324] font-medium">
                {applied ? "Loaded" : "To load"}: {r.lines} lines, {kg(r.kg)} kg
              </span>
              <span className="px-2 py-0.5 rounded-sm bg-[#f2f3f3] text-[var(--text-secondary)]">Report total {kg(r.report_kg)} kg</span>
              <span className="px-2 py-0.5 rounded-sm bg-[#f2f3f3] text-[var(--text-secondary)]">
                A-185 Cold left out (counted on the floor app): {r.a185_cold.lines} lines, {kg(r.a185_cold.kg)} kg
              </span>
              <span className="px-2 py-0.5 rounded-sm bg-[#f2f3f3] text-[var(--text-secondary)]">{r.zero_kg_lines} lines at 0 kg</span>
              <span className={`px-2 py-0.5 rounded-sm ${r.zeroed.length ? "bg-[#fff4e5] text-[#a8500a]" : "bg-[#f2f3f3] text-[var(--text-secondary)]"}`}>
                {r.zeroed.length} article{r.zeroed.length === 1 ? "" : "s"} {applied ? "set" : "to be set"} to 0 (no longer in the report)
              </span>
            </div>

            {r.not_loaded_stores.length > 0 && (
              <div className="mt-3 p-3 rounded-sm bg-[#fff4e5] text-[13px] text-[#a8500a]">
                <b>Not loaded — a store Stock Take does not have:</b>
                <ul className="list-disc ml-5 mt-1">
                  {r.not_loaded_stores.map((u) => (
                    <li key={`${u.unit}|${u.location}`}>
                      {u.unit}{u.location && u.location !== u.unit ? ` @ ${u.location}` : ""}: {u.lines} line{u.lines === 1 ? "" : "s"},{" "}
                      {kg(u.kg)} kg (sheet row{u.rows.length === 1 ? "" : "s"} {u.rows.join(", ")})
                    </li>
                  ))}
                </ul>
                This stock stays out of Stock Take (it is still in the mail&rsquo;s cold storage images). Ask IT to add the
                store if it should be counted.
              </div>
            )}

            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead className="bg-[#fafafa]">
                  <tr>
                    <th className={CELL}>Store</th>
                    <th className={CELL}>Lines</th>
                    <th className={CELL}>Report kg</th>
                    {!applied && <th className={CELL}>Last load{preview?.previous_load ? ` (${preview.previous_load.entry_id}, ${formatDate(preview.previous_load.day)})` : ""}</th>}
                    {!applied && <th className={CELL}>Change kg</th>}
                    <th className={CELL}>Postings since {formatDate(r.day)}</th>
                    {applied && <th className={CELL}>Stock Take now kg</th>}
                  </tr>
                </thead>
                <tbody>
                  {r.places.map((p) => (
                    <tr key={`${p.warehouse}|${p.floor}`}>
                      <td className={`${CELL} font-medium`}>{p.warehouse === p.floor ? p.floor : `${p.warehouse} · ${p.floor}`}</td>
                      <td className={NUM}>{p.lines}</td>
                      <td className={NUM}>{kg(p.kg)}</td>
                      {!applied && <td className={NUM}>{p.previous_kg == null ? "-" : `${p.previous_lines} lines, ${kg(p.previous_kg)}`}</td>}
                      {!applied && <td className={NUM}>{p.previous_kg == null ? "-" : kg(p.kg - p.previous_kg)}</td>}
                      <td className={NUM}>{p.postings_since ? `${p.postings_since} (${kg(p.postings_net_kg)} kg)` : "-"}</td>
                      {applied && <td className={NUM}>{kg(p.stock_take_kg)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                Postings made at a cold store on the report day or later are added on top of the report.
              </p>
            </div>

            {r.zeroed.length > 0 && (
              <details className="mt-3 text-[13px]">
                <summary className="cursor-pointer font-medium">Articles {applied ? "set" : "to be set"} to 0 ({r.zeroed.length})</summary>
                <table className="mt-2 w-full border-collapse">
                  <tbody>
                    {r.zeroed.map((z, i) => (
                      <tr key={i}>
                        <td className={CELL}>{z.warehouse === z.floor_name ? z.floor_name : `${z.warehouse} · ${z.floor_name}`}</td>
                        <td className={`${CELL} font-medium`}>{z.item_name}{z.stock_type !== "Fresh Stock" ? ` (${z.stock_type})` : ""}</td>
                        <td className={CELL}>{z.remark}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}

            {r.off_grade && r.off_grade !== "none" && (
              <p className="mt-3 text-[13px] text-[var(--text-secondary)]"><b>Off Grade/Rejection:</b> {r.off_grade}</p>
            )}
            {r.unknown_articles.length > 0 && (
              <p className="mt-2 text-[13px] text-[#a8500a]">Article names the SKU master does not know: {r.unknown_articles.join(", ")}</p>
            )}

            {preview && !applied && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button onClick={onApply} disabled={busy !== null}
                        className={`${BTN} bg-[var(--aws-orange)] text-white hover:bg-[var(--aws-orange-hover)]`}>
                  {busy === "apply" ? "Updating stock, then mailing…" : "Update stock & send mail"}
                </button>
                <button onClick={reset} disabled={busy !== null}
                        className={`${BTN} border border-[var(--aws-border-strong)] bg-white`}>
                  Cancel
                </button>
                <button onClick={() => setShowTo((v) => !v)} className="text-[13px] underline text-[var(--text-secondary)]">
                  The mail goes to {preview.mail_to.length} addresses
                </button>
              </div>
            )}
            {preview && showTo && (
              <p className="mt-2 text-[12px] text-[var(--text-secondary)] break-words">{preview.mail_to.join(", ")}</p>
            )}

            {applied && (
              <div className="mt-4 text-[13px] flex flex-wrap items-center gap-3">
                <MailLine mail={applied.mail} />
                {applied.mail.status !== "sent" && applied.file_kept && (
                  <button onClick={() => onResend(applied.entry_id)} disabled={busy !== null}
                          className={`${BTN} border border-[var(--aws-border-strong)] bg-white`}>
                    {busy === applied.entry_id ? "Sending…" : "Send mail again"}
                  </button>
                )}
                <button onClick={reset} className={`${BTN} border border-[var(--aws-border-strong)] bg-white`}>
                  Upload another report
                </button>
              </div>
            )}
          </section>
        )}

        {canUpload && (
          <section className="bg-white border border-[var(--aws-border)] rounded-md overflow-x-auto">
            <h2 className="px-4 pt-4 text-[15px] font-semibold text-[var(--text-primary)]">Cold storage loads</h2>
            {!history ? (
              <p className="p-4 text-[13px] text-[var(--text-secondary)]">Loading…</p>
            ) : history.length === 0 ? (
              <p className="p-4 text-[13px] text-[var(--text-secondary)]">No cold storage loads yet.</p>
            ) : (
              <table className="m-4 w-[calc(100%-2rem)] border-collapse text-[13px]">
                <thead className="bg-[#fafafa]">
                  <tr>
                    <th className={CELL}>Opening stock</th>
                    <th className={CELL}>Load</th>
                    <th className={CELL}>Lines</th>
                    <th className={CELL}>Kg</th>
                    <th className={CELL}>Loaded by</th>
                    <th className={CELL}>Mail</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.entry_id}>
                      <td className={CELL}>{formatDate(h.day)}</td>
                      <td className={CELL}>{h.entry_id}</td>
                      <td className={NUM}>{h.lines}{h.zeroed ? <span className="text-[var(--text-secondary)]"> (+{h.zeroed} to 0)</span> : null}</td>
                      <td className={NUM}>{kg(h.kg)}</td>
                      <td className={CELL}>
                        {h.uploaded ? <>{h.uploaded_by}{h.loaded_at ? `, ${formatDayTime(h.loaded_at)}` : ""}</>
                                    : <span className="text-[var(--text-secondary)]">{h.entered_by ?? "-"} (by script)</span>}
                      </td>
                      <td className={CELL}>
                        {h.last_mail ? (
                          <span className={h.last_mail.status === "sent" ? "text-[#1d7324]" : "text-[#a8500a]"}>
                            {h.last_mail.status === "sent" ? `Sent to ${h.last_mail.to}` : h.last_mail.status.replace("_", " ")}
                            {h.last_mail.sent_at ? `, ${formatDayTime(h.last_mail.sent_at)}` : ""}
                          </span>
                        ) : <span className="text-[var(--text-secondary)]">-</span>}
                        {h.uploaded && (
                          <button onClick={() => onResend(h.entry_id)} disabled={busy !== null}
                                  className="ml-2 text-[12px] underline text-[var(--text-secondary)] disabled:opacity-40">
                            {busy === h.entry_id ? "sending…" : "send again"}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
