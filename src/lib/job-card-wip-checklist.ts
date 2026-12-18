// The Overview tab's Create-WIP checklist, kept on the card since 2026-12-17
// (job_card_v2.wip_checklist, migration 150; it used to live only in the
// browser). Saved as {"<step job card id>": {by, at}}; asyncpg may hand the
// JSONB over as text. Saving: PUT /job-cards-v2/{id}/wip-checklist with
// {ticked: {<step job card id>: true | false}}.

export type Tick = { by: string | null; at: string | null };

export function tickedFrom(raw: unknown): Record<number, Tick> {
  let v = raw;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { return {}; }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<number, Tick> = {};
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
    const id = Number(k);
    if (!Number.isInteger(id)) continue;
    const o = (t && typeof t === "object" ? t : {}) as { by?: unknown; at?: unknown };
    out[id] = {
      by: typeof o.by === "string" && o.by ? o.by : null,
      at: typeof o.at === "string" && o.at ? o.at : null,
    };
  }
  return out;
}

export function tickNote(t: Tick | undefined): string {
  return t?.by ? `ticked by ${t.by}` : "";
}
