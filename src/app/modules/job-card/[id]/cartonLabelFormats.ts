// The carton labels of Downloads\Labels (20 Dec 2026; migration 152): eleven
// layouts on top of the four in cartonLabel.ts, each redrawn from Candor's own
// label file at that file's positions, with the carton's QR where
// Unique_Formats_with_QR places it (00_QR_placement_and_checks.txt).
//
//   trent_mrp     F08  Trent MRP carton label              101.6 x 101.6
//   trent_loose   F07  Trent loose label (carton / unit)   101.6 x 101.6
//   copack        F02b Candor label, "Marketed By" block   101.6 x 101.6
//   candor_own    F02c Candor label, own brand, no barcode 101.6 x 101.6
//   bulk          F05  bulk pack label                     101.6 x 101.6
//   compact       F03  four-line sticker                   101.6 x 50.8
//   more_munchin  F04  More Munch In sticker               101.6 x 50.8
//   hoh_loose     F10  Handful of Health loose, Code 128   101.6 x 101.6
//   importer_text F09  importer's all-text label           101.6 x 101.6
//   ship_to       F06  delivery-address label              101.6 x 101.6
//   delmonte_wholesale F11, eatrite F12 (100 x 100 artwork centred on the
//                 101.6 stock), noice F13 (100 x 170 artwork on 101.6 x 170)
//
// The BarTender labels are set in "TSC Sans Serif" bold, a printer font about
// two-thirds as wide as Arial Bold, stretched object by object; here they are
// Arial Bold with each object's own horizontal scale (`sx`, measured off the
// label pictures), squeezed further only when a longer text would overrun.
//
// The three artworks are finished designs: everything fixed on them (logos,
// addresses, licence numbers, symbols — and on the Del Monte and EatRite ones
// the product name) is the artwork itself, placed with <use>; only net
// quantity, batch and dates (Noice: also PO number and product name) and the
// QR are drawn here. The print document carries each artwork once
// (bigArtDefs → cartonStickerDocument's sharedDefs).
//
// Pure, like cartonLabel.ts: no DOM; the caller supplies `measure`.

import {
  APOLLO_HEIGHT_MM, NOICE_HEIGHT_MM, STICKER_MM, cartonStickerSvg, ean13Svg, placeArt, svgOpen, text,
  type CartonSticker, type LabelBlock, type LabelFormat, type Measure, type StickerArt, type TextOpts,
} from "./cartonLabel.ts";

/** A finished artwork (cartonLabelArt*.ts): its page in points and its SVG body. */
export type BigArt = { w: number; h: number; body: string };

const BIG_ART_FORMATS = ["delmonte_wholesale", "eatrite", "noice"] as const;
export type BigArtFormat = (typeof BIG_ART_FORMATS)[number];
export function isBigArtFormat(f: LabelFormat): f is BigArtFormat {
  return (BIG_ART_FORMATS as readonly string[]).includes(f);
}
const artId = (f: BigArtFormat) => `cl-art-${f}`;

/** The <symbol> the stickers of one print <use>; goes into the document once. */
export function bigArtDefs(format: BigArtFormat, art: BigArt): string {
  return `<symbol id="${artId(format)}" viewBox="0 0 ${art.w} ${art.h}">${art.body}</symbol>`;
}

// ── Fixed text ───────────────────────────────────────────────────────────────
export const CANDOR_COMPLAINTS = [
  "For Customer Complaints and feedback:", "Phone No.: +919555133666", "Mail Id.: contact@candorfoods.in",
];
export const HOH_FEEDBACK = [
  "For Customer Feedback/Suggestions: Please call our customer care manager on Tel. +91 9555133666,",
  "or email us at contact@candorfoods.in",
];
export const HOH_ALLERGY = [
  "Allergy Information: Packed in a facility that also handles", "tree nuts, soy, sulphites, milk & milk product",
];

// ── Helpers ──────────────────────────────────────────────────────────────────
const r2 = (v: number) => Number(v.toFixed(2));

/** Greedy word wrap of `str` into at most `maxLines` lines no wider than `maxW`
 *  (mm) at `size` × `sx`; what does not fit joins the last line (and is then
 *  squeezed by the caller's maxW). */
export function wrap(str: string, maxW: number, size: number, sx: number, measure: Measure, maxLines: number): string[] {
  const words = str.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && out.length < maxLines - 1 && measure(next, size, true) * sx > maxW) {
      out.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

/** "CAPTION : name, address line, address line" as one running text. */
function partyText(caption: string, b: LabelBlock): string {
  const tail = [b.name.replace(/,\s*$/, ""), ...b.address].join(", ").replace(/,\s*,/g, ",");
  return `${caption} : ${tail}`;
}

function frame(x: number, y: number, w: number, h: number, stroke = 0.35): string {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#000" stroke-width="${stroke}"/>`;
}

function qr(qrSvg: string | null, s: CartonSticker, x: number, y: number, size: number): string {
  return qrSvg && s.boxId ? placeArt(qrSvg, x, y, size, size) : "";
}

// ── Code 128 (set B) ─────────────────────────────────────────────────────────
// Bar / space widths of the 107 symbols (0–105 six elements, 106 = stop, seven).
export const C128_PATTERNS = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
  "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 " +
  "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 " +
  "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

/** The symbol values of `str` in Code 128 set B: start B, data, check, stop. */
export function code128Values(str: string): number[] {
  if (!/^[\x20-\x7e]+$/.test(str)) throw new Error(`Not printable as Code 128: ${str}`);
  const data = [...str].map((c) => c.charCodeAt(0) - 32);
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), 104) % 103;
  return [104, ...data, check, 106];
}

/** Module widths, bar first, alternating bar / space. */
export function code128Widths(str: string): number[] {
  return code128Values(str).flatMap((v) => [...C128_PATTERNS[v]].map(Number));
}

/** Code 128 bars filling `w` x `h` mm at (x, y) — the quiet zones are the caller's. */
export function code128Svg(str: string, x: number, y: number, w: number, h: number): string {
  const widths = code128Widths(str);
  const unit = w / widths.reduce((a, b) => a + b, 0);   // one module, mm
  const parts: string[] = [];
  let at = x;
  widths.forEach((n, i) => {
    if (i % 2 === 0) parts.push(`<rect x="${at.toFixed(3)}" y="${y}" width="${(n * unit).toFixed(3)}" height="${h}"/>`);
    at += n * unit;
  });
  return `<g fill="#000">${parts.join("")}</g>`;
}

// ── Trent (F07, F08): 102.6 x 101.1 mm originals ─────────────────────────────
const TRENT_KX = STICKER_MM / 102.6;
const TRENT_DY = (STICKER_MM - 101.1) / 2;

function trentBase(s: CartonSticker, measure: Measure, nameBaseline: number, articleBaseline: number, articleX: number,
  nameRight: number) {
  const X = (x: number) => r2(x * TRENT_KX);
  const Y = (y: number) => r2(y + TRENT_DY);
  const t = (str: string, x: number, y: number, size: number, sx: number, right = 97.2, extra: Partial<TextOpts> = {}) =>
    text(str, { x: X(x), y: Y(y), size, sx, maxW: (right - x) * TRENT_KX, ...extra }, measure);
  const out = [svgOpen()];
  out.push(frame(X(1.5), Y(1.9), r2(97.9 * TRENT_KX), 97.4));
  out.push(frame(X(26.8), Y(3.05), r2(49 * TRENT_KX), 5.9));
  out.push(text("NON-RETAIL CONTAINER", { x: X(51.3), y: Y(8.1), size: 5.82, sx: 0.66, anchor: "middle", maxW: 46 }, measure));
  out.push(t(s.name, 5.4, nameBaseline, 5.82, 0.81, nameRight));
  out.push(t(`Article No.: ${s.articleNo ?? ""}`, articleX, articleBaseline, 3.53, 0.63, 60));
  return { X, Y, t, out };
}

/** Trent MRP carton label (F08). QR top right, beside the name. */
export function trentMrpStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const hasQr = !!(qrSvg && s.boxId);
  const { X, Y, t, out } = trentBase(s, measure, 14.9, 21.0, 7.6, hasQr ? 79.5 : 97.2);
  const total = s.netLine.replace(/^NET QUANTITY \.:\s*/, "").replace(/\s*\(.*$/, "");
  out.push(t("NET QUANTITY .:", 7.9, 30.75, 6.35, 0.55, 37.5));
  out.push(t(total, 40.6, 30.75, 6.35, 0.6, 61));
  out.push(t(`(${weight(s.packSizeG)} x ${s.packets} UNITS)`, 63.3, 30.75, 6.0, 0.6));
  // No MRP in the master: the MRP line and its caption are left off.
  if (s.mrpTotal != null) {
    out.push(t(`MRP ₹ ${s.mrpTotal}`, 6.3, 38.0, 5.82, 0.72, 56));
    out.push(t("(inclusive of all taxes)", 5.4, 41.4, 2.82, 0.72, 56));
  }
  out.push(t(`BATCH NO.: ${s.batchNo}`, 5.6, 46.4, 4.76, 0.79, 55.5));
  out.push(t(`PACKED ON : ${s.packingDate}`, 5.6, 51.2, 4.76, 0.8, 55.5));
  out.push(t(`USE BY : ${s.useBy}`, 5.6, 55.8, 4.76, 0.8, 55.5));
  if (s.ean) out.push(ean13Svg(s.ean, X(59.6), Y(37.3), 0.36, 10.6, 12.1, 3.7, { baseline: Y(51.1) }));

  // "PROCESSED & PACKED BY : name, address … FSSAI Lic. No. n" over three lines.
  if (s.packer) {
    const body = `${partyText(s.packerCaption ?? "PROCESSED & PACKED BY", s.packer)}${s.packer.fssai ? `   FSSAI Lic. No. ${s.packer.fssai}` : ""}`;
    wrap(body, 91.5 * TRENT_KX, 3.88, 0.56, measure, 3).forEach((line, i) => out.push(t(line, 5.5, 64.2 + i * 4.75, 3.88, 0.56, 96.8)));
  }
  // "MARKETED BY : …" on the left, its FSSAI mark and licence on the right.
  if (s.marketer) {
    wrap(partyText("MARKETED BY", s.marketer), 68 * TRENT_KX, 3.88, 0.56, measure, 3)
      .forEach((line, i) => out.push(t(line, 5.5, 80.1 + i * 4.6, 3.88, 0.56, 73.2)));
    out.push(placeArt(art.fssaiLogo, X(79.3), Y(77.6), 11, 5.3));
    if (s.marketer.fssai) {
      out.push(text(`Lic. No. ${s.marketer.fssai}`, { x: X(98.2), y: Y(86.0), size: 4.23, sx: 0.62, anchor: "end", maxW: 23.5 }, measure));
    }
  }
  if (s.storageLines.length) {
    out.push(text(s.storageLines.join(" "), { x: X(51.2), y: Y(95.1), size: 4.06, sx: 0.55, anchor: "middle", maxW: 93 }, measure));
  }
  out.push(qr(qrSvg, s, X(81.5), Y(6.3), 15.6));
  out.push("</svg>");
  return out.join("");
}

/** Trent loose label (F07): the carton label, or — one packet — the unit-pack
 *  one. QR bottom right, under the barcode column. */
export function trentLooseStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const { X, Y, t, out } = trentBase(s, measure, 16.1, 20.7, 5.5, 97.2);
  const total = s.netLine.replace(/^NET QUANTITY \.:\s*/, "").replace(/\s*\(.*$/, "");
  const paren = /\(.*\)$/.exec(s.netLine)?.[0] ?? "";
  out.push(t("NET QUANTITY .:", 7.4, 30.9, 6.35, 0.55, 37.5));
  out.push(t(total, 43.3, 30.9, 6.35, 0.6, 61));
  if (paren) out.push(t(paren, 63.4, 30.9, 6.0, 0.72));
  out.push(t(`BATCH NO.: ${s.batchNo}`, 7.4, 40.7, 4.76, 0.79, 56.5));
  out.push(t(`PACKED ON : ${s.packingDate}`, 5.8, 47.8, 4.76, 0.8, 56.5));
  out.push(t(`USE BY : ${s.useBy}`, 5.8, 54.8, 4.76, 0.8, 56.5));
  if (s.ean) out.push(ean13Svg(s.ean, X(61.4), Y(36.1), 0.36, 10.6, 12.1, 3.7, { baseline: Y(49.9) }));
  if (s.ingredients) out.push(t(`INGREDIENTS: ${s.ingredients}`, 5.6, 61.6, 3.53, 0.55, 96.8));
  if (s.packer) {
    wrap(partyText(s.packerCaption ?? "PACKED & MARKETED BY", s.packer).replace(" : ", ": "), 91 * TRENT_KX, 3.88, 0.55, measure, 2)
      .forEach((line, i) => out.push(t(line, 5.6, 66.2 + i * 4.8, 3.88, 0.55, 96.8)));
    out.push(placeArt(art.fssaiLogo, X(13.5), Y(72.7), 15.3, 7.4));
    if (s.packer.fssai) out.push(t(`Lic. No. ${s.packer.fssai}`, 5.6, 84.1, 4.23, 0.62, 78));
  }
  if (s.countryOfOrigin) out.push(t(`COUNTRY OF ORIGIN: ${s.countryOfOrigin}`, 5.6, 90.4, 4.23, 0.58, 78));
  if (s.storageLines.length) {
    out.push(text(s.storageLines.join(" "), { x: X(51), y: Y(96.3), size: 4.23, sx: 0.56, anchor: "middle", maxW: 56 }, measure));
  }
  out.push(qr(qrSvg, s, X(80.8), Y(77.2), 15.8));
  out.push("</svg>");
  return out.join("");
}

/** "100g", "1 kg": a pack size inside the brackets of the Trent labels. */
function weight(g: number): string {
  return g < 1000 ? `${Number(g.toFixed(3))}g` : `${Number((g / 1000).toFixed(3))} kg`;
}

// ── Candor carton labels (F02b, F02c): 101.5 x 102.6 mm originals ────────────
const CY = (y: number) => r2(y * (STICKER_MM / 102.6));

/** Name over one or two centred lines. */
function centredName(s: CartonSticker, measure: Measure, cx: number, maxW: number, size: number, sx: number,
  one: number, two: [number, number], wrapW: number = maxW): string {
  // `wrapW`: a name wider than this takes two lines before any squeezing.
  const ls = wrap(s.name, wrapW, size, sx, measure, 2);
  const ys = ls.length === 1 ? [one] : two;
  return ls.map((l, i) => text(l, { x: cx, y: CY(ys[i]), size, sx, anchor: "middle", maxW }, measure)).join("");
}

/** Candor carton label for a brand Candor packs (F02b): packed-by and
 *  marketed-by blocks, net quantity, batch / dates, EAN-13, handling symbols.
 *  QR top left, left of the name. */
export function copackStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const t = (str: string, x: number, y: number, size: number, sx: number, right: number, extra: Partial<TextOpts> = {}) =>
    text(str, { x, y: CY(y), size, sx, maxW: right - x, ...extra }, measure);
  const out = [svgOpen()];
  const hasQr = !!(qrSvg && s.boxId);
  out.push(qr(qrSvg, s, 4.2, 2.7, 13.2));
  out.push(centredName(s, measure, hasQr ? 60 : STICKER_MM / 2, hasQr ? 78 : 94, 4.94, 0.78, 11.6, [8.9, 14.7], 52));

  if (s.packer) {
    out.push(t(`${s.packerCaption ?? "Packed By"} : ${s.packer.name}`, 4.2, 20.6, 3.18, 0.85, 68.5));
    s.packer.address.slice(0, 3).forEach((line, i) => out.push(t(line, 4.2, [25.0, 29.2, 33.1][i], 3.18, i === 2 ? 0.74 : 0.9, 68.5)));
    out.push(placeArt(art.fssaiLogo, 11.7, CY(33.6), 13, 4.7));
    if (s.packer.fssai) out.push(t(`LIC NO. ${s.packer.fssai}`, 5.9, 41.1, 3.18, 0.72, 40));
  }
  out.push(t("NON RETAIL CONTAINER", 70.1, 19.9, 3.0, 0.64, 100));
  out.push(t("NOT FOR RETAIL SALE", 70.2, 24.3, 3.18, 0.66, 100));
  if (s.countryOfOrigin) out.push(t(`COUNTRY OF ORIGIN: ${s.countryOfOrigin}`, 70, 27.9, 2.82, 0.6, 100));
  if (s.storageLines.length) {
    out.push(text(s.storageLines.join(" "), { x: 100.4, y: CY(37.5), size: 3.0, sx: 0.78, anchor: "end", maxW: 56 }, measure));
  }

  if (s.marketer) {
    const m = s.marketer;
    out.push(t(`Marketed By : ${m.name}`, 4.3, 47.5, 3.53, 0.72, 69.5));
    const small = m.address.length > 2;
    const size = small ? 2.3 : 2.65, step = small ? 2.65 : 3.1;
    m.address.forEach((line, i) => out.push(t(line, 6, 50.9 + i * step, size, 0.85, 69.5)));
    const last = 50.9 + (m.address.length - 1) * step;
    const logoY = Math.max(55.5, last + 0.9);
    if (small) {
      // Four address lines: the licence goes beside the mark, not under it.
      out.push(placeArt(art.fssaiLogo, 6, CY(logoY), 11, 4));
      if (m.fssai) out.push(t(`LIC NO. ${m.fssai}`, 19, logoY + 3.4, 3.18, 0.72, 69.5));
    } else {
      out.push(placeArt(art.fssaiLogo, 33.1, CY(logoY), 13.7, 4.7));
      if (m.fssai) out.push(t(`LIC NO. ${m.fssai}`, 21.2, logoY + 9, 3.18, 0.84, 69.5));
    }
  }

  out.push(t(s.netLine, 4.5, 72.4, 3.53, 0.95, 70));
  const rows: [string, string, number][] = [["BATCH NO.", s.batchNo, 77.1], ["DATE OF PACKAGING", s.packingDate, 81.2], ["USE BY DATE", s.useBy, 85.3]];
  for (const [label, value, y] of rows) {
    out.push(t(label, 4.5, y, 3.53, 0.85, 42.4));
    out.push(t(":", 43, y, 3.53, 1, 45));
    out.push(t(value, 45.8, y, 3.53, 0.85, 71));
  }
  if (s.ean) out.push(ean13Svg(s.ean, 9.7, CY(88.46), 0.626, 6.7, 8.36, 4.3));
  out.push(placeArt(art.stackingHeight, 72.6, CY(64.2), 8.4, 34.3));
  out.push(placeArt(art.handlingIcons, 83.4, CY(41.7), 10.1, 57.3));
  out.push("</svg>");
  return out.join("");
}

/** Candor's own-brand carton label (F02c): no marketer, no barcode; the
 *  complaints lines instead. QR on the right, beside the packed-by block. */
export function candorOwnStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const t = (str: string, x: number, y: number, size: number, sx: number, right: number, extra: Partial<TextOpts> = {}) =>
    text(str, { x, y: CY(y), size, sx, maxW: right - x, ...extra }, measure);
  const hasQr = !!(qrSvg && s.boxId);
  const out = [svgOpen()];
  out.push(centredName(s, measure, 66, 64, 4.23, 0.8, 9.8, [7.3, 12.2], 48));
  const blockRight = hasQr ? 78.5 : 97;
  if (s.packer) {
    out.push(t(`${s.packerCaption ?? "Packed & Marketed By"} : ${s.packer.name}`, 4.2, 20.1, 3.35, 0.72, blockRight));
    s.packer.address.slice(0, 2).forEach((line, i) => out.push(t(line, 4.3, [25.7, 30.9][i], 3.35, 0.74, blockRight)));
    out.push(placeArt(art.fssaiLogo, 13.3, CY(31.4), 14, 5.2));
    if (s.packer.fssai) out.push(t(`LIC.NO. ${s.packer.fssai}`, 2.9, 42.6, 4.59, 0.6, 38));
  }
  out.push(t("NON RETAIL CONTAINER", 43.1, 38.0, 4.94, 0.5, 78));
  out.push(t("NOT FOR RETAIL SALE", 43.1, 42.6, 5.29, 0.5, 78));
  if (s.countryOfOrigin) out.push(text(`PRODUCT OF ${s.countryOfOrigin}`, { x: 73.1, y: CY(47.3), size: 3.88, sx: 0.66, anchor: "end", maxW: 40 }, measure));
  if (s.storageLines.length) out.push(t(s.storageLines.join(" "), 4.1, 52.6, 4.94, 0.47, 67.5));
  CANDOR_COMPLAINTS.forEach((line, i) => out.push(t(line, 3, [60.3, 64.7, 69.6][i], 3.88, 0.78, 70)));
  out.push(t(s.netLine, 5.3, 77.9, 4.94, 0.72, 70));
  const rows: [string, string | null, number][] = [
    ["BATCH NO. :", s.batchNo, 83.0], ["DATE OF", null, 88.0], ["PACKAGING :", s.packingDate, 93.0], ["USE BY DATE :", s.useBy, 98.0],
  ];
  for (const [label, value, y] of rows) {
    out.push(t(label, 4.3, y, 4.23, 0.9, 41));
    if (value) out.push(t(value, 41.9, y, 4.23, 0.9, 70.5));
  }
  out.push(placeArt(art.stackingHeight, 72.6, CY(64.2), 8.4, 34.3));
  out.push(placeArt(art.handlingIcons, 83.4, CY(41.7), 10.1, 57.3));
  out.push(qr(qrSvg, s, 81, CY(19.2), 16.1));
  out.push("</svg>");
  return out.join("");
}

// ── Bulk pack label (F05): 101.6 x 101.6 ─────────────────────────────────────
/** Bulk pack: name, batch / dates / net quantity, FSSAI licence, complaints
 *  lines, Candor's address. QR on the right, beside the complaints lines. */
export function bulkStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const t = (str: string, x: number, y: number, size: number, sx: number, right: number, extra: Partial<TextOpts> = {}) =>
    text(str, { x, y, size, sx, maxW: right - x, ...extra }, measure);
  const hasQr = !!(qrSvg && s.boxId);
  const out = [svgOpen()];
  // A name wider than 74 mm takes two lines, as on the original.
  const name = wrap(s.name, 74, 7.06, 0.78, measure, 2);
  const ys = name.length === 1 ? [27.8] : [23.8, 31.8];
  name.forEach((l, i) => out.push(text(l, { x: STICKER_MM / 2, y: ys[i], size: 7.06, sx: 0.78, anchor: "middle", maxW: 94 }, measure)));
  const net = s.netLine.replace(/^NET QTY\s*:\s*/, "");
  const rows: [string, string][] = [["BATCH NO", s.batchNo], ["PKG DATE", s.packingDate], ["USE BY", s.useBy], ["NET QTY", net]];
  rows.forEach(([label, value], i) => {
    const y = [39.3, 45.1, 50.8, 56.7][i];
    out.push(t(label, 8.2, y, 4.94, 0.72, 32.5));
    out.push(t(":", 33.4, y, 4.94, 0.72, 36));
    // The licence stands to the right of the first three rows.
    out.push(t(value, 36.8, y, 4.94, 0.72, i < 3 ? 63.5 : 98));
  });
  out.push(text("NON RETAIL CONTAINER", { x: 45.5, y: 68.2, size: 4.94, sx: 0.74, anchor: "middle", maxW: 72 }, measure));
  out.push(placeArt(art.fssaiLogo, 72.1, 34.1, 13.8, 5.4));
  if (s.packer?.fssai) out.push(text(`Lic.No. ${s.packer.fssai}`, { x: 79, y: 44.2, size: 4.23, sx: 0.6, anchor: "middle", maxW: 34 }, measure));
  const right = hasQr ? 77.5 : 98;
  CANDOR_COMPLAINTS.forEach((line, i) => out.push(t(line, 6.2, [75.9, 80.4, 84.9][i], 4.23, 0.74, right)));
  if (s.packer) {
    out.push(t(s.packer.name, 6.1, 89.6, 3.35, 0.95, right));
    s.packer.address.slice(0, 2).forEach((line, i) => out.push(t(line, 5.9, [93.6, 97.3][i], 3.18, 0.68, 98)));
  }
  out.push(qr(qrSvg, s, 81.3, 62.4, 15.7));
  out.push("</svg>");
  return out.join("");
}

// ── 4 x 2 in stickers (F03, F04) ─────────────────────────────────────────────
/** Four lines: name x packets, packing date, use by, batch. QR bottom right. */
export function compactStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null): string {
  const hasQr = !!(qrSvg && s.boxId);
  const out = [svgOpen(undefined, APOLLO_HEIGHT_MM)];
  const lines = [`${s.name} * ${s.packets}NOs`, `DATE OF PACKAGING :${s.packingDate}`, `USE BY : ${s.useBy}`, `BATCH NO : ${s.batchNo}`];
  lines.forEach((line, i) => {
    const y = [17.4, 24.1, 30.6, 37.2][i];
    // The lower two lines run beside the QR, not into it.
    const right = hasQr && i >= 2 ? 77 : 97;
    out.push(text(line, { x: 5.2, y, size: 5.64, sx: 0.82, maxW: right - 5.2 }, measure));
  });
  out.push(qr(qrSvg, s, 79.9, 29.2, 16.6));
  out.push("</svg>");
  return out.join("");
}

/** More Munch In sticker: five lines, the FSSAI mark and licence, the packed-by
 *  block. QR on the right, under the licence number. */
export function moreMunchinStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const hasQr = !!(qrSvg && s.boxId);
  const out = [svgOpen(undefined, APOLLO_HEIGHT_MM)];
  const t = (str: string, x: number, y: number, size: number, sx: number, right: number) =>
    text(str, { x, y, size, sx, maxW: right - x }, measure);
  const lines = [s.name, s.netLine, `BATCH NO: ${s.batchNo}`, `PACKED ON: ${s.packingDate}`, `USE BY: ${s.useBy}`];
  lines.forEach((line, i) => out.push(t(line, 5.2, [6.6, 11.6, 16.6, 21.5, 26.6][i], 4.23, 0.8, i === 0 ? 70 : 54)));
  out.push(placeArt(art.fssaiLogo, 72, 8.6, 14.5, 6.2));
  if (s.packer?.fssai) out.push(text(`LIC.NO. ${s.packer.fssai}`, { x: 75, y: 22.0, size: 3.88, sx: 0.72, anchor: "middle", maxW: 40 }, measure));
  const right = hasQr ? 80 : 97;
  if (s.packer) {
    out.push(t(`${s.packerCaption ?? "PACKED & MANUFACTURED BY"}:`, 5.2, 32.1, 3.53, 0.8, right));
    out.push(t(s.packer.name, 5.2, 36.3, 3.53, 0.8, right));
    s.packer.address.slice(0, 2).forEach((line, i) => out.push(t(line, 5.2, [40.5, 44.7][i], 3.53, 0.82, 97)));
  }
  out.push(text("NON RETAIL CONTAINER", { x: 49.8, y: 48.6, size: 3.53, sx: 0.84, anchor: "middle", maxW: 60 }, measure));
  out.push(qr(qrSvg, s, 82.3, 23.6, 12.7));
  out.push("</svg>");
  return out.join("");
}

// ── Handful of Health loose label (F10): 101.5 x 102.6 original ──────────────
/** Loose label with the customer's item code as Code 128. QR top right, above
 *  NON-RETAIL CONTAINER. */
export function hohLooseStickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null): string {
  const t = (str: string, x: number, y: number, size: number, sx: number, right: number, extra: Partial<TextOpts> = {}) =>
    text(str, { x, y: CY(y), size, sx, maxW: right - x, ...extra }, measure);
  const hasQr = !!(qrSvg && s.boxId);
  const out = [svgOpen()];
  out.push(t(s.name, 5.7, 6.7, 3.88, 1, hasQr ? 70 : 97));
  out.push(t(s.netLine, 5.7, 14.8, 4.94, 0.62, 62));
  out.push(t(`BATCH NO.: ${s.batchNo}`, 5.1, 20.4, 4.76, 0.8, 62));
  out.push(t(`PACKED ON : ${s.packingDate}`, 5.7, 26.2, 4.76, 0.8, 62));
  out.push(t(`USE BY : ${s.useBy}`, 5.5, 31.9, 4.76, 0.8, 62));
  out.push(t("NON-RETAIL CONTAINER", 64.8, 26.6, 3.35, 0.82, 98));
  out.push(t("NOT FOR RETAIL SALE", 64.5, 30.6, 3.35, 0.86, 98));
  if (s.packer) {
    const p = s.packer;
    out.push(placeArt(art.fssaiLogo, 74.6, CY(32.0), 12.2, 5.4));
    if (p.fssai) out.push(text(`LIC. NO. ${p.fssai}`, { x: 80.7, y: CY(42.1), size: 3.7, sx: 0.7, anchor: "middle", maxW: 33 }, measure));
    out.push(t(`${s.packerCaption ?? "PACKED BY"} :`, 6.2, 37.7, 4.94, 0.52, 62));
    const [first, ...rest] = p.address;
    out.push(t([p.name, first].filter(Boolean).join(", "), 5.1, 43.0, 4.94, 0.52, 63));
    if (rest.length) out.push(t(rest.join(" "), 5.1, 48.4, 4.94, 0.52, 97));
  }
  out.push(t(HOH_FEEDBACK[0], 5.9, 53.6, 3.7, 0.52, 97));
  out.push(t(HOH_FEEDBACK[1], 5.5, 58.0, 3.7, 0.9, 97));
  if (s.marketer) {
    const m = s.marketer;
    out.push(t(`MARKETED BY : ${m.name}`, 5.7, 62.4, 3.18, 1, 80));
    m.address.slice(0, 3).forEach((line, i) => out.push(t(line, 5.7, [67.4, 72.5, 76.6][i], 3.53, 0.86, 80)));
    out.push(placeArt(art.fssaiLogo, 82, CY(64.6), 12.4, 6.6));
    if (m.fssai) out.push(text(`LIC. NO. ${m.fssai}`, { x: 81.8, y: CY(77.1), size: 3.7, sx: 0.72, anchor: "middle", maxW: 33 }, measure));
  }
  out.push(t(HOH_ALLERGY[0], 5.7, 81.4, 4.06, 0.86, 98));
  out.push(t(HOH_ALLERGY[1], 5.9, 86.0, 3.7, 0.92, 98));
  if (s.articleNo) {
    out.push(code128Svg(s.articleNo, 23.8, CY(87.8), 59, 6.4));
    out.push(text(s.articleNo, { x: 53.3, y: CY(98.6), size: 4.2, anchor: "middle", maxW: 60 }, measure));
  }
  out.push(qr(qrSvg, s, 72.8, CY(4.0), 16.2));
  out.push("</svg>");
  return out.join("");
}

// ── Importer's all-text label (F09): 101.5 x 102.6 original ─────────────────
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** dd/mm/yyyy → "APR/2026"; `plusDays` first (the use-by is the day BEFORE the
 *  expiry month starts counting: 14/10/2027 and 30/09/2027 + 1 are both OCT). */
export function monthYear(dmy: string, plusDays = 0): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dmy);
  if (!m) return "";
  const t = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]) + plusDays));
  return `${MONTHS[t.getUTCMonth()]}/${t.getUTCFullYear()}`;
}

export const IMPORTER_NO_CLAIM = ["NO CLAIM SHALL BE ENTERTAINED AFTER 7 DAYS OF", "RECEIPT OF PRODUCT"];

/** The label of imported goods sold on in their import carton: every line
 *  plain text, Arial bold 9 pt, one under the other; production and expiry as
 *  month / year, as the importer prints them. QR on the right, beside the
 *  batch and date lines. */
export function importerTextStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null): string {
  const hasQr = !!(qrSvg && s.boxId);
  const SIZE = 3.18, STEP = 3.85, LEFT = 2.9;
  const out = [svgOpen()];
  out.push(text('"NON-RETAIL CONTAINER"', { x: 48.2, y: CY(11.2), size: SIZE, anchor: "middle", maxW: 90 }, measure));
  let y = 18.9;
  const line = (str: string, right = 98.6) => {
    out.push(text(str, { x: LEFT, y: CY(y), size: SIZE, maxW: right - LEFT }, measure));
    y += STEP;
  };
  line(s.name);
  if (s.ingredients) line(`INGREDIENTS: ${s.ingredients}`);
  s.storageLines.forEach((l) => line(l));
  // The four lines beside the QR stop short of it.
  y = Math.max(y + STEP, 38.2);
  const beside = hasQr ? 78.5 : 98.6;
  line(s.netLine, beside);
  line(`BATCH NO.: ${s.batchNo}`, beside);
  line(`PRODUCTION DATE: ${monthYear(s.packingDate)}`, beside);
  line(`EXPIRY DATE: ${monthYear(s.useBy, 1)}`, beside);
  y = Math.max(y + STEP, 57.2);
  if (s.marketer) line(`PRODUCED BY: ${[s.marketer.name, ...s.marketer.address].join(", ")}`);
  if (s.countryOfOrigin) line(`PRODUCT OF ${s.countryOfOrigin}`);
  if (s.importer) {
    line(`IMPORTED BY: ${s.importer.name}`);
    s.importer.address.forEach((l) => line(l));
    if (s.importer.fssai) line(`FSSAI LIC.NO. ${s.importer.fssai}`);
  }
  IMPORTER_NO_CLAIM.forEach((l) => line(l));
  out.push(qr(qrSvg, s, 80.9, CY(35.3), 15.6));
  out.push("</svg>");
  return out.join("");
}

// ── Ship-to address label (F06): 101.6 x 101.6 ───────────────────────────────
/** Delivery address: the person, the trade name, the phone number, the company
 *  (underlined) and its address. Nothing about the goods. QR on the right,
 *  beside the consignee lines. */
export function shipToStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null): string {
  const hasQr = !!(qrSvg && s.boxId);
  const out = [svgOpen()];
  const t = (str: string, x: number, y: number, size: number, sx: number, right: number) =>
    text(str, { x, y, size, sx, maxW: right - x }, measure);
  out.push(t(s.name, 9.2, 30.2, 6.5, 1.32, 96));
  const beside = hasQr ? 76.5 : 96;
  if (s.packerCaption) out.push(t(s.packerCaption, 10.3, 39.2, 5.64, 0.84, beside));
  if (s.articleNo) out.push(t(s.articleNo, 10.2, 45.9, 4.23, 1.2, beside));
  if (s.marketer) {
    const company = wrap(s.marketer.name, 66, 5.64, 0.76, measure, 2);
    company.forEach((l, i) => {
      const y = [56.2, 62.8][i];
      const w = Math.min(measure(l, 5.64, true) * 0.76, beside - 8.2);
      out.push(t(l, 8.2, y, 5.64, 0.76, beside));
      out.push(`<rect x="8.2" y="${(y + 0.7).toFixed(2)}" width="${w.toFixed(2)}" height="0.5" fill="#000"/>`);
    });
    // The address as typed, a line of the sticker per line (four fit).
    s.marketer.address.slice(0, 4).forEach((l, i) => out.push(t(l, 7.4, [71.1, 77.7, 84.4, 91.0][i], 5.64, 0.88, 96)));
  }
  out.push(qr(qrSvg, s, 79.4, 40.7, 15.7));
  out.push("</svg>");
  return out.join("");
}

// ── The three artworks (F11, F12, F13) ───────────────────────────────────────
// Positions are the PDFs' own (mm from the artwork's top-left corner); the 100 mm
// wide artwork is centred on the 101.6 mm stock.
const ART_PAD = r2((STICKER_MM - 100) / 2);   // 0.8 mm
/** The black of the EatRite and Noice artworks. */
const ART_INK = "#231f20";

function artSticker(format: BigArtFormat, heightMm: number, artH: number, body: (at: (v: number) => number, yAt: (v: number) => number) => string): string {
  const padY = (heightMm - artH) / 2;
  const at = (v: number) => r2(v + ART_PAD);
  const yAt = (v: number) => r2(v + padY);
  return (
    svgOpen(undefined, heightMm) +
    `<use href="#${artId(format)}" x="${ART_PAD}" y="${r2(padY)}" width="100" height="${artH}"/>` +
    body(at, yAt) +
    "</svg>"
  );
}

/** Del Monte wholesale pack (Royal Arabian Fard Dates): green on white. */
export function delmonteWholesaleStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null): string {
  return artSticker("delmonte_wholesale", STICKER_MM, 100, (at, yAt) => {
    const t = (str: string, x: number, y: number, size: number, right: number) =>
      text(str, { x: at(x), y: yAt(y), size, sx: 0.82, maxW: right - x }, measure);
    return (
      `<g fill="#00a551">` +
      t(s.netLine, 24.1, 72.22, 2.72, 55) +
      t(s.batchNo, 35.29, 79.08, 2.89, 55) +
      t(s.packingDate, 35.29, 85.5, 2.89, 55) +
      t(s.useBy, 35.29, 91.72, 2.89, 55) +
      `</g>` +
      qr(qrSvg, s, at(64.55), yAt(32.49), 19.73)
    );
  });
}

/** EatRite Fard Dates (MedPlus). */
export function eatriteStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null): string {
  return artSticker("eatrite", STICKER_MM, 100, (at, yAt) => {
    const v = (str: string, x: number, y: number) =>
      text(str, { x: at(x), y: yAt(y), size: 4.63, bold: false, stroke: 0.1, maxW: 80 - x }, measure).replace('stroke="#000"', `stroke="${ART_INK}"`);
    return (
      `<g fill="${ART_INK}">` +
      v(s.batchNo, 28.71, 79.51) + v(s.packingDate, 28.71, 85.41) + v(s.useBy, 32.11, 90.83) +
      text(s.netLine, { x: at(2.93), y: yAt(96.42), size: 4.89, sx: 0.82, maxW: 78 }, measure) +
      `</g>` +
      qr(qrSvg, s, at(83.15), yAt(84.72), 12.9)
    );
  });
}

/** Noice (Scootsy), 100 x 170 mm: the six values of the table. */
export function noiceStickerSvg(s: CartonSticker, measure: Measure, qrSvg: string | null = null): string {
  return artSticker("noice", NOICE_HEIGHT_MM, 170, (at, yAt) => {
    const rows = [s.poNumber ?? "", s.name, s.netLine, s.batchNo, s.packingDate, s.useBy];
    const ys = [59.85, 65.34, 70.82, 76.31, 81.8, 87.28];
    return (
      `<g fill="${ART_INK}">` +
      rows.map((str, i) => (str ? text(str, { x: at(45.12), y: yAt(ys[i]), size: 4.57, sx: 0.74, maxW: 50.5 }, measure) : "")).join("") +
      `</g>` +
      qr(qrSvg, s, at(80.44), yAt(92.7), 17.44)
    );
  });
}

// ── Dispatch ─────────────────────────────────────────────────────────────────
/** Any layout's sticker. `qrSvg` is the carton's QR (its box id). The three
 *  artwork layouts refer to their <symbol> (bigArtDefs), which the document
 *  must carry. */
export function stickerSvg(s: CartonSticker, measure: Measure, art: StickerArt, qrSvg: string | null = null,
  fauxMedium = true): string {
  switch (s.format) {
    case "trent_mrp": return trentMrpStickerSvg(s, measure, art, qrSvg);
    case "trent_loose": return trentLooseStickerSvg(s, measure, art, qrSvg);
    case "copack": return copackStickerSvg(s, measure, art, qrSvg);
    case "candor_own": return candorOwnStickerSvg(s, measure, art, qrSvg);
    case "bulk": return bulkStickerSvg(s, measure, art, qrSvg);
    case "compact": return compactStickerSvg(s, measure, qrSvg);
    case "more_munchin": return moreMunchinStickerSvg(s, measure, art, qrSvg);
    case "hoh_loose": return hohLooseStickerSvg(s, measure, art, qrSvg);
    case "delmonte_wholesale": return delmonteWholesaleStickerSvg(s, measure, qrSvg);
    case "eatrite": return eatriteStickerSvg(s, measure, qrSvg);
    case "noice": return noiceStickerSvg(s, measure, qrSvg);
    case "importer_text": return importerTextStickerSvg(s, measure, qrSvg);
    case "ship_to": return shipToStickerSvg(s, measure, qrSvg);
    default: return cartonStickerSvg(s, measure, art, qrSvg, fauxMedium);
  }
}
