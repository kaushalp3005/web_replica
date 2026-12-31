// What a form is still waiting for, shown beside a save button that is disabled until the
// form is complete. Quiet on purpose: on a new form this is a to-do list, not an error.

export function FormBlockers({ lead, items, className }: {
  lead: string;
  items: readonly string[];
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <div role="status"
      className={`rounded-md border border-[var(--aws-border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-[13px] text-[var(--text-secondary)] ${className ?? ""}`}>
      <p className="font-semibold text-[var(--text-primary)] mb-1">{lead}</p>
      <ul className="list-disc pl-5 space-y-0.5">
        {items.map((item, i) => <li key={`${i}:${item}`}>{item}</li>)}
      </ul>
    </div>
  );
}
