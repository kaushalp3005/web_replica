// Manage Quality rows (the job card's ⋮ menu): the saved quality annexure
// rows, the fields an edit may change, and the PATCH body it sends (only what
// changed). Routes: PATCH / DELETE /job-cards-v2/{id}/{path}/{row id}, the
// PATCH bodies being router.py's *PatchRequest models. Plain TS, no imports.

export type FieldKind = "bool" | "number" | "int" | "text";
export type FieldSpec = { key: string; label: string; kind: FieldKind; required?: boolean };
type Row = Record<string, unknown>;

export type QualityRowKind = {
  key: "metal" | "weight" | "environment" | "loss";
  title: string;
  /** Where the job card detail carries the rows. */
  detailKey: "annexure_a_b_metal_detection" | "annexure_b_weight_checks"
    | "annexure_c_environment" | "annexure_d_loss_reconciliation";
  idKey: string;
  path: string;
  fields: FieldSpec[];
  summary: (row: Row) => string;
};

function txt(v: unknown): string {
  return v == null ? "" : String(v).trim();
}
function verdict(v: unknown): string {
  return v === true ? "pass" : v === false ? "fail" : "—";
}

export const QUALITY_ROW_KINDS: QualityRowKind[] = [
  {
    key: "metal", title: "Metal checks", detailKey: "annexure_a_b_metal_detection",
    idKey: "detection_id", path: "metal-detection",
    fields: [
      { key: "fe_pass", label: "FE", kind: "bool" },
      { key: "nfe_pass", label: "NFE", kind: "bool" },
      { key: "ss_pass", label: "SS", kind: "bool" },
      { key: "failed_units", label: "Failed units", kind: "int" },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    summary: (r) => `${txt(r.check_type).replace(/_/g, " ") || "check"} · FE ${verdict(r.fe_pass)} · NFE ${verdict(r.nfe_pass)} · SS ${verdict(r.ss_pass)} · failed ${txt(r.failed_units) || "0"}`,
  },
  {
    key: "weight", title: "Weight checks", detailKey: "annexure_b_weight_checks",
    idKey: "check_id", path: "weight-checks",
    fields: [
      { key: "net_weight", label: "Net weight", kind: "number" },
      { key: "gross_weight", label: "Gross weight", kind: "number" },
      { key: "leak_test_pass", label: "Leak test", kind: "bool" },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    summary: (r) => `Sample ${txt(r.sample_number) || "?"} · net ${txt(r.net_weight) || "—"} · gross ${txt(r.gross_weight) || "—"} · leak ${verdict(r.leak_test_pass)}`,
  },
  {
    key: "environment", title: "Environment", detailKey: "annexure_c_environment",
    idKey: "env_id", path: "environment",
    fields: [
      { key: "value", label: "Value", kind: "text" },
      { key: "unit", label: "Unit", kind: "text" },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    summary: (r) => `${txt(r.parameter_name) || "parameter"}: ${[txt(r.value) || "—", txt(r.unit)].filter(Boolean).join(" ")}`,
  },
  {
    key: "loss", title: "Loss reconciliation", detailKey: "annexure_d_loss_reconciliation",
    idKey: "recon_id", path: "loss-reconciliation",
    fields: [
      { key: "actual_loss_qty", label: "Actual loss", kind: "number" },
      { key: "remarks", label: "Remarks", kind: "text" },
    ],
    summary: (r) => `${txt(r.loss_category).replace(/_/g, " ") || "loss"}: actual ${txt(r.actual_loss_qty) || "—"} ${txt(r.uom)}`.trim(),
  },
];

export function rowId(kind: QualityRowKind, row: Row): string | null {
  const v = row[kind.idKey];
  return v == null || v === "" ? null : String(v);
}

/** The edit form's starting text for each field. */
export function draftOf(fields: FieldSpec[], row: Row): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = row[f.key];
    out[f.key] = f.kind === "bool" ? (v === true ? "pass" : v === false ? "fail" : "") : txt(v);
  }
  return out;
}

function parse(f: FieldSpec, raw: string): { value: unknown; error: string | null } {
  const s = raw.trim();
  if (f.kind === "bool") return { value: s === "pass" ? true : s === "fail" ? false : null, error: null };
  if (f.kind === "text") return { value: s || null, error: null };
  if (f.kind === "int") {
    const n = Number(s);
    if (!s || !Number.isInteger(n) || n < 0) return { value: null, error: `${f.label} must be a whole number, 0 or more.` };
    return { value: n, error: null };
  }
  if (!s) return { value: null, error: f.required ? `${f.label} is needed.` : null };
  const n = Number(s);
  if (!Number.isFinite(n)) return { value: null, error: `${f.label} must be a number.` };
  return { value: n, error: null };
}

function same(f: FieldSpec, a: unknown, b: unknown): boolean {
  if (a == null || a === "") return b == null;
  if (b == null) return false;
  if (f.kind === "number" || f.kind === "int") return Number(a) === Number(b);
  if (f.kind === "text") return txt(a) === b;
  return a === b;
}

/** PATCH body with only the fields the edit changed, or the first error. */
export function patchBody(
  fields: FieldSpec[],
  row: Row,
  draft: Record<string, string>,
): { body: Record<string, unknown>; error: string | null } {
  const body: Record<string, unknown> = {};
  for (const f of fields) {
    const { value, error } = parse(f, draft[f.key] ?? "");
    if (error) return { body: {}, error };
    if (!same(f, row[f.key], value)) body[f.key] = value;
  }
  return { body, error: null };
}
