// A process order made against a projection has no SO yet. Until it is linked
// on SO Creation the server refuses (409 projection_not_linked) to make box
// QR labels or carton stickers on any card of the order, and to open a batch
// or scan SFG boxes in on its Packing card (output FG). The job card page uses
// this to show the waiting banner and disable those buttons; the server still
// enforces it either way.

/** GET job card's `projection_wait` (null, or absent on an older server). */
export type ProjectionWait = { projection_id: number } | null | undefined;

export type ProjectionHold = {
  /** Box QR labels and carton stickers wait. */
  stickers: boolean;
  /** Open Batch and the SFG scan-in wait (Packing card only). */
  packing: boolean;
  projectionId: number | null;
};

export function projectionHold(card: {
  projection_wait?: ProjectionWait;
  output_kind?: string | null;
}): ProjectionHold {
  const pid = card.projection_wait?.projection_id;
  if (typeof pid !== "number" || !Number.isFinite(pid)) {
    return { stickers: false, packing: false, projectionId: null };
  }
  const isPacking = (card.output_kind ?? "").trim().toUpperCase() === "FG";
  return { stickers: true, packing: isPacking, projectionId: pid };
}

export function waitBannerText(projectionId: number): string {
  return `Waiting for an SO — projection ${projectionId}. Stickers print after it is linked on SO Creation.`;
}
