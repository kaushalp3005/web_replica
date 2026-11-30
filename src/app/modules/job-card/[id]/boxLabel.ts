// What goes on the 101.6 mm (4 in) square box label printed from the job card's
// Boxes printing tab, and the label's HTML. No DOM and no imports, so node runs
// its tests directly (boxLabel.test.ts); _boxLabelPrint renders the QR and prints.
//
// The label follows the box's customer and article:
//   • DMart buys as "Avenue Supermarts Limited (<DC>)" — some 16 spellings, one
//     per distribution centre. Every one of them prints as DMart / Avenue
//     Supermarts Ltd, with the DC when the card makes boxes for that DC alone.
//     A merged process card (process_group_id) feeds several packaging cards,
//     each for its own DC, and only knows the first one, so its labels carry no DC.
//   • Any other customer prints under its own name.
//   • The article is the box's own (sfg_box.fg_sku_name, stamped when the box was
//     made), else the job card's. A DMart article code written into the name —
//     "Premia Trail Mix 100g (100005227)" — prints on its own line.
// The QR stays the bare box_id: that is what the SFG scan-in reads.

export const LABEL_MM = 101.6;

export type LabelCustomer = {
  kind: "dmart" | "other" | "none";
  /** "DMart", or the customer's own name. Empty when the card has no customer. */
  heading: string;
  /** "Avenue Supermarts Ltd" under DMart. */
  sub: string | null;
  /** DMart distribution centre, e.g. "Indore", "HYD". */
  dc: string | null;
};

const DMART = /avenue\s*super\s*marts?|\bd\s*-?\s*mart\b/i;

const squash = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** `sharedAcrossCards`: the card's output goes to several packaging cards (a
 *  merged process group), so its own customer's DC is not every box's DC. */
export function labelCustomer(name: string | null | undefined, sharedAcrossCards: boolean): LabelCustomer {
  const clean = squash(name);
  if (!clean) return { kind: "none", heading: "", sub: null, dc: null };
  if (!DMART.test(clean)) return { kind: "other", heading: clean, sub: null, dc: null };
  const inBrackets = clean.match(/\(([^)]*)\)/)?.[1] ?? "";
  const dc = squash(inBrackets.replace(/^\s*dc\b\.?/i, "")) || null;
  return { kind: "dmart", heading: "DMart", sub: "Avenue Supermarts Ltd", dc: sharedAcrossCards ? null : dc };
}

/** "Premia Trail Mix 100g (100005227)" → name + code; a name without a trailing
 *  bracketed number (6+ digits) comes back whole, with no code. */
export function splitArticle(article: string | null | undefined): { name: string; code: string | null } {
  const clean = squash(article);
  const m = clean.match(/^(.*?)\s*\((\d{6,})\)$/);
  return m && m[1] ? { name: m[1], code: m[2] } : { name: clean, code: null };
}

/** 10 → "10 kg", 10.6 → "10.6 kg", 10.125 → "10.125 kg"; blank stays null. */
export function fmtKg(v: number | string | null | undefined): string | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return `${Number(n.toFixed(3))} kg`;
}

/** An ISO timestamp as the India date, dd/mm/yy. */
export function istDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + 330 * 60_000).toISOString(); // UTC+05:30
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(2, 4)}`;
}

export type BoxLabelBox = {
  box_id: string;
  fg_sku_name?: string | null;
  sfg_code?: string | null;
  net_weight: number | string;
  gross_weight?: number | string | null;
  units?: number | null;
  batch_code?: string | null;
  created_at?: string | null;
};

export type BoxLabelContext = {
  customerName: string | null;
  /** The job card's article (fg_sku_name), for a box that has none stamped. */
  article: string | null;
  entity: string | null;
  jobCardId: number;
  soNumbers: string[];
  /** Merged process card: see labelCustomer. */
  sharedAcrossCards: boolean;
};

export type BoxLabel = {
  qr: string;
  customer: LabelCustomer;
  article: string;
  articleCode: string | null;
  contents: string | null;
  entity: string | null;
  boxNo: string;
  net: string | null;
  gross: string | null;
  count: string | null;
  batch: string | null;
  date: string | null;
  jobCard: string;
  so: string | null;
  boxId: string;
};

export function boxLabel(box: BoxLabelBox, ctx: BoxLabelContext): BoxLabel {
  const { name, code } = splitArticle(box.fg_sku_name || ctx.article);
  const contents = squash(box.sfg_code);
  const counter = parseInt(box.box_id.split("-")[1] ?? "", 10);
  const sos = ctx.soNumbers.map(squash).filter(Boolean);
  return {
    qr: box.box_id,
    customer: labelCustomer(ctx.customerName, ctx.sharedAcrossCards),
    article: name || "—",
    articleCode: code,
    // The SFG this box holds, when it says more than the article does.
    contents: contents && contents.toLowerCase() !== name.toLowerCase() ? contents : null,
    entity: squash(ctx.entity).toUpperCase() || null,
    boxNo: Number.isFinite(counter) ? String(counter) : "—",
    net: fmtKg(box.net_weight),
    gross: fmtKg(box.gross_weight),
    count: box.units == null ? null : String(box.units),
    batch: squash(box.batch_code) || null,
    date: istDate(box.created_at),
    jobCard: String(ctx.jobCardId),
    // One SO only: a merged card serves several, one per DC.
    so: sos.length === 1 ? sos[0] : null,
    boxId: box.box_id,
  };
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** One label's markup; `qrSvg` is the box id's QR as inline SVG. */
export function boxLabelHtml(l: BoxLabel, qrSvg: string): string {
  const row = (k: string, v: string | null) => (v ? `<div class="f"><span>${esc(k)}</span><b>${esc(v)}</b></div>` : "");
  const c = l.customer;
  const head =
    c.kind === "dmart"
      ? `<div class="cust dm">${esc(c.heading)}</div><div class="sub">${esc(c.sub ?? "")}${c.dc ? ` · DC ${esc(c.dc)}` : ""}</div>`
      : c.kind === "other"
        ? `<div class="cust">${esc(c.heading)}</div>`
        : `<div class="cust">—</div>`;
  return (
    `<div class="lbl">` +
    `<div class="hd"><div class="who">${head}</div>${l.entity ? `<div class="ent">${esc(l.entity)}</div>` : ""}</div>` +
    `<div class="art">${esc(l.article)}</div>` +
    (l.articleCode ? `<div class="code">Article code <b>${esc(l.articleCode)}</b></div>` : "") +
    (l.contents ? `<div class="cnt">Contents: ${esc(l.contents)}</div>` : "") +
    `<div class="mid"><div class="qr">${qrSvg}</div><div class="facts">` +
    `<div class="no">Box #${esc(l.boxNo)}</div>` +
    row("Net", l.net) + row("Gross", l.gross) + row("Count", l.count) +
    `</div></div>` +
    `<div class="ft">` +
    row("Batch", l.batch) + row("Date", l.date) + row("Job card", l.jobCard) + row("SO", l.so) +
    `</div>` +
    `<div class="bid">${esc(l.boxId)}</div>` +
    `</div>`
  );
}

/** The print document: one 101.6 mm square page per label. */
export function boxLabelDocument(labelsHtml: string): string {
  const mm = LABEL_MM;
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>Box labels</title><style>` +
    `@page{size:${mm}mm ${mm}mm;margin:0}` +
    `*{margin:0;padding:0;box-sizing:border-box}` +
    `html,body{background:#fff;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact;` +
    `font-family:Arial,Helvetica,sans-serif}` +
    `.lbl{width:${mm}mm;height:${mm}mm;padding:3.5mm 4mm;display:flex;flex-direction:column;overflow:hidden;` +
    `break-after:page;page-break-after:always;break-inside:avoid;page-break-inside:avoid;` +
    `contain:layout style paint;content-visibility:auto;contain-intrinsic-size:${mm}mm ${mm}mm}` +
    `.lbl:last-child{break-after:auto;page-break-after:auto}` +
    `.hd{display:flex;justify-content:space-between;align-items:flex-start;gap:3mm;` +
    `border-bottom:.6mm solid #000;padding-bottom:1.5mm}` +
    `.who{min-width:0}` +
    `.cust{font-size:13pt;font-weight:700;line-height:1.15;overflow:hidden;display:-webkit-box;` +
    `-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word}` +
    `.cust.dm{font-size:22pt;line-height:1;letter-spacing:.3px}` +
    `.sub{font-size:9.5pt;font-weight:600;margin-top:.8mm}` +
    `.ent{font-size:11pt;font-weight:700;border:.4mm solid #000;padding:.4mm 1.6mm;white-space:nowrap}` +
    `.art{font-size:14pt;font-weight:700;line-height:1.15;margin-top:2mm;overflow:hidden;display:-webkit-box;` +
    `-webkit-line-clamp:2;-webkit-box-orient:vertical;word-break:break-word}` +
    `.code{font-size:10pt;margin-top:.8mm}` +
    `.cnt{font-size:9.5pt;margin-top:.6mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}` +
    `.mid{flex:1;display:flex;align-items:center;gap:4mm;min-height:0;margin:1.5mm 0}` +
    `.qr{width:40mm;height:40mm;flex:none}.qr svg{width:100%;height:100%;display:block}` +
    `.facts{min-width:0;font-size:12pt;line-height:1.45}` +
    `.facts .no{font-size:16pt;font-weight:700;margin-bottom:1mm}` +
    `.f{display:flex;gap:1.5mm;white-space:nowrap;overflow:hidden}.f span{min-width:0}` +
    `.f b{overflow:hidden;text-overflow:ellipsis}` +
    `.ft{border-top:.4mm solid #000;padding-top:1.2mm;display:grid;grid-template-columns:1fr 1fr;` +
    `gap:.4mm 3mm;font-size:9.5pt;line-height:1.3}` +
    `.bid{font-family:Consolas,"Courier New",monospace;font-size:11pt;font-weight:700;margin-top:1mm;text-align:center}` +
    `</style></head><body>${labelsHtml}</body></html>`
  );
}
