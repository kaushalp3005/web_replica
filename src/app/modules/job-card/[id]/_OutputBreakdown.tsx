"use client";

// SFG output and process loss, per process — inside the FG Output section.
//
// A job card's process is often several steps ("Roasting + Flavouring + Mixing").
// A step such as Roasting makes ONE SFG PER RAW MATERIAL; a step such as Mixing
// makes ONE FOR ALL OF THEM (server: production/services/process_rules, mirrored
// in lib/processCatalog). This lists every SFG the card's process makes, grouped
// by step, with two figures each: the kg that came out and the kg lost there.
//
// The lines and their names come from the server — "<article> · WIP · <short
// forms>" — and cannot be typed or added here. Saving stores the breakdown
// (PUT …/output-lines) and hands the totals to the section, which puts the last
// step's output in FG Actual Kg (when that step makes the card's output); the
// ordinary Save on the page then stores it as before.
//
// The loss typed per process is a record of WHERE the loss happened. It does not
// fill the card's Process Loss: since 21 Dec 2026 that figure is worked out from
// RM taken less everything that came out (lib/job-card-calculated).
//
// Nothing is shown for a card whose process makes no SFG (a packing card).

import { useEffect, useMemo, useState } from "react";
import { friendlyApiError } from "@/lib/apiErrors";
import { apiFetch, readApiErrorMessage } from "@/lib/auth";
import { isCommonSfgProcess } from "@/lib/processCatalog";

type Line = {
  seq: number;
  process: string;
  article: string;
  sfg_name: string;
  is_final: boolean;
  sfg_kg: number | null;
  process_loss_kg: number | null;
};
export type OutputTotals = { loss_kg: number; fg_kg: number | null; has_final_lines: boolean };
type Payload = { lines: Line[]; totals: OutputTotals; steps: string[] };
type Draft = { kg: string; loss: string };

const cell =
  "w-full h-7 px-1.5 text-[12px] font-mono text-right rounded-[2px] border border-[var(--aws-border-strong)] bg-white " +
  "outline-none focus:border-[#9a393e] disabled:bg-[var(--surface-subtle)] disabled:text-[var(--text-muted)] no-spinner";
const th = "px-2 py-1 text-left text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)] whitespace-nowrap";

function text(v: number | null): string {
  return v == null ? "" : String(v);
}
function parse(v: string): number | null | "bad" {
  const s = v.trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : "bad";
}
function fmt(n: number): string {
  return n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

export function OutputBreakdown({
  jcId, batchId, disabled, fgFromBoxes, reloadKey, onApplied,
}: {
  jcId: number;
  /** The batch whose figures are on screen; nothing is shown without one. */
  batchId: number | null;
  disabled: boolean;
  /** FG kg comes from this batch's boxes, so the breakdown's total is not put there. */
  fgFromBoxes: boolean;
  /** Changes when the page reloads the job card. */
  reloadKey?: unknown;
  /** After a save: the saved totals. The page puts the FG figure in FG Actual Kg;
   *  the loss total is a record only (the card's loss is calculated). */
  onApplied: (totals: OutputTotals) => void;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (batchId == null) return;
    const ctrl = new AbortController();
    void (async () => {
      try {
        const res = await apiFetch(
          `/api/v1/production/job-cards-v2/${jcId}/batches/${batchId}/output-lines`, { signal: ctrl.signal });
        if (ctrl.signal.aborted) return;
        if (!res.ok) { setLoadErr(await readApiErrorMessage(res, "Could not load the SFG breakdown")); return; }
        const body = (await res.json()) as Payload;
        setData(body);
        setDraft(Object.fromEntries(body.lines.map((l) => [l.sfg_name, { kg: text(l.sfg_kg), loss: text(l.process_loss_kg) }])));
        setLoadErr(null);
        setMsg(null);
      } catch (e) {
        if (!ctrl.signal.aborted) setLoadErr(friendlyApiError(e));
      }
    })();
    return () => ctrl.abort();
  }, [jcId, batchId, reloadKey]);

  // One block per process step, in order.
  const groups = useMemo(() => {
    const out: { process: string; lines: Line[] }[] = [];
    for (const l of data?.lines ?? []) {
      const last = out[out.length - 1];
      if (last && last.process === l.process) last.lines.push(l); else out.push({ process: l.process, lines: [l] });
    }
    return out;
  }, [data]);

  if (batchId == null) return null;
  if (loadErr) {
    return <p className="mb-4 text-[12px] text-[var(--aws-error)]">{loadErr}</p>;
  }
  if (!data || data.lines.length === 0) return null;

  const lossTotal = data.lines.reduce((s, l) => {
    const n = parse(draft[l.sfg_name]?.loss ?? "");
    return s + (typeof n === "number" ? n : 0);
  }, 0);
  const finals = data.lines.filter((l) => l.is_final);
  const fgTotal = finals.reduce((s, l) => {
    const n = parse(draft[l.sfg_name]?.kg ?? "");
    return s + (typeof n === "number" ? n : 0);
  }, 0);
  const dirty = data.lines.some((l) =>
    (draft[l.sfg_name]?.kg ?? "") !== text(l.sfg_kg) || (draft[l.sfg_name]?.loss ?? "") !== text(l.process_loss_kg));

  function set(name: string, field: keyof Draft, value: string) {
    setDraft((d) => ({ ...d, [name]: { ...(d[name] ?? { kg: "", loss: "" }), [field]: value } }));
  }

  async function save() {
    const lines = [];
    for (const l of data!.lines) {
      const kg = parse(draft[l.sfg_name]?.kg ?? "");
      const loss = parse(draft[l.sfg_name]?.loss ?? "");
      if (kg === "bad" || loss === "bad") {
        setMsg({ kind: "err", text: `${l.sfg_name}: enter 0 or more, or leave it blank.` });
        return;
      }
      lines.push({ sfg_name: l.sfg_name, sfg_kg: kg, process_loss_kg: loss });
    }
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${jcId}/batches/${batchId}/output-lines`, {
        method: "PUT", body: JSON.stringify({ lines }),
      });
      if (!res.ok) { setMsg({ kind: "err", text: await readApiErrorMessage(res, "Could not save the breakdown") }); return; }
      const body = (await res.json()) as Payload;
      setData(body);
      setDraft(Object.fromEntries(body.lines.map((l) => [l.sfg_name, { kg: text(l.sfg_kg), loss: text(l.process_loss_kg) }])));
      onApplied(body.totals);
      // Only the FG figure goes to the card's own fields. The loss noted here
      // is kept with the breakdown; the card's loss is worked out from RM taken.
      const fgNote = body.totals.fg_kg != null && !fgFromBoxes
        ? ` FG Actual Kg is now ${fmt(body.totals.fg_kg)} kg — press Save on the job card to keep it.`
        : "";
      setMsg({ kind: "ok", text: `Saved.${fgNote}` });
    } catch (e) {
      setMsg({ kind: "err", text: friendlyApiError(e) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mb-4 rounded border border-[var(--aws-border)] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--aws-border)] px-3 py-2">
        <div>
          <div className="text-[12px] font-semibold text-[var(--text-primary)]">SFG output and process loss, by process</div>
          <div className="text-[11px] text-[var(--text-muted)]">
            One line per SFG this job card makes. The names are set by rule (article + process short form).
            The loss typed here is a note of where it happened; the job card&apos;s own loss is worked out from RM taken.
          </div>
        </div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={disabled || saving || !dirty}
          className="h-7 px-2.5 rounded-[2px] border border-[var(--aws-navy)] bg-[var(--aws-navy)] text-[12px] font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? "Saving…" : "Save breakdown"}
        </button>
      </div>

      <div className="divide-y divide-[var(--aws-border)]">
        {groups.map((g, gi) => {
          const common = isCommonSfgProcess(g.process);
          return (
            <div key={`${g.process}-${gi}`} className="px-3 py-2">
              <div className="mb-1 flex flex-wrap items-baseline gap-x-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--aws-navy)] text-[10px] font-bold text-white">{gi + 1}</span>
                <span className="text-[12px] font-semibold text-[var(--text-primary)]">{g.process}</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {common ? "one common SFG" : g.lines.length === 1 ? "one SFG" : `${g.lines.length} SFGs, one per raw material`}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-[12px]">
                  <thead>
                    <tr className="bg-[#fafafa]">
                      <th className={th}>SFG</th>
                      <th className={`${th} w-[130px] text-right`}>SFG out (kg)</th>
                      <th className={`${th} w-[130px] text-right`}>Process loss (kg)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.lines.map((l) => (
                      <tr key={l.sfg_name} className="border-t border-[var(--aws-border)]">
                        <td className="px-2 py-1 align-middle">
                          <div className="text-[var(--text-primary)]">{l.sfg_name}</div>
                        </td>
                        <td className="px-2 py-1">
                          <input type="number" inputMode="decimal" step="0.001" min="0" className={cell}
                            value={draft[l.sfg_name]?.kg ?? ""} disabled={disabled}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) => set(l.sfg_name, "kg", e.target.value)}
                            aria-label={`${l.sfg_name}: kg out`} />
                        </td>
                        <td className="px-2 py-1">
                          <input type="number" inputMode="decimal" step="0.001" min="0" className={cell}
                            value={draft[l.sfg_name]?.loss ?? ""} disabled={disabled}
                            onWheel={(e) => e.currentTarget.blur()}
                            onChange={(e) => set(l.sfg_name, "loss", e.target.value)}
                            aria-label={`${l.sfg_name}: process loss kg`} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[var(--aws-border)] bg-[var(--surface-subtle)] px-3 py-2 text-[12px]">
        <span>Loss noted by process: <strong className="font-mono">{fmt(lossTotal)} kg</strong></span>
        {finals.length > 0 ? (
          <span>
            Output of the last step: <strong className="font-mono">{fmt(fgTotal)} kg</strong>
            {fgFromBoxes ? <span className="text-[var(--text-muted)]"> (FG kg still follows the boxes)</span> : null}
          </span>
        ) : (
          <span className="text-[var(--text-muted)]">This job card ends in packing, so its FG kg is entered above, not here.</span>
        )}
      </div>
      {msg ? (
        <p className={`px-3 py-1.5 text-[11px] ${msg.kind === "ok" ? "text-[#1d8102]" : "text-[var(--aws-error)]"}`}>{msg.text}</p>
      ) : null}
    </div>
  );
}
