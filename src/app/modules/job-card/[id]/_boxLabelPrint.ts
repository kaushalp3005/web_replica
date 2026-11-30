"use client";

// Boxes printing tab (SFG/WIP boxes, _SfgProducedBoxes): one 101.6 mm x 101.6 mm
// (4 in x 4 in) label per box — customer (DMart for Avenue Supermarts), article,
// weights, batch and the QR of the bare box_id that the SFG scan-in reads. What
// the label says is boxLabel.ts; this renders each QR and prints through the
// same hidden-iframe machinery as the RM stickers (_qrStickerPrint.printHtml).
// The printer's label stock must be set to 101.6 x 101.6 mm, printed at 100% scale.

import QRCode, { type QRCodeToStringOptions } from "qrcode";
import { boxLabel, boxLabelDocument, boxLabelHtml, type BoxLabelBox, type BoxLabelContext } from "./boxLabel";
import { printHtml, yieldToMain } from "./_qrStickerPrint";

// Vector SVG, error-correction M, quiet zone 2 — as the other job card stickers.
const QR_OPTS: QRCodeToStringOptions = { type: "svg", errorCorrectionLevel: "M", margin: 2, width: 320 };

/** One label per box, in the order given, then the print preview. */
export async function printBoxLabels(boxes: BoxLabelBox[], ctx: BoxLabelContext): Promise<void> {
  if (typeof window === "undefined") return;
  const list = (boxes ?? []).filter((b) => String(b?.box_id ?? "").trim());
  if (list.length === 0) return;

  const CHUNK = 200;
  const parts: string[] = [];
  for (let i = 0; i < list.length; i++) {
    const label = boxLabel(list[i], ctx);
    parts.push(boxLabelHtml(label, await QRCode.toString(label.qr, QR_OPTS)));
    if ((i + 1) % CHUNK === 0) await yieldToMain(); // keep the app interactive at scale
  }
  await printHtml(boxLabelDocument(parts.join("")));
}
