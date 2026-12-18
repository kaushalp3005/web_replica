"use client";

// Dialogs opened from the job card's ⋮ menu (2026-12-17; both were alert()
// stubs before):
//   Edit header         → PATCH /job-cards-v2/{id} (router PatchJobCardV2Request);
//                         the server allows it up to material_received.
//   Manage Quality rows → PATCH / DELETE /job-cards-v2/{id}/{annexure}/{row id}
//                         for metal checks, weight checks, environment and
//                         loss reconciliation (adding stays on the Quality tab).

import { type FormEvent, useEffect, useState } from "react";
import { apiFetch, readApiErrorMessage } from "@/lib/auth";
import { friendlyApiError } from "@/lib/apiErrors";
import {
  QUALITY_ROW_KINDS,
  draftOf,
  patchBody,
  rowId,
  type FieldSpec,
  type QualityRowKind,
} from "@/lib/job-card-quality-rows";
import { ActionButton } from "../_ActionButton";

type Row = Record<string, unknown>;

/** job_card_v2.PATCHABLE_STATUSES on the server. */
export const HEADER_PATCHABLE_STATUSES: ReadonlySet<string> =
  new Set(["locked", "unlocked", "assigned", "material_received"]);

const HEADER_FIELDS: FieldSpec[] = [
  { key: "customer_name", label: "Customer", kind: "text" },
  { key: "batch_number", label: "Batch no.", kind: "text" },
  { key: "planned_qty_kg", label: "Planned kg", kind: "number", required: true },
  { key: "planned_qty_units", label: "Planned units", kind: "number" },
];

const INPUT_CLS =
  "w-full h-8 px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] " +
  "outline-none focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e] disabled:bg-[var(--surface-disabled)]";

function DialogShell({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      // Full screen on a phone, a centred dialog from md up.
      className="fixed inset-0 z-50 bg-black/40 flex items-stretch md:items-center justify-center md:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="bg-white w-full md:max-w-[640px] md:rounded-md md:shadow-xl flex flex-col max-h-screen md:max-h-[90vh] overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--aws-border)]">
          <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 md:w-7 md:h-7 flex items-center justify-center rounded-sm hover:bg-[var(--surface-subtle)] text-[var(--text-secondary)]"
          >
            ×
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">{children}</div>
      </div>
    </div>
  );
}

function FieldInput({ field, value, onChange, disabled }: {
  field: FieldSpec;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="block min-w-0">
      <span className="block text-[11px] font-semibold text-[var(--text-primary)] mb-1">{field.label}</span>
      {field.kind === "bool" ? (
        <select className={INPUT_CLS} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">—</option>
          <option value="pass">Pass</option>
          <option value="fail">Fail</option>
        </select>
      ) : (
        <input
          className={INPUT_CLS}
          value={value}
          disabled={disabled}
          inputMode={field.kind === "text" ? undefined : field.kind === "int" ? "numeric" : "decimal"}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}

function ErrorLine({ msg }: { msg: string | null }) {
  return msg ? <p className="text-[12px] text-[var(--aws-error)] mt-2">{msg}</p> : null;
}

export function EditHeaderDialog({ jobCardId, current, onClose, onSaved }: {
  jobCardId: number;
  current: Row;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(() => draftOf(HEADER_FIELDS, current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    const { body, error: bad } = patchBody(HEADER_FIELDS, current, draft);
    if (bad) { setError(bad); return; }
    if (Object.keys(body).length === 0) { onClose(); return; }
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/production/job-cards-v2/${jobCardId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
      onSaved();
    } catch (err) {
      setError(friendlyApiError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogShell title="Edit header" onClose={onClose}>
      <form onSubmit={save}>
        <p className="text-[12px] text-[var(--text-secondary)] mb-3">
          Header fields can change until the card starts. The team is set on the Overview tab.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {HEADER_FIELDS.map((f) => (
            <FieldInput
              key={f.key}
              field={f}
              value={draft[f.key] ?? ""}
              disabled={busy}
              onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))}
            />
          ))}
        </div>
        <ErrorLine msg={error} />
        <div className="flex justify-end gap-2 mt-4">
          <ActionButton variant="secondary" onClick={onClose} disabled={busy}>Cancel</ActionButton>
          <ActionButton type="submit" busy={busy} busyLabel="Saving…">Save</ActionButton>
        </div>
      </form>
    </DialogShell>
  );
}

function QualityRowItem({ jobCardId, kind, row, onChanged }: {
  jobCardId: number;
  kind: QualityRowKind;
  row: Row;
  onChanged: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => draftOf(kind.fields, row));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = rowId(kind, row);
  const url = `/api/v1/production/job-cards-v2/${jobCardId}/${kind.path}/${encodeURIComponent(id ?? "")}`;

  async function send(method: "PATCH" | "DELETE", body: unknown, okMsg: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(url, { method, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(await readApiErrorMessage(res, `HTTP ${res.status}`));
      setEditing(false);
      onChanged(okMsg);
    } catch (err) {
      setError(friendlyApiError(err));
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const { body, error: bad } = patchBody(kind.fields, row, draft);
    if (bad) { setError(bad); return; }
    if (Object.keys(body).length === 0) { setEditing(false); return; }
    void send("PATCH", body, "Row saved.");
  }

  function remove() {
    const reason = window.prompt(`Delete this row?\n\n${kind.summary(row)}\n\nReason:`);
    if (reason == null) return;
    void send("DELETE", reason.trim() ? { reason: reason.trim() } : {}, "Row deleted.");
  }

  return (
    <li className="border border-[var(--aws-border)] rounded-md p-2.5 bg-[var(--surface-subtle)]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 text-[12px] text-[var(--text-primary)] break-words">
          {kind.summary(row)}
          {row.remarks ? <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{String(row.remarks)}</div> : null}
        </div>
        {!editing && id ? (
          <div className="flex gap-1.5 shrink-0">
            <ActionButton variant="secondary" disabled={busy}
              onClick={() => { setDraft(draftOf(kind.fields, row)); setError(null); setEditing(true); }}>
              Edit
            </ActionButton>
            <ActionButton variant="danger" busy={busy} busyLabel="Deleting…" onClick={remove}>Delete</ActionButton>
          </div>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-2">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {kind.fields.map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                value={draft[f.key] ?? ""}
                disabled={busy}
                onChange={(v) => setDraft((d) => ({ ...d, [f.key]: v }))}
              />
            ))}
          </div>
          <div className="flex justify-end gap-2 mt-2">
            <ActionButton variant="secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</ActionButton>
            <ActionButton busy={busy} busyLabel="Saving…" onClick={save}>Save</ActionButton>
          </div>
        </div>
      ) : null}
      <ErrorLine msg={error} />
    </li>
  );
}

export function ManageQualityRowsDialog({ jobCardId, detail, onClose, onChanged }: {
  jobCardId: number;
  detail: Partial<Record<QualityRowKind["detailKey"], Row[] | null | undefined>>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [kindKey, setKindKey] = useState<QualityRowKind["key"]>("metal");
  const [note, setNote] = useState<string | null>(null);
  const kind = QUALITY_ROW_KINDS.find((k) => k.key === kindKey) ?? QUALITY_ROW_KINDS[0];
  const rows = detail[kind.detailKey] ?? [];

  return (
    <DialogShell title="Manage Quality rows" onClose={onClose}>
      <div className="flex flex-wrap gap-1.5 mb-3" role="tablist">
        {QUALITY_ROW_KINDS.map((k) => {
          const n = (detail[k.detailKey] ?? []).length;
          const on = k.key === kindKey;
          return (
            <button
              key={k.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => { setKindKey(k.key); setNote(null); }}
              className={[
                "px-2.5 h-8 text-[12px] rounded-sm border",
                on
                  ? "bg-[#9a393e] border-[#9a393e] text-white"
                  : "bg-white border-[var(--aws-border)] text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]",
              ].join(" ")}
            >
              {k.title} · {n}
            </button>
          );
        })}
      </div>
      {note ? <p className="text-[12px] text-[var(--text-success)] mb-2">{note}</p> : null}
      {rows.length === 0 ? (
        <p className="text-[12px] text-[var(--text-muted)] italic py-4 text-center">
          No {kind.title.toLowerCase()} saved on this card. Add them on the Quality tab.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r, i) => (
            <QualityRowItem
              // Keyed by id + content so a reload after a save resets the row.
              key={`${rowId(kind, r) ?? i}:${JSON.stringify(r)}`}
              jobCardId={jobCardId}
              kind={kind}
              row={r}
              onChanged={(msg) => { setNote(msg); onChanged(); }}
            />
          ))}
        </ul>
      )}
    </DialogShell>
  );
}
