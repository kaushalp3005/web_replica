import { forwardCollections } from "@/lib/server/collections";

// A party's WhatsApp messages — the payment-due message sent from the screen,
// the gentle reminders the backend sends by itself, and the customer's replies:
//
//   POST /api/collections/whatsapp?party=<party key>   send the due message now;
//                                                      body: { "invoice_numbers": ["…", "…"] } (optional)
//   GET  /api/collections/whatsapp?party=<party key>   the messages, newest first
//
// The party travels in the query string, not the path, ON PURPOSE: the
// catch-all `/api/:path*` rewrite in next.config.ts wins over dynamic route
// segments and would send the request to the ERP backend. Sending a message
// to a customer needs the same permission as calling them. See
// forwardCollections() for the rest — including who it is recorded as sent by.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const missing = (what: string) => Response.json({ detail: `${what} is required.` }, { status: 400 });

export async function POST(request: Request): Promise<Response> {
  const party = new URL(request.url).searchParams.get("party")?.trim();
  if (!party) return missing("party");
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  // Only strings go on; the backend joins, tidies and checks them.
  const invoices = Array.isArray(body?.invoice_numbers)
    ? body.invoice_numbers.filter((n): n is string => typeof n === "string").slice(0, 30)
    : [];
  return forwardCollections(request, "call", "POST", `/parties/${encodeURIComponent(party)}/whatsapp/due`, {
    invoice_numbers: invoices,
  });
}

export async function GET(request: Request): Promise<Response> {
  const party = new URL(request.url).searchParams.get("party")?.trim();
  if (!party) return missing("party");
  return forwardCollections(request, "view", "GET", `/parties/${encodeURIComponent(party)}/whatsapp`);
}
