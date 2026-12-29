"use client";

// Projections: what each customer is expected to buy.
//
// One page. The table lists projections newest first, with a search over the
// id, the customer and the article, and the kg and INR totals of everything the
// search matches. New projection and Edit open the same form: customer name,
// article (type to search the article master and pick one), quantity in kg and
// value in INR. Delete asks first.
//
// Server: /api/v1/projections (lib/projections.ts). The tile shows for admins
// and the `projections` role (lib/modules.tsx); the server's `projections`
// permissions (view / create / edit / delete, migration 166) are the real gate,
// and each button shows only for someone holding the one it needs.

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMe, useRequireAuth, useRequireModuleAccess, useHasPermission } from "@/lib/user";
import { SearchSelect } from "@/components/SearchSelect";
import {
  createProjection, deleteProjection, listProjections, searchProjectionArticles, updateProjection,
  type ArticleOption, type Projection, type ProjectionList,
} from "@/lib/projections";
import {
  BLANK_PROJECTION_FORM, checkProjectionForm, formFromProjection, formatInr, formatKg,
  readValueInr, MAX_CUSTOMER_NAME, type ProjectionFormInput,
} from "@/lib/projections-rules";
import {
  ProjectionsChrome, formatWhen, DANGER_BTN, PLAIN_BTN, PRIMARY_BTN, ROW_BTN, ROW_DANGER_BTN,
} from "./_chrome";

const PAGE_SIZE = 50;

type Editing = { mode: "create" } | { mode: "edit"; projection: Projection };

function message(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

export default function ProjectionsPage() {
  const router = useRouter();
  const authed = useRequireAuth(router.replace);
  const scopeOk = useRequireModuleAccess("projections", router.replace);
  // UX gates only; the server checks the permission on every route.
  const me = useMe();
  const canView = useHasPermission("projections");
  const canCreate = useHasPermission("projections", null, null, "create");
  const canEdit = useHasPermission("projections", null, null, "edit");
  const canDelete = useHasPermission("projections", null, null, "delete");
  // Known only once the signed-in user has loaded, so the notice cannot flash
  // at someone who does have access.
  const noAccess = me !== null && !canView;

  const [data, setData] = useState<ProjectionList | null>(null);
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<Projection | null>(null);
  // Bumped after a save or delete so the table reloads on the same page.
  const [reloadKey, setReloadKey] = useState(0);
  // Only the latest request may fill the table (a slow earlier page must not
  // overwrite a newer search).
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const next = await listProjections({ search, page, pageSize: PAGE_SIZE });
      if (seq !== loadSeq.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (seq !== loadSeq.current) return;
      setError(message(e, "Couldn't load the projections."));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [search, page]);

  useEffect(() => {
    if (!authed || !scopeOk || !canView) return;
    // Deferred past the effect body (load() sets state), as the Outward list does.
    queueMicrotask(() => { void load(); });
  }, [authed, scopeOk, canView, load, reloadKey]);

  // Search as typed, after a short pause.
  useEffect(() => {
    const t = window.setTimeout(() => { setPage(1); setSearch(searchText.trim()); }, 300);
    return () => window.clearTimeout(t);
  }, [searchText]);

  // A notice fades after a few seconds.
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  function saved(p: Projection, created: boolean) {
    setEditing(null);
    setNotice(created ? `Projection ${p.projection_id} saved.` : `Projection ${p.projection_id} updated.`);
    if (created && page !== 1) setPage(1); // the new one is at the top of page 1
    else setReloadKey((k) => k + 1);
  }

  function deleted(p: Projection) {
    setDeleting(null);
    setNotice(`Projection ${p.projection_id} deleted.`);
    const rows = data?.projections.length ?? 0;
    if (rows === 1 && page > 1) setPage(page - 1); // that page is now empty
    else setReloadKey((k) => k + 1);
  }

  const rows = data?.projections ?? [];
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const showActions = canEdit || canDelete;

  return (
    <ProjectionsChrome>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div>
          <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">Projections</h1>
          <p className="text-[13px] text-[var(--text-secondary)] mt-1">
            What each customer is expected to buy: the article, the quantity in kg and the value in INR.
          </p>
        </div>
        {canCreate && !noAccess ? (
          <button type="button" className={PRIMARY_BTN} onClick={() => setEditing({ mode: "create" })}>
            + New projection
          </button>
        ) : null}
      </div>

      {noAccess ? (
        <section className="bg-white border border-[var(--aws-border)] rounded-md p-6 text-[13px] text-[var(--text-secondary)]">
          You don&rsquo;t have access to Projections. Ask an administrator to give you the projections role, or
          switch to a different account.
        </section>
      ) : (
        <>
          <div className="mb-3 max-w-[360px]">
            <input
              className="form-input"
              placeholder="Search id, customer or article"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              aria-label="Search projections"
            />
          </div>

          {/* A toast, not a banner above the table: a banner that fades moves
              every row up under the pointer, onto the next row's Delete. */}
          {notice ? (
            <div role="status" className="fixed bottom-4 right-4 z-40 border border-[#1d8102] bg-[#f2f8f0] text-[#1d8102] text-[13px] rounded-[2px] px-3 py-2 shadow-md">
              {notice}
            </div>
          ) : null}

          {error ? (
            <div role="alert" className="mb-3 border border-[var(--aws-error)] bg-[#fdf3f1] text-[var(--aws-error)] text-[13px] rounded-[2px] px-3 py-2 flex items-center justify-between gap-3">
              <span>{error}</span>
              <button type="button" className="underline font-semibold" onClick={() => void load()}>Try again</button>
            </div>
          ) : null}

          <section className="bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-[var(--surface-subtle)] text-[var(--text-secondary)] text-[12px]">
                <tr>
                  <th className="text-left font-semibold px-3 py-2">ID</th>
                  <th className="text-left font-semibold px-3 py-2">Customer</th>
                  <th className="text-left font-semibold px-3 py-2">Article</th>
                  <th className="text-right font-semibold px-3 py-2 whitespace-nowrap">Quantity (kg)</th>
                  <th className="text-right font-semibold px-3 py-2 whitespace-nowrap">Value (INR)</th>
                  <th className="text-left font-semibold px-3 py-2">Last saved</th>
                  {showActions ? <th className="px-3 py-2"><span className="sr-only">Actions</span></th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.projection_id} className="border-t border-[var(--surface-divider)] hover:bg-[var(--surface-subtle)]">
                    <td className="px-3 py-2 font-mono tabular-nums">{p.projection_id}</td>
                    <td className="px-3 py-2">{p.customer_name}</td>
                    <td className="px-3 py-2">
                      {p.article_name}
                      {p.item_type ? (
                        <span className="ml-1.5 text-[10px] uppercase font-mono text-[var(--text-muted)]">{p.item_type}</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatKg(p.quantity_kg)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatInr(p.value_inr)}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-[var(--text-secondary)]">
                      {p.updated_at ? (
                        <>{formatWhen(p.updated_at)}<span className="text-[var(--text-muted)]"> · {p.updated_by} (edited)</span></>
                      ) : (
                        <>{formatWhen(p.created_at)}<span className="text-[var(--text-muted)]"> · {p.created_by}</span></>
                      )}
                    </td>
                    {showActions ? (
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <span className="inline-flex gap-1.5">
                          {canEdit ? (
                            <button type="button" className={ROW_BTN} onClick={() => setEditing({ mode: "edit", projection: p })}
                              aria-label={`Edit projection ${p.projection_id}`}>Edit</button>
                          ) : null}
                          {canDelete ? (
                            <button type="button" className={ROW_DANGER_BTN} onClick={() => setDeleting(p)}
                              aria-label={`Delete projection ${p.projection_id}`}>Delete</button>
                          ) : null}
                        </span>
                      </td>
                    ) : null}
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={showActions ? 7 : 6} className="px-3 py-8 text-center text-[var(--text-muted)]">
                      {loading ? "Loading…"
                        : error ? "Nothing to show."
                        : search ? `No projection matches "${search}".`
                        : canCreate ? "No projections yet. Use New projection to add the first one."
                        : "No projections yet."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
              {rows.length > 0 && data ? (
                <tfoot>
                  <tr className="border-t-2 border-[var(--aws-border-strong)] bg-[var(--surface-subtle)] font-semibold">
                    <td className="px-3 py-2" colSpan={3}>
                      Total{search ? " (matching the search)" : ""} · {total} projection{total === 1 ? "" : "s"}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatKg(data.totals.quantity_kg)}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatInr(data.totals.value_inr)}</td>
                    <td colSpan={showActions ? 2 : 1} />
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </section>

          {total > PAGE_SIZE ? (
            <div className="mt-3 flex items-center justify-end gap-3 text-[12px] text-[var(--text-secondary)]">
              <span>Page {page} of {pages}</span>
              <button type="button" className={PLAIN_BTN} disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Previous</button>
              <button type="button" className={PLAIN_BTN} disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          ) : null}
        </>
      )}

      {editing ? (
        <ProjectionDialog
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={saved}
        />
      ) : null}

      {deleting ? (
        <DeleteDialog projection={deleting} onClose={() => setDeleting(null)} onDeleted={deleted} />
      ) : null}
    </ProjectionsChrome>
  );
}

// ── New / Edit ──────────────────────────────────────────────────────────────

function Field({ label, htmlFor, required, hint, children }: {
  label: string; htmlFor?: string; required?: boolean; hint?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={htmlFor} className="block text-[12px] font-semibold text-[var(--text-secondary)] mb-1">
        {label}{required ? <span className="text-[var(--aws-error)]"> *</span> : null}
      </label>
      {children}
      {hint ? <div className="mt-1 text-[11px] text-[var(--text-muted)]">{hint}</div> : null}
    </div>
  );
}

/** Closes on Escape unless something inside (the article list) used it first. */
function useEscape(onEscape: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape, enabled]);
}

function ProjectionDialog({ editing, onClose, onSaved }: {
  editing: Editing;
  onClose: () => void;
  onSaved: (p: Projection, created: boolean) => void;
}) {
  const isEdit = editing.mode === "edit";
  const [form, setForm] = useState<ProjectionFormInput>(
    editing.mode === "edit" ? formFromProjection(editing.projection) : BLANK_PROJECTION_FORM,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<keyof ProjectionFormInput | null>(null);
  useEscape(onClose, !saving);

  const set = (key: "customerName" | "quantityKg" | "valueInr") => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setError(null);
    setErrorField(null);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const checked = checkProjectionForm(form);
    if (!checked.ok) { setError(checked.message); setErrorField(checked.field); return; }
    setSaving(true);
    setError(null);
    setErrorField(null);
    try {
      const saved = editing.mode === "edit"
        ? await updateProjection(editing.projection.projection_id, checked.body)
        : await createProjection(checked.body);
      onSaved(saved, editing.mode === "create");
    } catch (err) {
      setError(message(err, "Couldn't save the projection."));
      setSaving(false);
    }
  }

  const value = readValueInr(form.valueInr);
  const bad = (field: keyof ProjectionFormInput) =>
    errorField === field ? " border-[var(--aws-error)]" : "";

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-start sm:items-center justify-center p-3 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="projection-title">
      <form onSubmit={submit} noValidate className="bg-white rounded-md shadow-xl w-full max-w-[560px] p-4 sm:p-5">
        <h2 id="projection-title" className="text-[16px] font-semibold text-[var(--text-primary)]">
          {editing.mode === "edit" ? `Edit projection ${editing.projection.projection_id}` : "New projection"}
        </h2>
        <p className="text-[12px] text-[var(--text-secondary)] mt-1 mb-4">
          {isEdit ? "Change any field and save." : "The 8-digit projection ID is given when you save."}
        </p>

        <div className="grid grid-cols-1 gap-3">
          <Field label="Customer name" htmlFor="projection-customer" required>
            <input id="projection-customer" className={`form-input${bad("customerName")}`} autoFocus
              value={form.customerName} onChange={set("customerName")} maxLength={MAX_CUSTOMER_NAME} />
          </Field>

          <Field
            label="Article name"
            required
            hint={form.article
              ? <>Picked from the article master{form.article.item_type ? ` · ${form.article.item_type.toUpperCase()}` : ""}</>
              : form.articleText.trim()
                ? <span className="text-[var(--aws-error)]">Pick the article from the list.</span>
                : "Type part of the name, then pick it from the list."}
          >
            <SearchSelect<ArticleOption>
              value={form.articleText}
              onChange={(text) => {
                setForm((f) => ({ ...f, articleText: text, article: null }));
                setError(null);
                setErrorField(null);
              }}
              onPick={(o) => {
                setForm((f) => ({
                  ...f, articleText: o.particulars,
                  article: { sku_id: o.sku_id, particulars: o.particulars, item_type: o.item_type },
                }));
                setError(null);
                setErrorField(null);
              }}
              load={(q, signal) => searchProjectionArticles(q, signal)}
              getKey={(o) => String(o.sku_id)}
              getLabel={(o) => o.particulars}
              renderOption={(o) => (
                <>
                  <span className="truncate">{o.particulars}</span>
                  <span className="ml-auto shrink-0 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                    {o.item_type || "—"}{o.item_group ? ` · ${o.item_group}` : ""}
                  </span>
                </>
              )}
              className={`form-input${bad("article")}`}
              placeholder="Type to search articles…"
              ariaLabel="Article name"
              emptyText="No article matches. Check the spelling."
              menuWidth={520}
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Quantity (kg)" htmlFor="projection-qty" required>
              <input id="projection-qty" className={`form-input no-spinner${bad("quantityKg")}`} inputMode="decimal"
                placeholder="e.g. 440" value={form.quantityKg} onChange={set("quantityKg")} />
            </Field>
            <Field label="Value in INR" htmlFor="projection-value" required
              hint={value !== null && form.valueInr.trim() ? formatInr(value) : null}>
              <input id="projection-value" className={`form-input no-spinner${bad("valueInr")}`} inputMode="decimal"
                placeholder="e.g. 352000" value={form.valueInr} onChange={set("valueInr")} />
            </Field>
          </div>
        </div>

        {error ? (
          <div role="alert" className="mt-3 border border-[var(--aws-error)] bg-[#fdf3f1] text-[var(--aws-error)] text-[13px] rounded-[2px] px-3 py-2">
            {error}
          </div>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={PLAIN_BTN} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={PRIMARY_BTN} disabled={saving}>
            {saving ? "Saving…" : isEdit ? "Save changes" : "Save projection"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ── Delete ──────────────────────────────────────────────────────────────────

function DeleteDialog({ projection, onClose, onDeleted }: {
  projection: Projection;
  onClose: () => void;
  onDeleted: (p: Projection) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEscape(onClose, !busy);

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteProjection(projection.projection_id);
      onDeleted(projection);
    } catch (e) {
      setError(message(e, "Couldn't delete the projection."));
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/45 flex items-start sm:items-center justify-center p-3 overflow-y-auto" role="alertdialog" aria-modal="true" aria-labelledby="delete-projection-title">
      <div className="bg-white rounded-md shadow-xl w-full max-w-[460px] p-4 sm:p-5">
        <h2 id="delete-projection-title" className="text-[16px] font-semibold text-[var(--text-primary)]">
          Delete projection {projection.projection_id}?
        </h2>
        <p className="text-[13px] text-[var(--text-secondary)] mt-2">
          {projection.customer_name} · {projection.article_name} · {formatKg(projection.quantity_kg)} kg ·{" "}
          {formatInr(projection.value_inr)}
        </p>
        <p className="text-[12px] text-[var(--text-muted)] mt-2">
          It is taken off the list and out of the totals.
        </p>

        {error ? (
          <div role="alert" className="mt-3 border border-[var(--aws-error)] bg-[#fdf3f1] text-[var(--aws-error)] text-[13px] rounded-[2px] px-3 py-2">
            {error}
          </div>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={PLAIN_BTN} onClick={onClose} disabled={busy} autoFocus>Cancel</button>
          <button type="button" className={DANGER_BTN} onClick={() => void confirm()} disabled={busy}>
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}
