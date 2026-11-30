// Customer carton stickers, printed from a job card's packaging (FG) card —
// one 101.6 mm x 101.6 mm (4 in x 4 in) sticker per shipper carton.
//
// What goes on them comes from the carton label master (Production → Carton
// Labels, migration 143) plus three things typed at print: the batch number,
// the packing date and the packets in the carton. Two layouts, both taken from
// Candor's BarTender files (Downloads\dmart labels, 30 Nov 2026):
//
//   dmart_brand  DMart's own brands (Healthy Choice, Premia), as DMart's
//                format DMART Label.pdf (30 Nov 2026), its sizes and positions:
//                BATCH NO / PACKAGING DATE / USE BY, the name, the MRP over two
//                lines ("M.R.P. ₹ (Inclusive of all taxes) =" / "₹ 80.00 Each x
//                50 packets = ₹ 4000.00"), "Net Weight : 100 g x 50 packets =
//                5 kg", Candor's packed-by block with DMart's phone and e-mail,
//                NON RETAIL CONTAINER. Regular weight, Swiss 721 / Arial.
//   imported     Imported dried fruit packed and marketed by Candor: same
//                positions as the BarTender original (101.5 x 102.6 mm) —
//                importer block with its FSSAI licence, origin, net quantity,
//                batch / dates, EAN-13, handling symbols. No MRP.
//
// Every carton is a box (sfg_box item_type 'fg', minted by the server when it
// prints) and its sticker carries that box id as a QR — bottom right beside the
// packed-by block on the DMart-brand layout (where DMart's sample has it), top
// left with the id under the name on the imported one (where the original's
// logo stood).
//
// Use-by = packing date + the article's shelf life in months − 1 day (Excel
// EDATE, month-end clamped), as the BarTender stickers print it:
// 28/11/2026 + 9 months → 27/08/2027.
//
// Pure: no DOM, no imports. Text that may be too long for its slot is squeezed
// horizontally (SVG textLength), as BarTender does; the caller supplies the
// `measure` function (a canvas in the browser) so this stays testable in node.

export const STICKER_MM = 101.6;

export type LabelFormat = "dmart_brand" | "imported";

/** The master row fields the sticker uses (lib/carton-labels CartonLabel). */
export type CartonLabelData = {
  label_format: LabelFormat;
  name_on_label: string;
  pack_size_g: number;
  packets_per_carton: number;
  mrp: number | null;
  shelf_life_months: number;
  importer_name: string | null;
  importer_address: string | null;
  importer_fssai: string | null;
  country_of_origin: string | null;
  ean_code: string | null;
};

/** Typed at print. packingYmd is the <input type="date"> value, YYYY-MM-DD.
 *  boxId is the carton's box (sfg_box 'fg') — its QR; absent only while the
 *  input is checked before the boxes are made. */
export type CartonPrintInput = { batchNo: string; packingYmd: string; packets: number; boxId?: string | null };

export type CartonSticker = {
  format: LabelFormat;
  /** The carton's box id: the QR payload (printed as text on the imported layout). */
  boxId: string | null;
  name: string;
  batchNo: string;
  packingDate: string;   // dd/mm/yyyy
  useBy: string;         // dd/mm/yyyy
  packSizeG: number;
  packets: number;
  netLine: string;
  mrpEach: string | null;   // "150.00"
  mrpTotal: string | null;  // "7500.00"
  importerName: string | null;
  importerAddress: string[];
  importerFssai: string | null;
  countryOfOrigin: string | null;
  ean: string | null;
};

/** Width of `text` in mm at font size `sizeMm`, bold or regular, in `family`
 *  (a CSS font-family list; the sticker's own when given). */
export type Measure = (text: string, sizeMm: number, bold: boolean, family?: string) => number;

/** Static artwork for the imported layout (cartonLabelArt.ts). */
export type StickerArt = { fssaiLogo: string; handlingIcons: string; stackingHeight: string };

// ── Fonts ────────────────────────────────────────────────────────────────────
/** The imported-fruit BarTender files print in Arial. */
export const ARIAL_FONT = "Arial, 'Liberation Sans', Helvetica, sans-serif";
/** DMart's format (DMART Label.pdf, 30 Nov 2026) is set in Swiss 721 BT Medium,
 *  a Helvetica design; a PC that has it prints in it, others in Arial — the same
 *  design with the same widths, made Medium-weight by a hairline outline
 *  (fauxMedium) since Arial has no Medium. */
export const DMART_FONT = "'Swiss721 Md BT', 'Swiss721 BT', 'Swiss 721 BT', Helvetica, Arial, 'Liberation Sans', sans-serif";
/** The family that makes the outline unnecessary when installed. */
export const DMART_MEDIUM_FAMILY = "Swiss721 Md BT";
/** Outline width as a fraction of the font size: Arial Regular → about Medium. */
const FAUX_MEDIUM = 0.02;

// ── Fixed text (Candor's packing unit and DMart's customer care) ─────────────
export const PACKER = {
  name: "Candor Foods Pvt.Ltd.",
  addressImported: ["A185, MIDC, TTC Industrial Area, Khairne", "Navi Mumbai, Thane, Maharashtra - 400709."],
  fssai: "11521998000014",
};
export const DMART_CARE = { email: "SUGGESTION@DMARTINDIA.COM", phone: "022-71230555" };
/** The packed-by block of DMart's format, line for line. */
export const DMART_PACKER_LINES = [
  "Packed By - Candor Foods Pvt. Ltd.",
  "Plot No. A-185, TTC Industrial Area,",
  "MIDC, Khairne,Navi Mumbai - 400709,",
  "Maharashtra.",
  `FSSAI Lic. No. ${PACKER.fssai}`,
  `Phone No. : ${DMART_CARE.phone}`,
  `Email ID : ${DMART_CARE.email}`,
];

// ── Dates ────────────────────────────────────────────────────────────────────
function parseYmd(ymd: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd ?? "").trim());
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
  return { y, m: mo, d };
}

function daysIn(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD → dd/mm/yyyy; "" when not a real date. */
export function fmtDmy(ymd: string): string {
  const p = parseYmd(ymd);
  return p ? `${pad2(p.d)}/${pad2(p.m)}/${p.y}` : "";
}

/** EDATE(packing, months) − 1 day, as YYYY-MM-DD; "" when packing is not a date. */
export function expiryYmd(packingYmd: string, months: number): string {
  const p = parseYmd(packingYmd);
  if (!p || !Number.isInteger(months) || months < 1) return "";
  const total = p.m - 1 + months;
  const y = p.y + Math.floor(total / 12);
  const m = (total % 12) + 1;
  const d = Math.min(p.d, daysIn(y, m));
  const t = new Date(Date.UTC(y, m - 1, d) - 86_400_000);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Today in India, YYYY-MM-DD — the packing date's default. */
export function istTodayYmd(now: Date = new Date()): string {
  const t = new Date(now.getTime() + 330 * 60_000);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

// ── Quantities and money ─────────────────────────────────────────────────────
/** 5 → "5", 2.4 → "2.4", 12.5 → "12.5": no trailing zeros. */
export function trimNum(v: number): string {
  if (!Number.isFinite(v)) return "";
  return String(Number(v.toFixed(3)));
}

/** "Net Weight :100 g x 50 packets = 5 kg" (DMart) / "NET QUANTITY : 24Nos. * 100g = 2.4kg". */
export function netLine(format: LabelFormat, packG: number, packets: number): string {
  // Whole grams first: 12.5 g x 3 is 37.5 g, and 0.0375 as a float rounds down.
  const kg = trimNum(Math.round(packG * packets) / 1000);
  return format === "dmart_brand"
    ? `Net Weight : ${trimNum(packG)} g x ${packets} packets = ${kg} kg`
    : `NET QUANTITY : ${packets}Nos. * ${trimNum(packG)}g = ${kg}kg`;
}

/** Two-decimal rupees with no grouping, as printed: 7500.00, 10250.00. */
export function money(v: number): string {
  return (Math.round(v * 100) / 100).toFixed(2);
}

// ── EAN-13 ───────────────────────────────────────────────────────────────────
const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const EAN_R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

export function ean13Valid(code: string | null | undefined): boolean {
  if (!/^\d{13}$/.test(code ?? "")) return false;
  const d = [...(code as string)].map(Number);
  const sum = d.slice(0, 12).reduce((s, v, i) => s + v * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === d[12];
}

/** The 95 modules ("1" = bar) of a valid EAN-13; throws on an invalid code. */
export function ean13Modules(code: string): string {
  if (!ean13Valid(code)) throw new Error(`Not a valid EAN-13: ${code}`);
  const d = [...code].map(Number);
  const parity = EAN_PARITY[d[0]];
  let left = "";
  for (let i = 0; i < 6; i++) left += (parity[i] === "L" ? EAN_L : EAN_G)[d[i + 1]];
  let right = "";
  for (let i = 7; i < 13; i++) right += EAN_R[d[i]];
  return `101${left}01010${right}101`;
}

/** Guard bars (start, centre, end) run longer than the data bars. */
function isGuard(i: number): boolean {
  return i < 3 || (i >= 45 && i < 50) || i >= 92;
}

/** SVG elements for the barcode + its digits, origin top-left of the bars. */
export function ean13Svg(code: string, x: number, y: number, moduleMm: number, barMm: number, guardMm: number, digitMm: number): string {
  const mods = ean13Modules(code);
  const parts: string[] = [];
  let i = 0;
  while (i < 95) {
    if (mods[i] !== "1") { i++; continue; }
    let j = i;
    while (j < 95 && mods[j] === "1" && isGuard(j) === isGuard(i)) j++;
    const h = isGuard(i) ? guardMm : barMm;
    parts.push(`<rect x="${(x + i * moduleMm).toFixed(3)}" y="${y.toFixed(3)}" width="${((j - i) * moduleMm).toFixed(3)}" height="${h.toFixed(3)}"/>`);
    i = j;
  }
  const base = y + barMm + digitMm * 0.9;
  const digit = (ch: string, cx: number) =>
    `<text x="${cx.toFixed(3)}" y="${base.toFixed(3)}" font-size="${digitMm}" text-anchor="middle">${ch}</text>`;
  const out = [`<g fill="#000">${parts.join("")}</g>`];
  // The leading digit stands in the quiet zone, 4.6 mm left of the first bar
  // on the BarTender original.
  out.push(digit(code[0], x - 7.35 * moduleMm));
  for (let k = 0; k < 6; k++) out.push(digit(code[k + 1], x + (3 + k * 7 + 3.5) * moduleMm));
  for (let k = 0; k < 6; k++) out.push(digit(code[k + 7], x + (50 + k * 7 + 3.5) * moduleMm));
  return out.join("");
}

// ── The sticker's data ───────────────────────────────────────────────────────
/** Combines the master row with what was typed at print; throws a message an
 *  operator can act on when something the sticker prints is missing. */
export function cartonSticker(row: CartonLabelData, input: CartonPrintInput): CartonSticker {
  const batchNo = (input.batchNo ?? "").replace(/\s+/g, " ").trim();
  if (!batchNo) throw new Error("Type the batch number to print on the stickers.");
  const packingDate = fmtDmy(input.packingYmd);
  if (!packingDate) throw new Error("Pick the packing date.");
  const packets = Number(input.packets);
  if (!Number.isInteger(packets) || packets < 1 || packets > 1000) {
    throw new Error("Packets per carton must be a whole number from 1 to 1000.");
  }
  const useBy = fmtDmy(expiryYmd(input.packingYmd, row.shelf_life_months));
  if (!useBy) throw new Error("This article has no shelf life in the carton label master.");
  const packG = Number(row.pack_size_g);
  let mrpEach: string | null = null;
  let mrpTotal: string | null = null;
  if (row.label_format === "dmart_brand") {
    if (row.mrp == null || !(Number(row.mrp) > 0)) throw new Error("This article has no MRP in the carton label master.");
    mrpEach = money(Number(row.mrp));
    mrpTotal = money(Number(row.mrp) * packets);
  } else if (!ean13Valid(row.ean_code)) {
    throw new Error("This article's EAN in the carton label master is not a valid EAN-13.");
  }
  const address = (row.importer_address ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return {
    format: row.label_format,
    boxId: (input.boxId ?? "").trim() || null,
    name: (row.name_on_label ?? "").trim(),
    batchNo,
    packingDate,
    useBy,
    packSizeG: packG,
    packets,
    netLine: netLine(row.label_format, packG, packets),
    mrpEach,
    mrpTotal,
    importerName: row.importer_name?.trim() || null,
    // Two lines fit under "Imported By"; anything after the second joins it.
    importerAddress: address.length > 2 ? [address[0], address.slice(1).join(" ")] : address,
    importerFssai: row.importer_fssai?.trim() || null,
    countryOfOrigin: row.country_of_origin?.trim() || null,
    ean: row.ean_code ?? null,
  };
}

// ── SVG building ─────────────────────────────────────────────────────────────
export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

type TextOpts = {
  x: number; y: number; size: number; bold?: boolean;
  /** Squeeze horizontally to this width (mm) when the text is wider. */
  maxW?: number;
  /** Always set the text to exactly this width (letter-spread or squeezed). */
  exactW?: number;
  /** Fixed horizontal scale, as the BarTender original's text matrix (0.64 =
   *  condensed to 64 %). maxW still applies to the scaled width. */
  sx?: number;
  anchor?: "start" | "middle" | "end";
  /** Font family for measuring (the <svg> root sets it for drawing). */
  family?: string;
  /** Outline width (mm) drawn round the glyphs — faux Medium weight. */
  stroke?: number;
};

function text(t: string, o: TextOpts, measure: Measure): string {
  const bold = o.bold ?? true;
  const sx = o.sx ?? 1;
  let fit = "";
  if (o.exactW) {
    fit = ` textLength="${(o.exactW / sx).toFixed(2)}" lengthAdjust="spacingAndGlyphs"`;
  } else if (o.maxW && measure(t, o.size, bold, o.family) * sx > o.maxW) {
    fit = ` textLength="${(o.maxW / sx).toFixed(2)}" lengthAdjust="spacingAndGlyphs"`;
  }
  const anchor = o.anchor && o.anchor !== "start" ? ` text-anchor="${o.anchor}"` : "";
  const weight = bold ? ` font-weight="bold"` : "";
  const at = sx === 1 ? `x="${o.x}" y="${o.y}"` : `transform="matrix(${sx} 0 0 1 ${o.x} ${o.y})"`;
  const stroke = o.stroke ? ` stroke="#000" stroke-width="${o.stroke.toFixed(3)}" stroke-linejoin="round"` : "";
  return `<text ${at} font-size="${o.size}"${weight}${anchor}${fit}${stroke}>${esc(t)}</text>`;
}

function svgOpen(family: string = ARIAL_FONT): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="sticker" width="${STICKER_MM}mm" height="${STICKER_MM}mm" ` +
    `viewBox="0 0 ${STICKER_MM} ${STICKER_MM}" font-family="${esc(family)}">` +
    `<rect width="${STICKER_MM}" height="${STICKER_MM}" fill="#fff"/>`
  );
}

/** Nest a static artwork <svg> at (x, y) with size (w, h) in mm. */
function placeArt(svg: string, x: number, y: number, w: number, h: number): string {
  return svg.replace(/^<svg /, `<svg x="${x}" y="${y}" width="${w}" height="${h}" `);
}

const W = STICKER_MM;

// ── DMart-brand layout ───────────────────────────────────────────────────────
// Measured off DMart's format (DMART Label.pdf, 30 Nov 2026): a 100 mm square
// page, every line in Swiss 721 Medium squeezed to 96.3 % width (the PDF's text
// matrix), rules 1 pt (0.353 mm) from 5.07 to 93.87 mm, the carton QR in the
// box 71.74–94.60 mm across, 59.21–82.36 mm down. Positions below are the PDF's,
// in mm from the page's top-left; the 100 mm design is centred on the 101.6 mm
// stock (DMART_PAD on each side) so every font size stays exactly as designed.
const DMART_PAD = (STICKER_MM - 100) / 2;   // 0.8 mm
const PT = 0.352778;                         // mm per point
const DMART_SX = 0.963;                      // the PDF's horizontal text scale
export const DMART_LAYOUT = {
  left: 5.07,
  head: { size: 16.05 * PT, baselines: [9.96, 16.31, 22.65], colonX: 56.9, valueX: 59.9, right: 97.6 },
  rules: [26.70, 57.63],
  ruleX: [5.07, 93.87],
  name: { x: 5.22, y: 33.12, size: 14.32 * PT },
  mrp: { x: 5.58, y: [40.70, 46.46], size: 14.58 * PT },
  net: { x: 5.07, y: 54.12, size: 14.32 * PT },
  packer: { y0: 62.61, step: 3.818, size: 9.65 * PT },
  nonRetail: { y: 93.89, size: 21.31 * PT },
  qr: { x: 71.74, y: 59.21, size: 22.9 },
  textRight: 97.6,   // rightmost a line may run (the PDF's batch no. ends ~97 mm)
} as const;

/** DMart-brand sticker (Healthy Choice / Premia), as DMART Label.pdf: regular
 *  weight, the MRP over two lines, the carton's QR bottom right beside the
 *  packed-by block. */
export function dmartBrandStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null,
  fauxMedium = true): string {
  const D = DMART_LAYOUT;
  const at = (v: number) => Number((v + DMART_PAD).toFixed(3));
  const line = (t: string, x: number, y: number, size: number, maxRight: number = D.textRight) =>
    text(t, { x: at(x), y: at(y), size: Number(size.toFixed(3)), bold: false, sx: DMART_SX,
      maxW: maxRight - x, family: DMART_FONT, stroke: fauxMedium ? size * FAUX_MEDIUM : 0 }, measure);
  const rule = (y: number) =>
    `<rect x="${at(D.ruleX[0])}" y="${at(y - 0.1765)}" width="${(D.ruleX[1] - D.ruleX[0]).toFixed(2)}" height="0.353" fill="#000"/>`;

  const out = [svgOpen(DMART_FONT)];
  const rows: [string, string][] = [["BATCH NO", s.batchNo], ["PACKAGING DATE", s.packingDate], ["USE BY", s.useBy]];
  rows.forEach(([label, value], i) => {
    const y = D.head.baselines[i];
    out.push(line(label, D.left, y, D.head.size, D.head.colonX - 1));
    out.push(line(":", D.head.colonX, y, D.head.size));
    out.push(line(value, D.head.valueX, y, D.head.size, D.head.right));
  });
  out.push(rule(D.rules[0]));
  out.push(line(s.name, D.name.x, D.name.y, D.name.size));
  out.push(line("M.R.P. ₹ (Inclusive of all taxes) =", D.mrp.x, D.mrp.y[0], D.mrp.size));
  out.push(line(`₹ ${s.mrpEach ?? ""} Each x ${s.packets} packets = ₹ ${s.mrpTotal ?? ""}`, D.mrp.x, D.mrp.y[1], D.mrp.size));
  out.push(line(s.netLine, D.net.x, D.net.y, D.net.size));
  out.push(rule(D.rules[1]));
  const hasQr = !!(qrSvg && s.boxId);
  const qrBottom = D.qr.y + D.qr.size;
  DMART_PACKER_LINES.forEach((t, i) => {
    const y = D.packer.y0 + i * D.packer.step;
    // Lines beside the QR stop 1.5 mm short of it; the e-mail line runs under it.
    const right = hasQr && y - D.packer.size * 0.75 < qrBottom ? D.qr.x - 1.5 : D.textRight;
    out.push(line(t, D.left, y, D.packer.size, right));
  });
  if (hasQr) out.push(placeArt(qrSvg as string, at(D.qr.x), at(D.qr.y), D.qr.size, D.qr.size));
  out.push(line("NON RETAIL CONTAINER", D.left, D.nonRetail.y, D.nonRetail.size));
  out.push("</svg>");
  return out.join("");
}

/** Imported dried-fruit sticker: positions as the BarTender original (y × 0.99
 *  so its 102.6 mm fits 101.6 mm). The carton's QR takes the top-left corner,
 *  where the original's logo stood (the logo is not in its SVG export); the name
 *  sits to its right, as on the original. */
export function importedStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt,
  qrSvg: string | null = null): string {
  const Y = (y: number) => Number((y * 0.99).toFixed(2));
  const out = [svgOpen()];
  const hasQr = !!(qrSvg && s.boxId);
  if (hasQr) {
    // QR without its caption here — the id goes under the name instead, so the
    // QR's quiet zone stays clear of "Packed & Marketed By".
    out.push(placeArt(qrSvg as string, 2.6, 1.2, 16.8, 16.8));
    out.push(text(s.name, { x: 60, y: Y(11.5), size: 5.4, anchor: "middle", maxW: 74 }, measure));
    out.push(text(s.boxId as string, { x: 60, y: Y(17.6), size: 2.8, bold: false, anchor: "middle", maxW: 74 }, measure));
  } else {
    out.push(text(s.name, { x: W / 2, y: Y(15.5), size: 5.4, anchor: "middle", maxW: W - 6 }, measure));
  }
  out.push(text(`Packed & Marketed By : ${PACKER.name.replace("Pvt.Ltd.", "Pvt. Ltd,")}`, { x: 2.3, y: Y(21.5), size: 2.9, maxW: 66 }, measure));
  out.push(text(PACKER.addressImported[0], { x: 2.3, y: Y(25.9), size: 2.8, maxW: 66 }, measure));
  out.push(text(PACKER.addressImported[1], { x: 2.3, y: Y(29.4), size: 3.2, maxW: 66 }, measure));
  out.push(text("NON RETAIL CONTAINER", { x: 70.6, y: Y(23.3), size: 3.06, maxW: 29 }, measure));
  out.push(text("NOT FOR RETAIL SALE", { x: 70.8, y: Y(26), size: 2.3, maxW: 29 }, measure));
  out.push(placeArt(art.fssaiLogo, 23.7, Y(31.6), 13.3, 4.8));
  out.push(text(`LIC. NO. ${PACKER.fssai}`, { x: 12, y: Y(39.9), size: 3.9, maxW: 29.5 }, measure));
  out.push(text("STORE IN A COOL, DRY & HYGIENIC PLACE.", { x: 43.3, y: Y(35.9), size: 3.06, maxW: 56 }, measure));
  if (s.importerName) out.push(text(`Imported By : ${s.importerName}`, { x: 4.2, y: Y(45.3), size: 3.2, maxW: 68 }, measure));
  s.importerAddress.slice(0, 2).forEach((line, i) =>
    out.push(text(line, { x: 4.2, y: Y(50 + i * 4.15), size: 3.2, maxW: 68 }, measure)));
  out.push(placeArt(art.fssaiLogo, 22.1, Y(55), 13.6, 4.9));
  if (s.importerFssai) out.push(text(`LIC NO. ${s.importerFssai}`, { x: 15.9, y: Y(63.4), size: 3.8, maxW: 30 }, measure));
  if (s.countryOfOrigin) out.push(text(`Country Of Origin - ${s.countryOfOrigin}`, { x: 16, y: Y(67.7), size: 3.97, sx: 0.64, maxW: 52 }, measure));
  out.push(text(s.netLine, { x: 4.4, y: Y(71.7), size: 3.64, maxW: 66 }, measure));
  const rows: [string, string, number][] = [
    ["BATCH NO.", s.batchNo, 77.1],
    ["DATE OF PACKAGING", s.packingDate, 81.26],
    ["USE BY DATE", s.useBy, 85.44],
  ];
  for (const [label, value, y] of rows) {
    out.push(text(label, { x: 4.4, y: Y(y), size: 3.64, maxW: 37 }, measure));
    out.push(text(":", { x: 42.7, y: Y(y), size: 3.64 }, measure));
    out.push(text(value, { x: 45.4, y: Y(y), size: 3.64, maxW: 26 }, measure));
  }
  if (s.ean) out.push(ean13Svg(s.ean, 9.7, Y(88.46), 0.626, 6.7, 8.36, 4.3));
  out.push(placeArt(art.stackingHeight, 72.6, Y(64.2), 8.4, 34.3));
  out.push(placeArt(art.handlingIcons, 83.4, Y(41.7), 10.1, 57.3));
  out.push("</svg>");
  return out.join("");
}

export function cartonStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null,
  fauxMedium = true): string {
  return s.format === "dmart_brand"
    ? dmartBrandStickerSvg(s, measure, qrSvg, fauxMedium)
    : importedStickerSvg(s, measure, art, qrSvg);
}

/** The print document: one sticker per page, in the order given (each carton
 *  its own, since each carries its own QR). */
export function cartonStickerDocument(stickerSvgs: readonly string[]): string {
  const pages = stickerSvgs.map((svg) => `<div class="pg">${svg}</div>`).join("");
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>Carton stickers</title><style>` +
    `@page{size:${STICKER_MM}mm ${STICKER_MM}mm;margin:0}` +
    `*{margin:0;padding:0;box-sizing:border-box}` +
    `html,body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}` +
    `.pg{width:${STICKER_MM}mm;height:${STICKER_MM}mm;overflow:hidden;break-after:page;page-break-after:always;` +
    `break-inside:avoid;page-break-inside:avoid}` +
    `.pg:last-child{break-after:auto;page-break-after:auto}` +
    `.sticker{display:block;width:${STICKER_MM}mm;height:${STICKER_MM}mm}` +
    `</style></head><body>${pages}</body></html>`
  );
}
