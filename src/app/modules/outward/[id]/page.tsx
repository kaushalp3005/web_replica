"use client";

// One outward: its invoice and transport details, the box scanner, and the
// boxes saved against the invoice.
//
// The camera opens as soon as the page does (it is where New outward lands
// after saving). The scanner is the shared QrScanBox the job card's scanner was
// extracted into, and a sticker is read the same way (lib/box-scan parseBoxQr:
// a bare box id such as 76969502-1, or a warehouse label's {"tx","bi"}).
//
// Each scan: the box id is looked up in sfg_box (GET …/box-lookup). A box that
// is found opens the gross weight prompt, showing the article details; the
// prompt shows net = gross − empty carton weight as the operator types, and
// Save stores the box against the invoice (POST …/boxes — the server works the
// net out again from the outward's own empty carton weight). Scans are ignored
// while the prompt is open, so a second sticker in view cannot replace the box
// being weighed.
//
// ✕ takes a box off the outward only: the box itself is untouched in sfg_box,
// so scanning its sticker saves it again.
//
// Print DC prints the delivery challan and gate pass (dc/[id]) in the inter-unit
// transfer's format. A transfer goes to one of our own sites; an outward goes to
// a customer, so Print DC first asks for the customer's name and address and for
// the site the goods leave from, and saves them on the outward (PUT …/dc). They
// come back filled in on a reprint, to be checked or corrected before printing.

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { QrScanBox } from "@/components/QrScanBox";
import { useMe, useRequireAuth, useRequireModuleAccess, useHasPermission } from "@/lib/user";
import { parseBoxQr } from "@/lib/box-scan";
import {
  getOutward, lookupOutwardBox, OutwardApiError, removeOutwardBox, saveOutwardBox, saveOutwardDc,
  type OutwardBox, type OutwardDc, type OutwardDetail, type ScannedBox,
} from "@/lib/outward";
import {
  checkDcForm, checkGross, formatKg, MAX_CUSTOMER_ADDRESS, MAX_CUSTOMER_NAME, type DcFormInput,
} from "@/lib/outward-rules";
import { canonicalSite, displaySite, siteAddress, TO_SITES } from "@/lib/sites";
import { OutwardChrome, formatWhen, PLAIN_BTN, PRIMARY_BTN } from "../_chrome";

const NOTICE_MS = 4000;

type Notice = { kind: "ok" | "warn" | "err"; text: string } | null;

const NOTICE_STYLE: Record<"ok" | "warn" | "err", string> = {
  ok: "border-[#1d8102] bg-[#f2f8f0] text-[#1d8102]",
  warn: "border-[#b7791f] bg-[#fdf8ec] text-[#8a5a00]",
  err: "border-[var(--aws-error)] bg-[#fdf3f1] text-[var(--aws-error)]",
};

const TYPE_LABEL: Record<string, string> = { fg: "FG carton", sfg: "SFG / WIP box", rm: "RM box" };

// The site last printed from on this device: the next outward's Print DC starts
// with it, since a gate sends out from the same site all day.
const FROM_SITE_KEY = "outward.dc.fromSite";

/** `raw` as one of the sites goods can leave from, or "" when it is not one. */
function fromSiteOption(raw: string | null | undefined): string {
  const site = canonicalSite(raw);
  return TO_SITES.includes(site) ? site : "";
}

function lastFromSite(): string {
  try {
    return fromSiteOption(window.localStorage.getItem(FROM_SITE_KEY));
  } catch {
    return ""; // storage blocked: the operator picks the site
  }
}

function message(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-muted)]">{label}</dt>
      <dd className="text-[13px] text-[var(--text-primary)] break-words">{value || "—"}</dd>
    </div>
  );
}

export default function OutwardDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const outwardId = Number(params.id);
  const validId = Number.isInteger(outwardId) && outwardId > 0;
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

  const [outward, setOutward] = useState<OutwardDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  // The box waiting for its gross weight.
  const [prompt, setPrompt] = useState<ScannedBox | null>(null);
  const [lookingUp, setLookingUp] = useState<string | null>(null);
  const [typedCode, setTypedCode] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [showDc, setShowDc] = useState(false);
  // True from a scan until its prompt is closed: further scans are ignored.
  const busyRef = useRef(false);
  const noticeTimer = useRef<number | null>(null);

  const flash = useCallback((n: { kind: "ok" | "warn" | "err"; text: string }) => {
    setNotice(n);
    if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current);
    // A refusal stays until the next scan; a success clears itself.
    noticeTimer.current = n.kind === "ok" ? window.setTimeout(() => setNotice(null), NOTICE_MS) : null;
  }, []);
  useEffect(() => () => { if (noticeTimer.current != null) window.clearTimeout(noticeTimer.current); }, []);

  const load = useCallback(async () => {
    try {
      setOutward(await getOutward(outwardId));
      setLoadError(null);
    } catch (e) {
      setLoadError(message(e, "Couldn't load the outward."));
    }
  }, [outwardId]);

  useEffect(() => {
    if (!authed || !scopeOk || !validId || !canView) return;
    queueMicrotask(() => { void load(); });
  }, [authed, scopeOk, validId, canView, load]);

  // A scanned (or typed) sticker: find the box, then ask for its gross weight.
  const handleScan = useCallback((value: string) => {
    if (busyRef.current) return;
    const { code } = parseBoxQr(value);
    if (!code) return;
    busyRef.current = true;
    setLookingUp(code);
    setNotice(null);
    void (async () => {
      try {
        const found = await lookupOutwardBox(outwardId, code);
        setPrompt(found.box); // busyRef stays set until the prompt closes
      } catch (e) {
        const dup = e instanceof OutwardApiError && e.code === "duplicate_box";
        flash({ kind: dup ? "warn" : "err", text: message(e, `Couldn't look up box ${code}.`) });
        busyRef.current = false;
      } finally {
        setLookingUp(null);
      }
    })();
  }, [outwardId, flash]);

  const closePrompt = useCallback(() => {
    setPrompt(null);
    busyRef.current = false;
  }, []);

  const onSaved = useCallback((box: OutwardBox, totals: OutwardDetail["totals"]) => {
    setOutward((o) => (o ? { ...o, boxes: [box, ...o.boxes.filter((b) => b.carton_id !== box.carton_id)], totals } : o));
    flash({ kind: "ok", text: `Saved box ${box.carton_id} · net ${formatKg(box.net_weight)} kg` });
    closePrompt();
  }, [flash, closePrompt]);

  // Print DC. Scans are ignored while its dialog is open, as with the weight prompt.
  const openDc = useCallback(() => {
    if (busyRef.current) return; // a scan is being looked up
    busyRef.current = true;
    setNotice(null);
    setShowDc(true);
  }, []);

  const closeDc = useCallback(() => {
    setShowDc(false);
    busyRef.current = false;
  }, []);

  const openDcPrint = useCallback(() => {
    router.push(`/modules/outward/dc/${outwardId}`);
  }, [router, outwardId]);

  const onDcSaved = useCallback((dc: OutwardDc) => {
    setOutward((o) => (o ? { ...o, ...dc } : o));
    openDcPrint(); // the dialog stays up, saying so, until the print page opens
  }, [openDcPrint]);

  const remove = useCallback(async (cartonId: string) => {
    if (!window.confirm(`Remove box ${cartonId} from this outward?\n\nThe box itself isn't deleted — scanning its sticker saves it again.`)) return;
    setRemoving(cartonId);
    try {
      const done = await removeOutwardBox(outwardId, cartonId);
      setOutward((o) => (o ? { ...o, boxes: o.boxes.filter((b) => b.carton_id !== cartonId), totals: done.totals } : o));
      flash({ kind: "ok", text: `Removed box ${cartonId}` });
    } catch (e) {
      flash({ kind: "err", text: message(e, `Couldn't remove box ${cartonId}.`) });
      void load();
    } finally {
      setRemoving(null);
    }
  }, [outwardId, flash, load]);

  if (!validId) {
    return (
      <OutwardChrome title="Not found">
        <section className="bg-white border border-[var(--aws-border)] rounded-md p-6 text-[13px] text-[var(--text-secondary)]">
          This is not an outward number.
        </section>
      </OutwardChrome>
    );
  }

  if (noAccess) {
    return (
      <OutwardChrome title={`#${outwardId}`}>
        <section className="bg-white border border-[var(--aws-border)] rounded-md p-6 text-[13px] text-[var(--text-secondary)]">
          You don&rsquo;t have access to the Outward module. Ask an administrator to give you the outward role, or
          switch to a different account.
        </section>
      </OutwardChrome>
    );
  }

  return (
    <OutwardChrome title={outward ? outward.invoice_number : `#${outwardId}`}>
      {loadError ? (
        <div role="alert" className={`mb-3 border text-[13px] rounded-[2px] px-3 py-2 flex items-center justify-between gap-3 ${NOTICE_STYLE.err}`}>
          <span>{loadError}</span>
          <button type="button" className="underline font-semibold" onClick={() => void load()}>Try again</button>
        </div>
      ) : null}

      {!outward ? (
        loadError ? null : <p className="text-[13px] text-[var(--text-muted)]">Loading…</p>
      ) : (
        <>
          <section className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] p-4 mb-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h1 className="text-[20px] leading-[26px] font-semibold text-[var(--text-primary)]">
                Invoice {outward.invoice_number}
              </h1>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[12px] text-[var(--text-muted)]">
                  Outward #{outward.outward_id} · opened {formatWhen(outward.created_at)} by {outward.created_by}
                </span>
                {/* Someone who can only view prints a challan whose customer is
                    already saved; entering the customer needs create. */}
                {canCreate || outward.customer_name ? (
                  <button
                    type="button"
                    className={PLAIN_BTN}
                    onClick={canCreate ? openDc : openDcPrint}
                    disabled={outward.boxes.length === 0}
                    title={outward.boxes.length === 0
                      ? "Scan a box first: the delivery challan lists the boxes."
                      : "Print the delivery challan and gate pass"}
                  >
                    Print DC
                  </button>
                ) : null}
              </div>
            </div>
            <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-3">
              <Detail label="Vehicle" value={outward.vehicle_number} />
              <Detail label="Transporter" value={outward.transporter_name} />
              <Detail label="Driver" value={outward.driver_name} />
              <Detail label="Driver phone" value={outward.driver_phone} />
              <Detail label="LR number" value={outward.lr_number} />
              <Detail label="Empty carton" value={`${formatKg(outward.empty_carton_weight)} kg`} />
            </dl>
            {outward.customer_name ? (
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 mt-3 pt-3 border-t border-[var(--surface-divider)]">
                <Detail
                  label="Customer"
                  value={(
                    <>
                      {outward.customer_name}
                      <span className="block text-[12px] text-[var(--text-secondary)] whitespace-pre-line">
                        {outward.customer_address}
                      </span>
                    </>
                  )}
                />
                <Detail label="Sent from" value={displaySite(outward.from_site)} />
              </dl>
            ) : null}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] gap-4 items-start">
            {canCreate ? (
              <div>
                <QrScanBox
                  title="Scan box QR"
                  idleHint="Start the camera and centre the box sticker's QR inside the box."
                  autoStart
                  onResult={handleScan}
                />
                <form
                  className="mt-3 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!typedCode.trim()) return;
                    handleScan(typedCode);
                    setTypedCode("");
                  }}
                >
                  <input
                    className="form-input"
                    placeholder="Or type the box id, e.g. 76969502-1"
                    value={typedCode}
                    onChange={(e) => setTypedCode(e.target.value)}
                    aria-label="Box id"
                  />
                  <button type="submit" className={PLAIN_BTN} disabled={!typedCode.trim() || lookingUp !== null}>Find</button>
                </form>
                {lookingUp ? (
                  <p className="mt-2 text-[12px] text-[var(--text-secondary)]">Looking up box {lookingUp}…</p>
                ) : null}
                {notice ? (
                  <div role={notice.kind === "ok" ? "status" : "alert"} className={`mt-3 border text-[13px] rounded-[2px] px-3 py-2 ${NOTICE_STYLE[notice.kind]}`}>
                    {notice.text}
                  </div>
                ) : null}
              </div>
            ) : (
              <section className="bg-white border border-[var(--aws-border)] rounded-md p-4 text-[13px] text-[var(--text-secondary)]">
                You can see this outward but not scan boxes into it. Ask an administrator for the Outward create permission.
              </section>
            )}

            <section className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[var(--surface-divider)]">
                <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Boxes on this invoice</h2>
                <div className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                  <strong className="text-[var(--text-primary)]">{outward.totals.boxes}</strong> boxes
                  {" · "}gross <strong className="text-[var(--text-primary)]">{formatKg(outward.totals.gross_weight)}</strong> kg
                  {" · "}net <strong className="text-[var(--text-primary)]">{formatKg(outward.totals.net_weight)}</strong> kg
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="bg-[var(--surface-subtle)] text-[var(--text-secondary)] text-[12px]">
                    <tr>
                      <th className="text-left font-semibold px-3 py-2">Box id</th>
                      <th className="text-left font-semibold px-3 py-2">Article</th>
                      <th className="text-left font-semibold px-3 py-2">Batch</th>
                      <th className="text-right font-semibold px-3 py-2">Gross (kg)</th>
                      <th className="text-right font-semibold px-3 py-2">Net (kg)</th>
                      <th className="text-left font-semibold px-3 py-2">Scanned</th>
                      {canCreate ? <th className="px-3 py-2"><span className="sr-only">Remove</span></th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {outward.boxes.map((b) => (
                      <tr key={b.carton_id} className="border-t border-[var(--surface-divider)] align-top">
                        <td className="px-3 py-2 font-mono text-[12px] whitespace-nowrap">{b.carton_id}</td>
                        <td className="px-3 py-2">
                          {b.article}
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {[b.item_type ? (TYPE_LABEL[b.item_type] ?? b.item_type) : null, b.job_card_number,
                              b.units != null ? `${b.units} units` : null].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{b.batch_code ?? "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatKg(b.gross_weight)}</td>
                        <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatKg(b.net_weight)}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-[var(--text-secondary)]">
                          {formatWhen(b.scanned_at)}
                          <div className="text-[11px] text-[var(--text-muted)]">{b.scanned_by}</div>
                        </td>
                        {canCreate ? (
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => void remove(b.carton_id)}
                              disabled={removing === b.carton_id}
                              aria-label={`Remove box ${b.carton_id}`}
                              title="Remove from this outward"
                              className="h-7 w-7 rounded-[2px] border border-[var(--aws-border-strong)] text-[var(--text-secondary)] hover:border-[var(--aws-error)] hover:text-[var(--aws-error)] disabled:opacity-50"
                            >
                              ✕
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                    {outward.boxes.length === 0 ? (
                      <tr>
                        <td colSpan={canCreate ? 7 : 6} className="px-3 py-8 text-center text-[var(--text-muted)]">
                          {canCreate ? "No boxes yet. Scan a box sticker to add it." : "No boxes yet."}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {prompt ? (
            <GrossWeightDialog
              outwardId={outward.outward_id}
              box={prompt}
              emptyCartonWeight={outward.empty_carton_weight}
              onCancel={closePrompt}
              onSaved={onSaved}
              onGone={(text) => { flash({ kind: "warn", text }); closePrompt(); }}
            />
          ) : null}

          {showDc ? <DcDialog outward={outward} onCancel={closeDc} onSaved={onDcSaved} /> : null}
        </>
      )}
    </OutwardChrome>
  );
}

// ── Gross weight prompt ─────────────────────────────────────────────────────

function GrossWeightDialog({ outwardId, box, emptyCartonWeight, onCancel, onSaved, onGone }: {
  outwardId: number;
  box: ScannedBox;
  emptyCartonWeight: number;
  onCancel: () => void;
  onSaved: (box: OutwardBox, totals: OutwardDetail["totals"]) => void;
  /** The box was saved by someone else while the prompt was open. */
  onGone: (message: string) => void;
}) {
  const [grossText, setGrossText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const checked = checkGross(grossText, emptyCartonWeight);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, saving]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!checked.ok) { setError(checked.message); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveOutwardBox(outwardId, box.carton_id, checked.gross);
      onSaved(saved.box, saved.totals);
    } catch (err) {
      if (err instanceof OutwardApiError && err.code === "duplicate_box") {
        onGone(err.message);
        return;
      }
      setError(message(err, `Couldn't save box ${box.carton_id}.`));
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-start sm:items-center justify-center p-3 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="gross-title">
      <form onSubmit={submit} noValidate className="bg-white rounded-md shadow-xl w-full max-w-[480px] p-4 sm:p-5">
        <h2 id="gross-title" className="text-[16px] font-semibold text-[var(--text-primary)]">
          Box <span className="font-mono">{box.carton_id}</span>
        </h2>
        <p className="text-[14px] text-[var(--text-primary)] mt-1">{box.article}</p>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 mt-3 mb-4">
          <Detail label="Type" value={box.item_type ? (TYPE_LABEL[box.item_type] ?? box.item_type) : null} />
          <Detail label="Batch" value={box.batch_code} />
          <Detail label="Job card" value={box.job_card_number} />
          <Detail label="Units" value={box.units != null ? String(box.units) : null} />
          <Detail label="Label net" value={box.label_net_weight != null ? `${formatKg(box.label_net_weight)} kg` : null} />
          <Detail label="Label gross" value={box.label_gross_weight != null ? `${formatKg(box.label_gross_weight)} kg` : null} />
        </dl>

        <label className="block">
          <span className="block text-[12px] font-semibold text-[var(--text-secondary)] mb-1">
            Gross weight (kg) <span className="text-[var(--aws-error)]">*</span>
          </span>
          <input
            className="form-input no-spinner !h-11 !text-[18px]"
            inputMode="decimal"
            autoFocus
            value={grossText}
            onChange={(e) => { setGrossText(e.target.value); setError(null); }}
          />
        </label>

        <div className="mt-3 rounded-[2px] bg-[var(--surface-subtle)] border border-[var(--surface-divider)] px-3 py-2 text-[13px] tabular-nums">
          <div className="flex justify-between text-[var(--text-secondary)]">
            <span>Gross</span><span>{checked.ok ? formatKg(checked.gross) : "—"} kg</span>
          </div>
          <div className="flex justify-between text-[var(--text-secondary)]">
            <span>− Empty carton</span><span>{formatKg(emptyCartonWeight)} kg</span>
          </div>
          <div className="flex justify-between font-semibold text-[var(--text-primary)] border-t border-[var(--surface-divider)] mt-1 pt-1">
            <span>Net weight</span><span>{checked.ok ? formatKg(checked.net) : "—"} kg</span>
          </div>
        </div>

        {error ? (
          <div role="alert" className={`mt-3 border text-[13px] rounded-[2px] px-3 py-2 ${NOTICE_STYLE.err}`}>{error}</div>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={PLAIN_BTN} onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="submit" className={PRIMARY_BTN} disabled={saving}>{saving ? "Saving…" : "Save box"}</button>
        </div>
      </form>
    </div>
  );
}

// ── Print DC: the customer and the site ─────────────────────────────────────

function DcField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[12px] font-semibold text-[var(--text-secondary)] mb-1">
        {label} <span className="text-[var(--aws-error)]">*</span>
      </span>
      {children}
    </label>
  );
}

function DcDialog({ outward, onCancel, onSaved }: {
  outward: OutwardDetail;
  onCancel: () => void;
  /** Saved: the caller opens the print page. */
  onSaved: (dc: OutwardDc) => void;
}) {
  // What was saved before, to check or correct; a first print starts with the
  // site this device last printed from.
  const [form, setForm] = useState<DcFormInput>(() => ({
    customerName: outward.customer_name ?? "",
    customerAddress: outward.customer_address ?? "",
    fromSite: fromSiteOption(outward.from_site) || lastFromSite(),
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: keyof DcFormInput) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      setError(null);
    };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !saving) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, saving]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const checked = checkDcForm(form);
    if (!checked.ok) { setError(checked.message); return; }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveOutwardDc(outward.outward_id, checked.body);
      try { window.localStorage.setItem(FROM_SITE_KEY, checked.body.from_site); } catch { /* not remembered */ }
      onSaved(saved); // leaves `saving` set: the print page is opening
    } catch (err) {
      setError(message(err, "Couldn't save the delivery challan details."));
      setSaving(false);
    }
  }

  const fromAddress = siteAddress(form.fromSite);

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-start sm:items-center justify-center p-3 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="dc-title">
      <form onSubmit={submit} noValidate className="bg-white rounded-md shadow-xl w-full max-w-[520px] p-4 sm:p-5">
        <h2 id="dc-title" className="text-[16px] font-semibold text-[var(--text-primary)]">Print delivery challan</h2>
        <p className="text-[12px] text-[var(--text-secondary)] mt-1 mb-4">
          Invoice {outward.invoice_number} · {outward.totals.boxes} boxes · net {formatKg(outward.totals.net_weight)} kg.
          The challan and gate pass are printed to the customer below.
        </p>

        <div className="grid grid-cols-1 gap-3">
          <DcField label="Customer name">
            <input className="form-input" autoFocus value={form.customerName} onChange={set("customerName")}
              maxLength={MAX_CUSTOMER_NAME} placeholder="As it should print on the challan" />
          </DcField>
          <DcField label="Customer address">
            <textarea className="form-input !h-auto !py-2 leading-[18px]" rows={4} value={form.customerAddress}
              onChange={set("customerAddress")} maxLength={MAX_CUSTOMER_ADDRESS}
              placeholder="Delivery address, with city and PIN code" />
          </DcField>
          <DcField label="Sent from">
            <select className="form-input" value={form.fromSite} onChange={set("fromSite")}>
              <option value="">Choose our site the goods leave from</option>
              {TO_SITES.map((site) => <option key={site} value={site}>{displaySite(site)}</option>)}
            </select>
          </DcField>
        </div>
        {form.fromSite ? (
          <p className="text-[12px] text-[var(--text-muted)] mt-1">
            {fromAddress || "No address on file for this site: the challan prints its name only."}
          </p>
        ) : null}

        {error ? (
          <div role="alert" className={`mt-3 border text-[13px] rounded-[2px] px-3 py-2 ${NOTICE_STYLE.err}`}>{error}</div>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={PLAIN_BTN} onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="submit" className={PRIMARY_BTN} disabled={saving}>{saving ? "Opening…" : "Save and print"}</button>
        </div>
      </form>
    </div>
  );
}
