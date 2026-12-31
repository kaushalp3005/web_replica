"use client";

// Boxes printing tab, packing (FG) cards of a customer with a carton sticker
// format (DMart, Del Monte, Apollo, Trent, the co-packed brands, More, Handful of
// Health, MedPlus, Scootsy) or of an article with an own-label / bulk row: print
// one sticker per shipper carton (101.6 mm square; 101.6 x 50.8 mm for Apollo and
// the 4 x 2 in stickers; 101.6 x 170 mm for Noice), each with its own QR.
//
// The article's sticker data (name as printed, MRP, packets per carton, shelf
// life, importer / EAN) comes from the carton label master (Production →
// Carton Labels); the operator types the batch number, picks the packing date
// and the packets in the carton, and says how many cartons. Use-by is worked
// out from the packing date.
//
// Print makes one box per carton on this card first (sfg_box item_type 'fg',
// numbered from the card's box counter), then prints a sticker per box — the
// QR is the box id, so the carton can be scanned like any other box. The
// cartons already printed are listed underneath, each with a reprint that
// prints the same sticker again without making a new box.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchCartonLabelForJobCard, LABEL_FORMAT_NAME, listCartons, mintCartons,
  type CartonBox, type JobCardCartonLabel,
} from "@/lib/carton-labels";
import { useHasPermission } from "@/lib/user";
import { cartonSticker, expiryYmd, fmtDmy, istTodayYmd, money, netLine, stickerHeightMm, STICKER_MM } from "./cartonLabel";

const input =
  "w-full h-8 max-sm:h-10 px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none " +
  "focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] disabled:bg-[var(--surface-disabled)]";
const fieldLabel = "flex flex-col gap-1 text-[11px] font-semibold text-[var(--text-secondary)]";
const btn =
  "h-8 max-sm:h-10 px-4 rounded-[2px] text-[13px] font-semibold border bg-[var(--aws-orange)] " +
  "border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white " +
  "disabled:opacity-50 disabled:cursor-not-allowed";
const smallBtn =
  "h-7 max-sm:h-9 px-2 text-[12px] rounded-[2px] border border-[var(--aws-border-strong)] bg-white " +
  "hover:border-[var(--aws-navy)] disabled:opacity-50 disabled:cursor-not-allowed";
const SHOWN = 20;

export function CartonStickerPanel({ jobCardId, known = true, held = false }: {
  jobCardId: number;
  /** The order was made against a projection and has no SO yet: new
   *  carton stickers wait for Link SO (the server 409s them). */
  held?: boolean;
  /** The card's customer has a sticker format of its own. When false the panel
   *  shows only once the server has found an own-label row for the article. */
  known?: boolean;
}) {
  const canOpenMaster = useHasPermission("production", "carton_labels", null, "view");
  const canPrint = useHasPermission("production", "job_cards", "box_printing", "create");
  const [data, setData] = useState<JobCardCartonLabel | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [printed, setPrinted] = useState<CartonBox[] | null>(null);
  const [printedErr, setPrintedErr] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [batchNo, setBatchNo] = useState("");
  const [packingYmd, setPackingYmd] = useState(() => istTodayYmd());
  const [packets, setPackets] = useState("");
  const [cartons, setCartons] = useState("1");
  const [poNumber, setPoNumber] = useState("");
  const [printing, setPrinting] = useState(false);
  const [reprinting, setReprinting] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadPrinted = useCallback(async () => {
    try {
      setPrinted(await listCartons(jobCardId));
      setPrintedErr(null);
    } catch (e) {
      // Say why (an older migration 143, a database that is out of
      // connections…) rather than show an empty list.
      setPrinted([]);
      setPrintedErr(e instanceof Error ? e.message : "Could not load the printed cartons.");
    }
  }, [jobCardId]);

  const load = useCallback(async () => {
    setLoadErr(null);
    try {
      const d = await fetchCartonLabelForJobCard(jobCardId);
      setData(d);
      if (d.label) {
        setPackets((p) => p || String(d.label!.packets_per_carton));
        void loadPrinted();
      }
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : "Could not load this card's carton sticker.");
    }
  }, [jobCardId, loadPrinted]);

  useEffect(() => {
    queueMicrotask(() => { void load(); });
  }, [load]);

  const label = data?.label ?? null;
  const packetsN = Number(packets);
  const packetsOk = Number.isInteger(packetsN) && packetsN >= 1 && packetsN <= 1000;
  const useBy = label ? fmtDmy(expiryYmd(packingYmd, label.shelf_life_months)) : "";
  const preview = useMemo(() => {
    if (!label || !packetsOk) return null;
    return {
      net: netLine(label.label_format, label.pack_size_g, packetsN),
      mrp: (label.label_format === "dmart_brand" || label.label_format === "trent_mrp") && label.mrp != null
        ? `₹ ${money(label.mrp)} each × ${packetsN} = ₹ ${money(label.mrp * packetsN)}`
        : null,
    };
  }, [label, packetsN, packetsOk]);

  // A customer with no sticker format: nothing to show on this card — nor
  // while loading (or if the read fails) for a customer not known to have one.
  if (data && data.reason === "no_format_for_customer") return null;
  if (!known && !data) return null;
  const printsMrp = label?.label_format === "dmart_brand" || label?.label_format === "trent_mrp";
  const isNoice = label?.label_format === "noice";

  async function print() {
    if (!label) return;
    setMsg(null);
    const count = Number(cartons);
    try {
      if (!Number.isInteger(count) || count < 1 || count > 500) {
        throw new Error("Cartons to print must be a whole number from 1 to 500.");
      }
      // Check what the sticker needs BEFORE any box is made.
      cartonSticker(label, { batchNo, packingYmd, packets: packetsN, poNumber });
      if (isNoice && !poNumber.trim()) throw new Error("Type the PO number — the Noice label prints it.");
    } catch (e) {
      setMsg({ kind: "err", text: e instanceof Error ? e.message : "Check the form." });
      return;
    }
    setPrinting(true);
    let made: Awaited<ReturnType<typeof mintCartons>> | null = null;
    try {
      made = await mintCartons(jobCardId, { count, packets: packetsN, batch_no: batchNo, packed_on: packingYmd });
      const { printCartonStickers } = await import("./_cartonLabelPrint");
      await printCartonStickers(made.label, made.cartons.map((c) => ({
        batchNo: made!.batch_no, packingYmd: made!.packed_on, packets: made!.packets, boxId: c.box_id, poNumber,
      })));
      const nos = made.cartons.map((c) => c.carton_no).filter((n): n is number => n != null);
      const range = nos.length ? ` (Box ${nos[0]}${nos.length > 1 ? `–${nos[nos.length - 1]}` : ""})` : "";
      setMsg({ kind: "ok", text: `Sent ${made.cartons.length} carton sticker${made.cartons.length === 1 ? "" : "s"} to the printer${range}.` });
    } catch (e) {
      const why = e instanceof Error ? e.message : "Could not print the stickers.";
      setMsg({
        kind: "err",
        text: made
          ? `${made.cartons.length} carton${made.cartons.length === 1 ? " was" : "s were"} made but didn't print (${why}). Reprint them from the list below.`
          : why,
      });
    } finally {
      setPrinting(false);
      if (made) void loadPrinted();
    }
  }

  async function reprint(c: CartonBox) {
    if (!label) return;
    setMsg(null);
    // The PO number is not kept with the box: a Noice reprint prints the one in the form.
    if (isNoice && !poNumber.trim()) {
      setMsg({ kind: "err", text: "Type the PO number above first — the Noice label prints it." });
      return;
    }
    setReprinting(c.box_id);
    try {
      const { printCartonStickers } = await import("./_cartonLabelPrint");
      await printCartonStickers(label, [{
        batchNo: c.batch_code ?? "", packingYmd: c.packed_on ?? "", packets: Number(c.units), boxId: c.box_id, poNumber,
      }]);
      setMsg({ kind: "ok", text: `Sent ${c.box_id} to the printer again.` });
    } catch (e) {
      setMsg({ kind: "err", text: e instanceof Error ? e.message : "Could not reprint the sticker." });
    } finally {
      setReprinting(null);
    }
  }

  const list = printed ?? [];
  const size = `${STICKER_MM} × ${label ? stickerHeightMm(label.label_format) : STICKER_MM} mm`;
  const shown = showAll ? list : list.slice(0, SHOWN);

  return (
    <div className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] p-3 sm:p-4 lg:p-5 mb-4 overflow-x-clip">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-[14px] font-bold text-[var(--text-primary)]">
          Carton stickers{data?.customer_label ? ` — ${data.customer_label}` : ""}
        </h3>
        <span className="text-[11px] text-[var(--text-muted)]">{size}, one per carton, each with its own QR</span>
      </div>

      {loadErr ? (
        <p className="text-[12px] text-[var(--aws-error)]">
          {loadErr}{" "}
          <button type="button" className="underline" onClick={() => void load()}>Retry</button>
        </p>
      ) : !data ? (
        <p className="text-[12px] italic text-[var(--text-muted)]">Loading…</p>
      ) : data.reason === "master_not_installed" ? (
        <p className="text-[13px] text-[var(--text-primary)]">
          Carton stickers aren&apos;t set up on this server&apos;s database yet — migrations 143, 144 and 152 (carton label master) have to be run first.
        </p>
      ) : !label ? (
        <p className="text-[13px] text-[var(--text-primary)]">
          No carton sticker is set up for <span className="font-semibold">{data.fg_sku_name || "this article"}</span>.{" "}
          {canOpenMaster ? (
            <>Add it in <Link className="underline" href="/modules/production/carton-labels">Production → Carton Labels</Link>.</>
          ) : (
            <>Ask whoever looks after Production → Carton Labels to add it (MRP, packets per carton, shelf life).</>
          )}
        </p>
      ) : (
        <>
          <div className="mb-3 rounded-[2px] bg-[var(--surface-subtle,#f7f7f7)] border border-[var(--aws-border)] px-3 py-2 text-[12px] text-[var(--text-primary)]">
            <div className="font-semibold break-words">{label.name_on_label}</div>
            <div className="text-[var(--text-secondary)] mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5">
              <span>{LABEL_FORMAT_NAME[label.label_format]}</span>
              {printsMrp && label.mrp != null ? <span>MRP ₹ {money(label.mrp)}</span> : null}
              {label.article_no ? <span>Article {label.article_no}</span> : null}
              {label.ean_code ? <span>EAN {label.ean_code}</span> : null}
              <span>Shelf life {label.shelf_life_months} months</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className={fieldLabel}>
              Batch no. (as printed)
              <input className={input} value={batchNo} maxLength={40} autoComplete="off"
                placeholder="e.g. B SB28K60150" onChange={(e) => setBatchNo(e.target.value)} />
            </label>
            <label className={fieldLabel}>
              Packing date
              <input className={input} type="date" value={packingYmd} onChange={(e) => setPackingYmd(e.target.value)} />
            </label>
            <label className={fieldLabel}>
              Packets in each carton
              <input className={`${input} no-spinner`} type="number" inputMode="numeric" min={1} max={1000} step={1}
                value={packets} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setPackets(e.target.value)} />
            </label>
            <label className={fieldLabel}>
              Cartons to print
              <input className={`${input} no-spinner`} type="number" inputMode="numeric" min={1} max={500} step={1}
                value={cartons} onWheel={(e) => e.currentTarget.blur()} onChange={(e) => setCartons(e.target.value)} />
            </label>
            {isNoice ? (
              <label className={fieldLabel}>
                PO number (as printed)
                <input className={input} value={poNumber} maxLength={30} autoComplete="off"
                  placeholder="e.g. CADPO240208" onChange={(e) => setPoNumber(e.target.value)} />
              </label>
            ) : null}
          </div>

          <dl className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1 text-[12px]">
            <div><dt className="inline text-[var(--text-secondary)]">Use by: </dt><dd className="inline font-semibold">{useBy || "—"}</dd></div>
            <div className="break-words"><dt className="inline text-[var(--text-secondary)]">Net: </dt><dd className="inline font-semibold">{preview?.net ?? "—"}</dd></div>
            {printsMrp ? (
              <div className="break-words"><dt className="inline text-[var(--text-secondary)]">MRP: </dt><dd className="inline font-semibold">{preview?.mrp ?? (label.mrp == null ? "not set — prints without it" : "—")}</dd></div>
            ) : null}
          </dl>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className={btn} disabled={printing || !canPrint || held} onClick={() => void print()}
              title={held ? "Link this order to an SO on SO Creation first" : canPrint ? undefined : "You need the Boxes printing create permission"}>
              {printing ? "Preparing…" : "Print carton stickers"}
            </button>
            {packetsOk && label.packets_per_carton !== packetsN ? (
              <span className="text-[12px] text-[var(--text-secondary)]">
                Part carton: {packetsN} of the usual {label.packets_per_carton} packets.
              </span>
            ) : null}
          </div>
          {msg ? (
            <p className={`mt-2 text-[12px] ${msg.kind === "ok" ? "text-[var(--text-success)]" : "text-[var(--aws-error)]"}`}>{msg.text}</p>
          ) : null}
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            Each carton is saved to this job card as a box when its sticker prints; its QR is that box. Set the printer&apos;s
            label stock to {size} and print at 100% scale.
          </p>

          <div className="mt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
              <h4 className="text-[13px] font-semibold text-[var(--text-primary)]">
                Printed cartons{printed ? ` (${list.length}${list.length >= 500 ? "+" : ""})` : ""}
              </h4>
              {list.length > SHOWN ? (
                <button type="button" className="text-[12px] underline" onClick={() => setShowAll((v) => !v)}>
                  {showAll ? `Show the latest ${SHOWN}` : `Show all ${list.length}`}
                </button>
              ) : null}
            </div>
            {printedErr ? (
              <p className="text-[12px] text-[var(--aws-error)]">
                {printedErr}{" "}
                <button type="button" className="underline" onClick={() => void loadPrinted()}>Retry</button>
              </p>
            ) : printed === null ? (
              <p className="text-[12px] italic text-[var(--text-muted)]">Loading…</p>
            ) : list.length === 0 ? (
              <p className="text-[12px] italic text-[var(--text-muted)]">None yet.</p>
            ) : (
              <ul className="divide-y divide-[var(--aws-border)] border border-[var(--aws-border)] rounded-[2px]">
                {shown.map((c) => (
                  <li key={c.box_id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-[var(--text-primary)] break-all">{c.box_id}</span>
                      <span className="ml-2 text-[var(--text-secondary)]">
                        {c.batch_code ?? "—"} · {c.units ?? "—"} packets · packed {c.packed_on ? fmtDmy(c.packed_on) : "—"}
                      </span>
                    </div>
                    <button type="button" className={smallBtn} disabled={reprinting != null}
                      onClick={() => void reprint(c)} aria-label={`Reprint ${c.box_id}`}>
                      {reprinting === c.box_id ? "Printing…" : "Reprint"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
