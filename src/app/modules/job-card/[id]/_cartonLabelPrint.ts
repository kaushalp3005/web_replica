"use client";

// Prints the customer carton stickers (cartonLabel.ts) for a packing card: one
// sticker per carton (101.6 mm square; 101.6 x 50.8 mm for Apollo and the two
// 4 x 2 in stickers; 101.6 x 170 mm for Noice), one per page, each with its own QR —
// the carton's box id (sfg_box item_type 'fg', minted on the server). Printed
// through the same hidden-iframe print as the box labels
// (_qrStickerPrint.printHtml). The printer's label stock must be set to the
// sticker's size, printed at 100% scale.
//
// Text is measured here on a canvas with the font the sticker prints in, so a
// name too long for its slot is squeezed to fit rather than cut. Loaded only
// when someone prints (the artwork modules are ~50 KB each).

import QRCode, { type QRCodeToStringOptions } from "qrcode";
import {
  ARIAL_FONT, DMART_MEDIUM_FAMILY, cartonSticker, cartonStickerDocument, stickerHeightMm,
  type CartonLabelData, type CartonPrintInput, type Measure,
} from "./cartonLabel";
import { bigArtDefs, isBigArtFormat, stickerSvg, type BigArt, type BigArtFormat } from "./cartonLabelFormats";
import { FSSAI_LOGO_SVG, HANDLING_ICONS_SVG, STACKING_HEIGHT_SVG } from "./cartonLabelArt";
import {
  DM_BORDER, DM_CANDOR_LOGO, DM_FSSAI_DEFS, DM_HANDLING_ICONS, DM_STACKING, DM_VEG_MARK,
} from "./cartonLabelArtDelmonte";
import { printHtml, yieldToMain } from "./_qrStickerPrint";

// Vector SVG, error-correction M. Quiet zone 1 module: the sticker leaves white
// round the QR (≥ 1.5 mm, checked by decoding the rendered stickers), and the
// visible code then matches the ~21 mm of DMart's sample. No width: the sticker
// sizes it, so the <svg> carries only its viewBox.
const QR_OPTS: QRCodeToStringOptions = { type: "svg", errorCorrectionLevel: "M", margin: 1 };

const ART = {
  fssaiLogo: FSSAI_LOGO_SVG, handlingIcons: HANDLING_ICONS_SVG, stackingHeight: STACKING_HEIGHT_SVG,
  delmonte: {
    border: DM_BORDER, candorLogo: DM_CANDOR_LOGO, vegMark: DM_VEG_MARK,
    fssaiDefs: DM_FSSAI_DEFS, stacking: DM_STACKING, handlingIcons: DM_HANDLING_ICONS,
  },
};

// Measures in the family the text is drawn in (the sticker passes its own), so
// a PC with Swiss 721 squeezes by Swiss 721's widths and one without by Arial's.
function canvasMeasure(): Measure {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return (t, size) => t.length * size * 0.6; // no canvas: a safe over-estimate
  return (t, size, bold, family = ARIAL_FONT) => {
    ctx.font = `${bold ? "bold " : ""}100px ${family}`;
    return (ctx.measureText(t).width / 100) * size;
  };
}

/** Whether `family` is installed: text in it measures differently from the
 *  generic fallback it is listed before. */
function hasFont(family: string): boolean {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return false;
  const probe = "mmmmmmmmmmlli1WQ@#";
  return ["monospace", "serif"].some((base) => {
    ctx.font = `72px ${base}`;
    const plain = ctx.measureText(probe).width;
    ctx.font = `72px '${family}', ${base}`;
    return ctx.measureText(probe).width !== plain;
  });
}

/** The finished artwork of a layout that has one (200–340 KB each, so each is
 *  its own chunk, fetched only when that layout prints). */
async function loadBigArt(format: BigArtFormat): Promise<BigArt> {
  if (format === "delmonte_wholesale") return (await import("./cartonLabelArtDelmonteWholesale")).ART;
  if (format === "eatrite") return (await import("./cartonLabelArtEatrite")).ART;
  return (await import("./cartonLabelArtNoice")).ART;
}

/** One sticker per carton, in the order given; each input carries its boxId.
 *  Throws (with a message for the operator) when an input is incomplete. */
export async function printCartonStickers(row: CartonLabelData, cartons: CartonPrintInput[]): Promise<void> {
  if (typeof window === "undefined" || cartons.length === 0) return;
  const measure = canvasMeasure();
  // DMart's format is Swiss 721 Medium: outline Arial up to that weight unless
  // this PC has the real font.
  const fauxMedium = !hasFont(DMART_MEDIUM_FAMILY);
  const svgs: string[] = [];
  for (let i = 0; i < cartons.length; i++) {
    const sticker = cartonSticker(row, cartons[i]);
    const qr = sticker.boxId ? await QRCode.toString(sticker.boxId, QR_OPTS) : null;
    svgs.push(stickerSvg(sticker, measure, ART, qr, fauxMedium));
    if ((i + 1) % 100 === 0) await yieldToMain(); // keep the app responsive at scale
  }
  // An artwork layout's stickers all <use> the one copy the document carries.
  const format = row.label_format;
  const shared = isBigArtFormat(format) ? bigArtDefs(format, await loadBigArt(format)) : "";
  await printHtml(cartonStickerDocument(svgs, stickerHeightMm(format), shared));
}
