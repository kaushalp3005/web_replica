// Job card list › Export Excel: the Accounting Summary of every job card the
// list's filters match (all pages, not only the one on screen), FG article in
// front, built in the browser (xlsx-js-style, loaded only when someone exports).
//
// Reading the cards is ./_accountingExportRun (every page of the list, 50 cards
// per GET /job-cards-v2/accounting-data call); the rows and the worksheet are
// lib/job-card-accounting-export, worked out with the Accounting tab's own code.

import { apiFetch } from "@/lib/auth";
import { accountingWorksheet } from "@/lib/job-card-accounting-export";
import { AccountingExportError, collectAccountingRows, type Get } from "./_accountingExportRun";

export { AccountingExportError };

export type ExportResult = {
  /** Job cards in the workbook. */
  exported: number;
  /** Matched, but no production batch yet. */
  noBatch: number;
  /** Job cards whose figures couldn't be read (their number or id). */
  failed: string[];
};

const get: Get = (path, signal) => apiFetch(path, { signal });

/** Build the workbook for the cards the list's filters match and save it. */
export async function exportJobCardAccounting({
  params, onProgress, signal,
}: {
  params: URLSearchParams;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<ExportResult> {
  const [XLSX, r] = await Promise.all([
    import("xlsx-js-style"),
    collectAccountingRows({ params, get, onProgress, signal }),
  ]);
  if (r.rows.length === 0) {
    throw new AccountingExportError(
      r.failed.length
        ? `Couldn't read the figures of ${r.failed.length} job card${r.failed.length === 1 ? "" : "s"}. Try again.`
        : "None of these job cards has a production batch yet, so there is nothing to export.");
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, accountingWorksheet(XLSX.utils, r.rows), "Accounting Summary");
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  XLSX.writeFile(wb, `Job card accounting ${day}.xlsx`);
  return { exported: r.exported, noBatch: r.noBatch, failed: r.failed };
}
