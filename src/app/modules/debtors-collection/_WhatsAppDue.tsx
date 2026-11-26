"use client";

// WhatsApp inside the "Call now" sheet: "Send due message" opens a short form
// for the invoice numbers — none, one or several, one per box — and Send then
// sends the party the approved "Payment due" template: the outstanding, the
// date promised on the latest call, and every invoice number, comma-separated
// on its "Invoice number" line. Under it, the party's recent WhatsApp
// messages: what went out, and what the customer tapped or wrote back.
//
// The gentle reminders are not sent from here: the backend sends them by
// itself every 3 days after a call in which the customer gave a date, up to
// that date. They show up in the list below like everything else.

import { useEffect, useId, useRef, useState } from "react";
import { formatAsOf, type DpdParty } from "@/lib/debtors";
import {
  MAX_INVOICE_CHARS, fetchWhatsAppMessages, joinInvoices, sendDueMessage, type SentDueMessage, type WhatsAppMessage,
} from "@/lib/debtor-calls";
import { Pill } from "./_ui";

const SHOWN = 5;
const MAX_ROWS = 30;
const FIELD =
  "h-9 w-full min-w-0 px-3 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none focus:border-[var(--aws-orange)] focus:shadow-[0_0_0_1px_var(--aws-orange)]";
const GREEN =
  "inline-flex items-center gap-2 h-9 px-4 rounded-[2px] bg-[#1a7f4b] text-[13px] font-semibold text-white hover:bg-[#156a3e] disabled:opacity-50 disabled:hover:bg-[#1a7f4b]";

function WhatsAppIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="w-4 h-4">
      <path d="M2.5 13.5 3.4 10.6A5.5 5.5 0 1 1 5.6 12.7Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

/** "12 Dec, 10:30 am" in the viewer's own time zone. */
function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function describe(m: WhatsAppMessage): string {
  if (m.direction === "in") {
    if (m.kind === "tap") return m.tap === "paid" ? "Customer tapped “Already paid”" : "Customer tapped “Talk to accounts”";
    if (m.kind === "photo") return m.text ? `Customer sent a photo: “${m.text}”` : "Customer sent a photo";
    return `Customer wrote: “${m.text ?? ""}”`;
  }
  const what = m.kind === "reminder" ? "Gentle reminder" : m.kind === "due" ? "Due message" : "Message";
  if (m.status === "failed") return `${what} failed${m.error ? `: ${m.error}` : ""}`;
  return `${what} sent${m.invoiceNumber ? ` · invoice ${m.invoiceNumber}` : ""}`;
}

/** Mount with `key={party.id}` so each party starts afresh. */
export function WhatsAppDue({
  party,
  canSend,
  sendable,
}: {
  party: DpdParty;
  /** The user may send messages (the same permission as placing calls). */
  canSend: boolean;
  /** The party has a number to message; without one the button stays off. */
  sendable: boolean;
}) {
  const formId = useId();
  // null: the form is closed. Otherwise one box per invoice number.
  const [invoices, setInvoices] = useState<string[] | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<SentDueMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<WhatsAppMessage[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  // The box to focus once it has rendered: a new one, or the first on opening.
  const focusNext = useRef<number | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchWhatsAppMessages(party.id, ctrl.signal)
      .then((items) => {
        setMessages(items);
        setLoadError(null);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setLoadError(err instanceof Error ? err.message : "Couldn't load the messages.");
      });
    return () => ctrl.abort();
  }, [party.id, version]);

  useEffect(() => {
    if (focusNext.current === null) return;
    boxes.current[focusNext.current]?.focus();
    focusNext.current = null;
  }, [invoices]);

  function open() {
    setError(null);
    setSent(null);
    focusNext.current = 0;
    setInvoices([""]);
  }

  function setBox(i: number, value: string) {
    setInvoices((list) => (list ? list.map((v, j) => (j === i ? value : v)) : list));
  }

  function addBox() {
    if (!invoices || invoices.length >= MAX_ROWS) return;
    focusNext.current = invoices.length;
    setInvoices([...invoices, ""]);
  }

  function removeBox(i: number) {
    if (!invoices) return;
    focusNext.current = Math.max(0, i - 1);
    setInvoices(invoices.length > 1 ? invoices.filter((_, j) => j !== i) : [""]);
  }

  async function send() {
    if (!invoices) return;
    setSending(true);
    setError(null);
    try {
      setSent(await sendDueMessage(party, invoices));
      setInvoices(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the message.");
    } finally {
      setSending(false);
      setVersion((v) => v + 1);
    }
  }

  const joined = invoices ? joinInvoices(invoices) : "";
  const tooLong = joined.length > MAX_INVOICE_CHARS;
  const shown = (messages ?? []).slice(0, SHOWN);

  return (
    <div className="rounded-md border border-[var(--aws-border)] px-3 py-3">
      <p className="text-[11px] font-medium text-[var(--text-secondary)]">WhatsApp</p>

      {canSend ? (
        <>
          <p className="mt-1 text-[12px] leading-[17px] text-[var(--text-secondary)]">
            Sends the <span className="font-medium text-[var(--text-primary)]">Payment due</span> message with the
            outstanding amount, the date promised on the last call and the invoice numbers you add. The customer can
            tap “Already paid” or “Talk to accounts”.
          </p>
          {sent && !invoices ? (
            <p role="status" className="mt-2 text-[12px] text-[var(--text-primary)]">
              {sent.isTest ? <><Pill>Test mode</Pill>{" "}</> : null}
              Sent to {sent.to}
              {sent.promiseDate ? ` · promised date ${formatAsOf(sent.promiseDate)}` : " · no promised date yet"}
              {sent.invoiceNumber ? ` · invoice ${sent.invoiceNumber}` : ""}
            </p>
          ) : null}

          {invoices ? (
            <form
              aria-labelledby={`${formId}-label`}
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
              className="mt-2.5 rounded-[2px] bg-[var(--surface-subtle)] border border-[var(--surface-divider)] px-2.5 py-2.5"
            >
              <p id={`${formId}-label`} className="text-[11px] font-medium text-[var(--text-secondary)]">
                Invoice numbers <span className="font-normal text-[var(--text-muted)]">(optional — add one per box)</span>
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {invoices.map((value, i) => (
                  <li key={i} className="flex items-center gap-1.5">
                    <input
                      ref={(el) => {
                        boxes.current[i] = el;
                      }}
                      type="text"
                      value={value}
                      onChange={(e) => setBox(i, e.target.value)}
                      onKeyDown={(e) => {
                        // Enter in the last box adds another rather than sending.
                        if (e.key === "Enter" && i === invoices.length - 1 && value.trim()) {
                          e.preventDefault();
                          addBox();
                        }
                      }}
                      maxLength={100}
                      autoComplete="off"
                      aria-label={`Invoice number ${i + 1}`}
                      placeholder={i === 0 ? "e.g. CF/2026/0458" : "Another invoice number"}
                      className={FIELD}
                    />
                    {invoices.length > 1 || value ? (
                      <button
                        type="button"
                        onClick={() => removeBox(i)}
                        aria-label={`Remove invoice number ${i + 1}`}
                        className="shrink-0 w-8 h-9 rounded-[2px] text-[16px] leading-none text-[var(--text-muted)] hover:bg-white hover:text-[var(--text-primary)]"
                      >
                        ×
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
              {invoices.length < MAX_ROWS ? (
                <button
                  type="button"
                  onClick={addBox}
                  className="mt-1.5 text-[12px] font-medium text-[var(--aws-link)] hover:underline"
                >
                  + Add another invoice
                </button>
              ) : null}
              <p className={`mt-2 text-[12px] break-words ${tooLong ? "text-[#b0280e]" : "text-[var(--text-secondary)]"}`}>
                The message will say: <span className="font-medium">Invoice number: {joined || "Not available"}</span>
                {tooLong ? ` — too long for one message (${joined.length}/${MAX_INVOICE_CHARS} characters).` : null}
              </p>
              {error ? <p role="alert" className="mt-2 text-[12px] text-[#b0280e] break-words">{error}</p> : null}
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <button type="submit" disabled={sending || tooLong} className={GREEN}>
                  <WhatsAppIcon />
                  {sending ? "Sending…" : "Send"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvoices(null);
                    setError(null);
                  }}
                  disabled={sending}
                  className="h-9 px-4 rounded-[2px] border border-[var(--aws-border-strong)] bg-white text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <>
              <button type="button" onClick={open} disabled={!sendable} className={`mt-2.5 ${GREEN}`}>
                <WhatsAppIcon />
                Send due message
              </button>
              {!sendable ? (
                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">Needs a phone number on file for this party.</p>
              ) : null}
            </>
          )}
        </>
      ) : null}

      <div className={canSend ? "mt-3 pt-2.5 border-t border-[var(--surface-divider)]" : "mt-1"}>
        <p className="text-[11px] text-[var(--text-muted)]">
          Gentle reminders go out by themselves every 3 days after a call where the customer gave a date, until that
          date.
        </p>
        {loadError ? (
          <p className="mt-1.5 text-[12px] text-[var(--text-secondary)] break-words">{loadError}</p>
        ) : messages === null ? (
          <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">Loading messages…</p>
        ) : shown.length === 0 ? (
          <p className="mt-1.5 text-[12px] text-[var(--text-secondary)]">No WhatsApp messages yet.</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {shown.map((m) => (
              <li key={m.id} className="flex items-baseline justify-between gap-3 text-[12px] leading-[17px]">
                <span
                  className={`min-w-0 break-words ${
                    m.direction === "in" ? "font-medium text-[var(--text-primary)]" : m.status === "failed" ? "text-[#b0280e]" : "text-[var(--text-secondary)]"
                  }`}
                >
                  {m.isTest ? <span className="text-[var(--text-muted)]">[test] </span> : null}
                  {describe(m)}
                </span>
                <span className="shrink-0 tabular-nums text-[11px] text-[var(--text-muted)]">{when(m.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
