"use client";

// Summary beside a Material In row's articles: the receipt's details as the
// Stores team filled them in, the PO's amounts and weights, and the approval
// when one is recorded.

import { type PoLineOut, type PoListItem, type ReceiptSummary, fmtCur, fmtNum } from "@/lib/po";
import { dayLabel, dayTimeLabel, money, receivingSteps, weights } from "./_poSummary";

type Tone = "grey" | "blue" | "green" | "amber";

const TONES: Record<Tone, { background: string; color: string; border: string }> = {
  grey: { background: "var(--surface-disabled)", color: "var(--text-secondary)", border: "1px solid var(--aws-border)" },
  blue: { background: "#eaf0fb", color: "#2c5fa8", border: "1px solid #c3d4f0" },
  green: { background: "#eaf6ed", color: "var(--text-success)", border: "1px solid #b6dbb1" },
  amber: { background: "#fbf3e7", color: "#9a5b00", border: "1px solid #f0cfa0" },
};

function Chip({ tone, label, children }: { tone: Tone; label?: string; children: React.ReactNode }) {
  return (
    <span className="inline-block max-w-full break-words text-[11px] px-1.5 py-0.5 rounded-sm" style={TONES[tone]}>
      {label ? <span className="opacity-70">{label}: </span> : null}
      <span className="font-semibold">{children}</span>
    </span>
  );
}

// A row of labelled chips; a blank value has none, and an empty row is left out.
function ChipRow({ tone, items }: { tone: Tone; items: [string, string | null | undefined][] }) {
  const filled = items.filter(([, v]) => v);
  if (filled.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {filled.map(([label, v]) => <Chip key={label} tone={tone} label={label}>{v}</Chip>)}
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-[var(--aws-border)] rounded-md p-3 space-y-2">
      <h3 className="text-[11px] uppercase tracking-wide font-bold text-[var(--text-muted)]">{title}</h3>
      {children}
    </section>
  );
}

function Figure({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <span className="font-semibold text-[var(--text-primary)] text-right tabular-nums">{value}</span>
    </div>
  );
}

function Steps({ title, color, mark, tone, steps }: { title: string; color: string; mark: string; tone: Tone; steps: string[] }) {
  if (steps.length === 0) return null;
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide font-bold mb-1" style={{ color }}>{title}</p>
      <div className="flex flex-wrap gap-1">
        {steps.map((s) => <Chip key={s} tone={tone}>{mark} {s}</Chip>)}
      </div>
    </div>
  );
}

const kg = (n: number | null) => (n == null ? "—" : `${fmtNum(n)} kg`);

export function PoSummaryCards({
  row, lines, receipt,
}: {
  row: PoListItem;
  lines?: PoLineOut[];
  receipt?: ReceiptSummary;
}) {
  const r = receipt?.receiving;
  const m = money(row);
  const w = weights(lines, receipt?.lines);
  const steps = r ? receivingSteps(r) : null;
  // Two grid cells of the expanded row (_MaterialInList's PoDetail): Summary
  // (with Approval Info when set), then Financial Summary.
  return (
    <>
    <div className="space-y-3 min-w-0">
      <Card title="Summary">
        <p className="text-[var(--text-secondary)]">
          {row.vendor_supplier_name || "—"}
          {r?.customer_party_name && r.customer_party_name !== row.vendor_supplier_name ? ` / ${r.customer_party_name}` : ""}
        </p>
        {/* Inward: when its first box was entered (the ERP keeps no other inward date). */}
        <ChipRow tone="grey" items={[
          ["PO date", row.po_date ? dayLabel(row.po_date) : null],
          ["Inward", receipt?.inward_at ? dayTimeLabel(receipt.inward_at) : null],
        ]} />
        {r && steps ? (
          <>
            <ChipRow tone="grey" items={[["From", r.source_location], ["Warehouse", r.warehouse]]} />
            <ChipRow tone="grey" items={[["Invoice", r.invoice_number], ["Challan", r.challan_number], ["LR", r.lr_number]]} />
            <ChipRow tone="blue" items={[["Inward authority", r.inward_authority], ["Purchased by", r.purchased_by]]} />
            <ChipRow tone="blue" items={[["Vehicle", r.vehicle_number], ["Transporter", r.transporter_name]]} />
            <ChipRow tone="green" items={[["GRN", r.grn_number], ["GRN date", r.system_grn_date ? dayTimeLabel(r.system_grn_date) : null]]} />
            <Steps title="Completed" color="var(--text-success)" mark="✓" tone="green" steps={steps.done} />
            <Steps title="Pending" color="#9a5b00" mark="•" tone="amber" steps={steps.due} />
          </>
        ) : null}
        {row.narration ? (
          <p className="pt-1.5 border-t border-[var(--aws-border)] break-words">
            <span className="text-[var(--text-muted)]">Remark: </span>{row.narration}
          </p>
        ) : null}
      </Card>

      {r?.approved_by || r?.approved_at ? (
        <Card title="Approval Info">
          <Figure label="Approved By" value={r.approved_by || "—"} />
          <Figure label="Approved At" value={dayTimeLabel(r.approved_at)} />
        </Card>
      ) : null}
    </div>

    <div className="space-y-3 min-w-0">
      <Card title="Financial Summary">
        <Figure label="PO Value" value={fmtCur(m.value)} />
        <Figure label="Tax" value={fmtCur(m.tax)} />
        {m.charges ? <Figure label="Charges & Round Off" value={fmtCur(m.charges)} /> : null}
        <Figure label="Total Amount" value={fmtCur(m.total)} />
        <div className="border-t border-[var(--aws-border)]" />
        <Figure label="PO Quantity" value={fmtNum(w.quantity)} />
        <Figure label="Articles" value={fmtNum(w.articles)} />
        <Figure label="Boxes" value={fmtNum(w.boxes)} />
        <Figure label="Total Net Weight" value={kg(w.net)} />
        <Figure label="Total Gross Weight" value={kg(w.gross)} />
      </Card>
    </div>
    </>
  );
}
