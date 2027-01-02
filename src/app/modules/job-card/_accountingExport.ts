// Job card list › Export Excel: the Accounting Summary of every job card the
// list's filters match (all pages, not only the one on screen), FG article in
// front, built in the browser (xlsx-js-style, loaded only when someone exports).
//
// The rows come from lib/job-card-accounting-export, which works the figures
// out with the Accounting tab's own code from each card's detail and batches.
// A card with no production batch has nothing to account for and is skipped
// without being fetched. Up to 500 cards: more means narrowing the filters.
// The worksheet itself (styles, number formats) is accountingWorksheet there.

import { apiFetch } from "@/lib/auth";
import {
  accountingExportRows, accountingWorksheet,
  type AccountingExportRow, type ExportCard,
} from "@/lib/job-card-accounting-export";
import type { AccountingBatch, AccountingDetail } from "@/lib/job-card-accounting";

const BASE = "/api/v1/production/job-cards-v2";
const MAX_CARDS = 500;        // the list endpoint's largest page
const AT_ONCE = 6;            // cards fetched in parallel

export class AccountingExportError extends Error {}

export type ExportListCard = ExportCard & { batch_summary?: { total?: number | null } | null };

export type ExportResult = {
  /** Job cards in the workbook. */
  exported: number;
  /** Matched, but no production batch yet. */
  noBatch: number;
  /** Job cards whose figures couldn't be read (their number or id). */
  failed: string[];
};

async function json<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(path, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** The job cards the list's filters match: `params` is the list's own query
 *  (no page / page_size); `q` in it means the list is showing a search. */
async function matchingCards(params: URLSearchParams, signal?: AbortSignal): Promise<ExportListCard[]> {
  const p = new URLSearchParams(params);
  if (p.get("q")) {
    const data = await json<{ results?: ExportListCard[]; total?: number; capped?: boolean }>(
      `${BASE}/search?${p}`, signal);
    if (data.capped) {
      throw new AccountingExportError(
        `${data.total ?? "Too many"} job cards match this search. Narrow it to export.`);
    }
    return data.results ?? [];
  }
  p.set("page", "1");
  p.set("page_size", String(MAX_CARDS));
  const data = await json<{ results?: ExportListCard[]; pagination?: { total?: number } }>(`${BASE}?${p}`, signal);
  const total = data.pagination?.total ?? data.results?.length ?? 0;
  if (total > MAX_CARDS) {
    throw new AccountingExportError(
      `${total} job cards match these filters. Narrow them to ${MAX_CARDS} or fewer to export.`);
  }
  return data.results ?? [];
}

async function cardRows(card: ExportListCard, signal?: AbortSignal): Promise<AccountingExportRow[]> {
  const [detail, batches] = await Promise.all([
    json<AccountingDetail>(`${BASE}/${card.job_card_id}`, signal),
    json<{ batches?: AccountingBatch[] }>(`${BASE}/${card.job_card_id}/batches`, signal),
  ]);
  return accountingExportRows(card, detail, Array.isArray(batches.batches) ? batches.batches : []);
}

/** Build the workbook for the cards the list's filters match and save it. */
export async function exportJobCardAccounting({
  params, onProgress, signal,
}: {
  params: URLSearchParams;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<ExportResult> {
  const [XLSX, cards] = await Promise.all([import("xlsx-js-style"), matchingCards(params, signal)]);
  const withBatch = cards.filter((c) => (c.batch_summary?.total ?? 0) > 0);
  const perCard: AccountingExportRow[][] = new Array(withBatch.length);
  const failed: string[] = [];
  let next = 0, done = 0;
  onProgress?.(0, withBatch.length);
  const worker = async () => {
    while (next < withBatch.length) {
      const i = next++;
      const card = withBatch[i];
      try {
        perCard[i] = await cardRows(card, signal);
      } catch (e) {
        if (signal?.aborted) throw e;
        failed.push(card.job_card_number || String(card.job_card_id));
        perCard[i] = [];
      }
      onProgress?.(++done, withBatch.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, withBatch.length) }, worker));

  const rows = perCard.flat();
  if (rows.length === 0) {
    throw new AccountingExportError(
      failed.length
        ? `Couldn't read the figures of ${failed.length} job card${failed.length === 1 ? "" : "s"}. Try again.`
        : "None of these job cards has a production batch yet, so there is nothing to export.");
  }
  const ws = accountingWorksheet(XLSX.utils, rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Accounting Summary");
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  XLSX.writeFile(wb, `Job card accounting ${day}.xlsx`);
  return {
    exported: perCard.filter((r) => r.length > 0).length,
    noBatch: cards.length - withBatch.length,
    failed,
  };
}
