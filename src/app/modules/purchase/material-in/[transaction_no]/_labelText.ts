// Text on a box label that is worth testing on its own (the label itself is
// built in _labelPrint.tsx).

// A section date as the label prints it: dd/mm/yy, like the label's print date.
// A date that isn't year-month-day prints as typed; none prints a dash.
export function labelDate(v: string | null | undefined): string {
  const s = (v ?? "").trim();
  if (!s) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1].slice(-2)}` : s;
}

// "Mfg: 01/12/26 | Exp: 01/06/27", or null (no line) when the box has neither date.
export function mfgExpLine(mfg: string | null | undefined, exp: string | null | undefined): string | null {
  if (!(mfg ?? "").trim() && !(exp ?? "").trim()) return null;
  return `Mfg: ${labelDate(mfg)} | Exp: ${labelDate(exp)}`;
}
