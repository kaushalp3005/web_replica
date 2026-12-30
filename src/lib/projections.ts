// Projections API client: /api/v1/projections (server_replica
// app/modules/projections/router.py).
//
// A projection is an 8-digit id, a customer name, an article picked from the
// article master, a quantity in kg and a value in INR. The list comes with the
// kg and INR totals of everything the search matches, not only the page shown.
//
// Every failure surfaces as ProjectionApiError carrying the HTTP status, the
// server's error code and its message, so a screen can show the server's own
// reason ("Pick the article from the list.") instead of a bare status.

import { apiFetch } from "./auth";
import type { ProjectionArticle, ProjectionSave } from "./projections-rules";

const BASE = "/api/v1/projections";

export interface Projection {
  /** An 8-digit id, made by the server. */
  projection_id: number;
  customer_name: string;
  /** all_sku.sku_id of the article when it was saved. */
  sku_id: number | null;
  /** The article master's spelling when it was saved. */
  article_name: string;
  item_type: string | null;
  quantity_kg: number;
  value_inr: number;
  created_by: string;
  created_at: string;
  updated_by: string | null;
  updated_at: string | null;
}

export interface ProjectionList {
  projections: Projection[];
  /** How many projections match the search, across every page. */
  total: number;
  /** Sums over every match, not only this page. */
  totals: { quantity_kg: number; value_inr: number };
  page: number;
  page_size: number;
}

/** An article to pick, from the article master. */
export interface ArticleOption extends ProjectionArticle {
  item_group: string | null;
  sub_group: string | null;
}

export class ProjectionApiError extends Error {
  status: number;
  /** The server's error code (article_not_found, projection_not_found …), or "". */
  code: string;
  details: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ProjectionApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// The server's error handler answers {error, message, details}; a route that
// raised before it answers {detail: …}. Both are read. `forbidden` is what a
// 403 says (the other calls on ProjectionApiError, projectionOrders, pass their own).
export async function failWith(res: Response, fallback: string, forbidden: string): Promise<never> {
  let code = "", message = fallback, details: Record<string, unknown> = {};
  try {
    const data = (await res.json()) as {
      error?: unknown; message?: unknown; details?: unknown;
      detail?: string | { error?: unknown; message?: unknown; details?: unknown };
    } | null;
    const d = data?.detail;
    if (typeof d === "string" && d) message = d;
    else if (d && typeof d === "object") {
      if (typeof d.error === "string") code = d.error;
      if (typeof d.message === "string" && d.message) message = d.message;
      if (d.details && typeof d.details === "object") details = d.details as Record<string, unknown>;
    } else if (data) {
      if (typeof data.error === "string") code = data.error;
      if (typeof data.message === "string" && data.message) message = data.message;
      if (data.details && typeof data.details === "object") details = data.details as Record<string, unknown>;
    }
  } catch {
    /* not JSON: keep the fallback */
  }
  if (res.status === 403) message = forbidden;
  throw new ProjectionApiError(res.status, code, message, details);
}

function fail(res: Response, fallback: string): Promise<never> {
  return failWith(res, fallback, "You don't have permission for this in Projections. Ask an administrator.");
}

export async function listProjections(
  { search, page, pageSize }: { search?: string; page?: number; pageSize?: number } = {},
): Promise<ProjectionList> {
  const p = new URLSearchParams();
  if (search) p.set("search", search);
  if (page) p.set("page", String(page));
  if (pageSize) p.set("page_size", String(pageSize));
  const res = await apiFetch(`${BASE}${p.size ? `?${p}` : ""}`);
  if (!res.ok) await fail(res, "Couldn't load the projections.");
  return (await res.json()) as ProjectionList;
}

/** Articles whose name holds every word typed, best first (FG first). */
export async function searchProjectionArticles(q: string, signal?: AbortSignal): Promise<ArticleOption[]> {
  const t = q.trim();
  if (!t) return [];
  const res = await apiFetch(`${BASE}/articles?${new URLSearchParams({ q: t })}`, { signal });
  if (!res.ok) await fail(res, "Couldn't search the articles.");
  return ((await res.json()) as { results?: ArticleOption[] }).results ?? [];
}

export async function createProjection(body: ProjectionSave): Promise<Projection> {
  const res = await apiFetch(BASE, {
    method: "POST", body: JSON.stringify(body),
  });
  if (!res.ok) await fail(res, "Couldn't save the projection.");
  return (await res.json()) as Projection;
}

export async function updateProjection(projectionId: number, body: ProjectionSave): Promise<Projection> {
  const res = await apiFetch(`${BASE}/${projectionId}`, {
    method: "PUT", body: JSON.stringify(body),
  });
  if (!res.ok) await fail(res, "Couldn't save the changes.");
  return (await res.json()) as Projection;
}

export async function deleteProjection(projectionId: number): Promise<void> {
  const res = await apiFetch(`${BASE}/${projectionId}`, { method: "DELETE" });
  if (!res.ok) await fail(res, "Couldn't delete the projection.");
}
