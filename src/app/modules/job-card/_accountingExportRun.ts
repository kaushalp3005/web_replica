// Job card list › Export Excel, the reading part: every job card the list's
// filters match (all pages of the list, or a search read up to 20000 rows),
// then each card's detail + batches, 50 cards per call to
// GET /job-cards-v2/accounting-data, worked into rows with the Accounting
// tab's own code. The fetch is passed in (`get`) so this runs under node.
//
// A backend without accounting-data (it answers 404 / 405 / 422, the last from
// /job-cards-v2/{id} taking "accounting-data" as an id) is read card by card.

import { accountingExportRows, type AccountingExportRow, type ExportCard } from "../../../lib/job-card-accounting-export.ts";
import type { AccountingBatch, AccountingDetail } from "../../../lib/job-card-accounting.ts";

export type Get = (path: string, signal?: AbortSignal) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class AccountingExportError extends Error {}

export type ExportListCard = ExportCard & { batch_summary?: { total?: number | null } | null };
type BatchRow = AccountingBatch & { status?: string | null };
type CardData = { detail: AccountingDetail; batches: BatchRow[] };

export type CollectResult = {
  rows: AccountingExportRow[];
  /** Job cards with rows in the workbook. */
  exported: number;
  /** Matched, but no production batch (a cancelled one doesn't count). */
  noBatch: number;
  /** Job cards whose figures couldn't be read (their number or id). */
  failed: string[];
};

const BASE = "/api/v1/production/job-cards-v2";
const LIST_PAGE = 500;        // the list endpoint's largest page
export const MAX_CARDS = 20000;   // the backend's /search?limit= ceiling; the list is held to the same
const CHUNK = 50;             // cards per accounting-data call (the backend's limit)
const CHUNKS_AT_ONCE = 3;
const CARDS_AT_ONCE = 2;      // per chunk, card-by-card fallback → 6 cards in flight

async function json<T>(get: Get, path: string, signal?: AbortSignal): Promise<T> {
  const res = await get(path, signal);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** The job cards the list's filters match: `params` is the list's own query
 *  (no page / page_size); `q` in it means the list is showing a search. */
async function matchingCards(get: Get, params: URLSearchParams, signal?: AbortSignal): Promise<ExportListCard[]> {
  const p = new URLSearchParams(params);
  if (p.get("q")) {
    p.set("limit", String(MAX_CARDS));
    const data = await json<{ results?: ExportListCard[]; capped?: boolean }>(get, `${BASE}/search?${p}`, signal);
    if (data.capped) {
      throw new AccountingExportError(`More than ${MAX_CARDS} job cards match this search. Narrow it to export.`);
    }
    return data.results ?? [];
  }
  const seen = new Set<number>();
  const out: ExportListCard[] = [];
  p.set("page_size", String(LIST_PAGE));
  for (let page = 1; ; page++) {
    p.set("page", String(page));
    const data = await json<{ results?: ExportListCard[]; pagination?: { total?: number } }>(get, `${BASE}?${p}`, signal);
    const total = data.pagination?.total ?? 0;
    if (total > MAX_CARDS) {
      throw new AccountingExportError(
        `${total} job cards match these filters. Narrow them to ${MAX_CARDS} or fewer to export.`);
    }
    const results = data.results ?? [];
    // A card that moved to the next page while the list was being read shows twice.
    for (const c of results) {
      if (!seen.has(c.job_card_id)) { seen.add(c.job_card_id); out.push(c); }
    }
    if (results.length < LIST_PAGE || page * LIST_PAGE >= total) return out;
  }
}

/** Detail + batches of a chunk of cards: one accounting-data call, or card by
 *  card on a backend without it. A card missing from the result couldn't be read. */
async function readChunk(
  get: Get, chunk: readonly ExportListCard[], mode: { bulk: boolean }, signal?: AbortSignal,
): Promise<Map<number, CardData>> {
  const out = new Map<number, CardData>();
  if (mode.bulk) {
    const res = await get(`${BASE}/accounting-data?ids=${chunk.map((c) => c.job_card_id).join(",")}`, signal);
    if (res.ok) {
      const body = (await res.json()) as { cards?: { job_card_id: number; detail: AccountingDetail; batches?: BatchRow[] }[] };
      for (const c of body.cards ?? []) {
        out.set(c.job_card_id, { detail: c.detail, batches: Array.isArray(c.batches) ? c.batches : [] });
      }
      return out;
    }
    if (![404, 405, 422].includes(res.status)) throw new Error(`HTTP ${res.status}`);
    mode.bulk = false;
  }
  await eachLimited(chunk, CARDS_AT_ONCE, async (card) => {
    try {
      const [detail, b] = await Promise.all([
        json<AccountingDetail>(get, `${BASE}/${card.job_card_id}`, signal),
        json<{ batches?: BatchRow[] }>(get, `${BASE}/${card.job_card_id}/batches`, signal),
      ]);
      out.set(card.job_card_id, { detail, batches: Array.isArray(b.batches) ? b.batches : [] });
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  });
  return out;
}

export async function collectAccountingRows({
  params, get, onProgress, signal,
}: {
  params: URLSearchParams;
  get: Get;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<CollectResult> {
  const cards = await matchingCards(get, params, signal);
  // The list says when a card has no batch; a search row doesn't, so it is read.
  const known0 = (c: ExportListCard) => c.batch_summary != null && (c.batch_summary.total ?? 0) <= 0;
  const toRead = cards.filter((c) => !known0(c));
  let noBatch = cards.length - toRead.length;

  const rowsOf = new Map<number, AccountingExportRow[]>();
  const failed = new Set<number>();
  const chunks: ExportListCard[][] = [];
  for (let i = 0; i < toRead.length; i += CHUNK) chunks.push(toRead.slice(i, i + CHUNK));
  const mode = { bulk: true };
  let done = 0;
  onProgress?.(0, toRead.length);
  await eachLimited(chunks, CHUNKS_AT_ONCE, async (chunk) => {
    let got = new Map<number, CardData>();
    try {
      got = await readChunk(get, chunk, mode, signal);
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    for (const card of chunk) {
      const data = got.get(card.job_card_id);
      if (!data) { failed.add(card.job_card_id); continue; }
      const live = data.batches.filter((b) => (b.status ?? "").toLowerCase() !== "cancelled");
      const rows = live.length ? accountingExportRows(card, data.detail, live) : [];
      if (rows.length) rowsOf.set(card.job_card_id, rows);
      else noBatch++;
    }
    done += chunk.length;
    onProgress?.(done, toRead.length);
  });

  // In the list's order, whatever order the chunks came back in.
  const rows = toRead.flatMap((c) => rowsOf.get(c.job_card_id) ?? []);
  return {
    rows,
    exported: rowsOf.size,
    noBatch,
    failed: toRead.filter((c) => failed.has(c.job_card_id)).map((c) => c.job_card_number || String(c.job_card_id)),
  };
}
