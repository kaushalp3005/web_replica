// Toolbar-filter helpers for the SO Creation list. Pure, so the rules can be
// tested without a browser (filterHelpers.test.ts).

/** The lines of one SO that the Article filter asks for. The server keeps an SO
 *  when any of its lines' sku_name is one of the picked articles (an exact
 *  match), so the expanded SO and its "Select all" show and select only those
 *  lines. No articles picked: every line. */
export function linesForArticles<T extends { line: { sku_name?: string | null } }>(
  entries: T[],
  articles: string[],
): T[] {
  if (articles.length === 0) return entries;
  const want = new Set(articles.map((a) => a.trim()));
  return entries.filter((e) => want.has((e.line.sku_name ?? "").trim()));
}

/** A filter dropdown's options with the values that were ticked when it opened
 *  first (in the list's own order), then any ticked value the list no longer
 *  offers (so it can still be unticked), then everything else. Taking the ticked
 *  values as they were on opening keeps a row from jumping while it is clicked. */
export function pinnedFirst(options: string[], pinned: string[]): string[] {
  if (pinned.length === 0) return options;
  const keep = new Set(pinned);
  const offered = new Set(options);
  return [
    ...options.filter((o) => keep.has(o)),
    ...pinned.filter((v, i) => !offered.has(v) && pinned.indexOf(v) === i),
    ...options.filter((o) => !keep.has(o)),
  ];
}
