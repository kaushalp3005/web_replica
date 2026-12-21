"use client";

// Printable Delivery Challan + tear-off Gate Pass for an outward. The format is
// the inter-unit transfer's (transfer/dc/[transferId]/_DeliveryChallan.tsx):
// the same header, FROM / TO block, item table, cut line and gate pass, 10 items
// to a challan page, inline styles so the print matches the screen.
//
// What differs is what an outward is. It goes to a CUSTOMER, so TO is the
// customer's name and address as typed at Print DC, never a site looked up in
// the site table; FROM is our site the goods leave from. It is numbered by its
// invoice, carries the transporter and LR number, and its lines are the scanned
// boxes added up by article (boxes, units, gross and net kg). Weights print to
// the gram on the gate pass as well, so its lines add up to its total. The
// customer signs for the goods, so there is a receiver's signature beside ours.
//
// Pure document: rendered by dc/[id]/page.tsx, which also prints it.

import { displaySite, siteAddress } from "@/lib/sites";
import { dcTotals, type DcLine } from "@/lib/outward-rules";

export interface OutwardChallanProps {
  outwardId: number;
  invoiceNumber: string;
  /** The day the outward was opened, as printed. */
  date: string;
  /** Our site the goods leave from, by any spelling the site table knows. */
  fromSite: string;
  customerName: string;
  /** As typed; line breaks are kept. */
  customerAddress: string;
  vehicleNumber: string;
  transporterName: string;
  driverName: string;
  driverPhone: string;
  lrNumber: string;
  preparedBy: string;
  lines: DcLine[];
}

const MAROON = "#8B4049";
const ITEMS_PER_PAGE = 10;
const COLS = 7;
const LEFT = Math.ceil(COLS / 2);
const RIGHT = Math.floor(COLS / 2);
// Gate pass: S.No, Item Description, Boxes, Units, Net Wt.
const GATE_WIDTHS = ["8%", "40%", "16%", "16%", "20%"];
const GATE_COLS = GATE_WIDTHS.length;

const kg3 = (n: number) => n.toLocaleString("en-IN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const count = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-IN"));
const orDash = (s: string) => s.trim() || "—";

export function OutwardChallan(props: OutwardChallanProps) {
  const { outwardId, invoiceNumber, date, fromSite, customerName, customerAddress, vehicleNumber,
    transporterName, driverName, driverPhone, lrNumber, preparedBy, lines } = props;

  const totals = dcTotals(lines);
  // A site with no address on file (Savla Bond, Unazo) prints its name only.
  const from = { name: displaySite(fromSite) || fromSite, address: siteAddress(fromSite) };

  const pages: DcLine[][] = [];
  for (let i = 0; i < lines.length; i += ITEMS_PER_PAGE) pages.push(lines.slice(i, i + ITEMS_PER_PAGE));
  if (pages.length === 0) pages.push([]);

  const td: React.CSSProperties = { border: "1px solid #000", padding: "3px 5px", fontSize: "11px" };
  const th: React.CSSProperties = { ...td, background: "#e0e0e0", fontWeight: 700, textAlign: "center" };
  const small: React.CSSProperties = { fontSize: "10px", color: "#666" };

  const renderHeader = (pageNum: number) => (
    <thead>
      <tr><td colSpan={COLS} style={{ borderBottom: "2px solid #000", padding: "6px 0", textAlign: "center" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/candor_logo.jpg" alt="Candor Foods" style={{ height: "56px", margin: "0 auto", display: "block" }} />
        <div style={{ fontSize: "20px", fontWeight: 700, color: MAROON }}>CANDOR FOODS</div>
        <div style={{ fontSize: "14px", letterSpacing: "2px" }}>DELIVERY CHALLAN</div>
        {pageNum > 1 && <div style={{ fontSize: "11px" }}>Page {pageNum}</div>}
      </td></tr>
      <tr>
        <td colSpan={LEFT} style={{ ...td, fontWeight: 600 }}>Invoice No: {invoiceNumber}</td>
        <td colSpan={RIGHT} style={{ ...td, fontWeight: 600 }}>Date: {date}</td>
      </tr>
      <tr>
        <td colSpan={LEFT} style={td}>Outward No: {outwardId}</td>
        <td colSpan={RIGHT} style={td}>LR No: {orDash(lrNumber)}</td>
      </tr>
      <tr>
        <td colSpan={LEFT} style={{ ...td, verticalAlign: "top" }}>
          <div style={small}>FROM: Candor Foods</div>
          <div style={{ fontWeight: 700 }}>{from.name}</div>
          <div style={small}>{from.address}</div>
        </td>
        <td colSpan={RIGHT} style={{ ...td, verticalAlign: "top" }}>
          <div style={small}>TO: Customer</div>
          <div style={{ fontWeight: 700 }}>{customerName}</div>
          <div style={{ ...small, whiteSpace: "pre-line", wordBreak: "break-word" }}>{customerAddress}</div>
        </td>
      </tr>
      <tr>
        <td colSpan={LEFT} style={td}>Vehicle No: {orDash(vehicleNumber)}</td>
        <td colSpan={RIGHT} style={td}>Transporter: {orDash(transporterName)}</td>
      </tr>
      <tr>
        <td colSpan={LEFT} style={td}>Driver Name: {orDash(driverName)}</td>
        <td colSpan={RIGHT} style={td}>Driver Phone: {orDash(driverPhone)}</td>
      </tr>
      <tr>
        <th style={th}>S.No</th>
        <th style={{ ...th, textAlign: "left" }}>Item Description</th>
        <th style={th}>Category</th>
        <th style={th}>No. of Boxes</th>
        <th style={th}>Units</th>
        <th style={th}>Gross Wt (kg)</th>
        <th style={th}>Net Wt (kg)</th>
      </tr>
    </thead>
  );

  return (
    <div className="dc-print-content" style={{ width: "100%", background: "#fff", padding: "0.5cm 1.25cm" }}>
      {/* A. Delivery Challan pages */}
      {pages.map((pageLines, pageIdx) => {
        const isLast = pageIdx === pages.length - 1;
        return (
          <div key={pageIdx} className="dc-page" style={{ pageBreakAfter: isLast ? "auto" : "always" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "auto" }}>
              {renderHeader(pageIdx + 1)}
              <tbody>
                {pageLines.map((line, i) => {
                  const globalIndex = pageIdx * ITEMS_PER_PAGE + i;
                  return (
                    <tr key={globalIndex}>
                      <td style={{ ...td, textAlign: "center" }}>{globalIndex + 1}</td>
                      <td style={{ ...td, wordBreak: "break-word" }}>{line.article}</td>
                      <td style={{ ...td, textAlign: "center" }}>{line.category}</td>
                      <td style={{ ...td, textAlign: "center", fontWeight: 700 }}>{count(line.boxes)}</td>
                      <td style={{ ...td, textAlign: "center" }}>{count(line.units)}</td>
                      <td style={{ ...td, textAlign: "right" }}>{kg3(line.gross_weight)}</td>
                      <td style={{ ...td, textAlign: "right", fontWeight: 700 }}>{kg3(line.net_weight)}</td>
                    </tr>
                  );
                })}

                {isLast && (
                  <>
                    <tr style={{ background: "#f0ebe3", fontWeight: 700 }}>
                      <td colSpan={3} style={td}>TOTAL ({lines.length} item(s)):</td>
                      <td style={{ ...td, textAlign: "center" }}>{count(totals.boxes)}</td>
                      <td style={{ ...td, textAlign: "center" }}>{count(totals.units)}</td>
                      <td style={{ ...td, textAlign: "right" }}>{kg3(totals.gross_weight)}</td>
                      <td style={{ ...td, textAlign: "right" }}>{kg3(totals.net_weight)}</td>
                    </tr>
                    <tr>
                      <td colSpan={LEFT} style={{ ...td, padding: "14px 5px" }}>Auth Sign : _________________________</td>
                      <td colSpan={RIGHT} style={{ ...td, padding: "14px 5px" }}>Receiver&rsquo;s Sign &amp; Stamp : ______________</td>
                    </tr>
                    <tr><td colSpan={COLS} style={{ ...td, fontStyle: "italic", textAlign: "center", color: "#666" }}>
                      This is a computer-generated delivery challan.
                    </td></tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        );
      })}

      {/* B. CUT HERE */}
      <div style={{ position: "relative", borderTop: "2px dashed #999", margin: "16px 0", pageBreakBefore: "avoid" }}>
        <span style={{ position: "absolute", left: "50%", top: "-10px", transform: "translateX(-50%)", background: "#fff", padding: "0 8px", fontSize: "11px", color: "#999" }}>✂ CUT HERE</span>
      </div>

      {/* C. Gate Pass. The transfer's splits its columns evenly; here the item gets
          the room, so a long article name stays on one line and the pass stays short. */}
      <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", pageBreakInside: "avoid" }}>
        <colgroup>
          {GATE_WIDTHS.map((width, i) => <col key={i} style={{ width }} />)}
        </colgroup>
        <tbody>
          <tr><td colSpan={GATE_COLS} style={{ border: "1px solid #000", background: "#f0f0f0", padding: "6px", textAlign: "center" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/candor_logo.jpg" alt="Candor Foods" style={{ height: "44px", verticalAlign: "middle", marginRight: "8px" }} />
            <span style={{ fontSize: "18px", fontWeight: 700, color: MAROON, verticalAlign: "middle" }}>CANDOR FOODS - GATE PASS</span>
          </td></tr>
          <tr>
            <td colSpan={2} style={td}>Invoice No: {invoiceNumber}</td>
            <td style={td}>Date: {date}</td>
            <td colSpan={2} style={td}>Vehicle: {orDash(vehicleNumber)} / {orDash(driverName)}</td>
          </tr>
          <tr>
            <td colSpan={2} style={td}>From: {from.name}</td>
            <td colSpan={3} style={{ ...td, wordBreak: "break-word" }}>To: {customerName}</td>
          </tr>
          <tr><td colSpan={GATE_COLS} style={{ ...td, background: "#fdf8f4", color: MAROON, fontWeight: 700, textAlign: "center" }}>ITEMS SUMMARY</td></tr>
          <tr>
            <th style={th}>S.No</th>
            <th style={{ ...th, textAlign: "left" }}>Item Description</th>
            <th style={th}>Boxes</th>
            <th style={th}>Units</th>
            <th style={th}>Net Wt (Kg)</th>
          </tr>
          {lines.map((line, i) => (
            <tr key={i}>
              <td style={{ ...td, textAlign: "center" }}>{i + 1}</td>
              <td style={{ ...td, wordBreak: "break-word" }}>{line.article}</td>
              <td style={{ ...td, textAlign: "center" }}>{count(line.boxes)}</td>
              <td style={{ ...td, textAlign: "center" }}>{count(line.units)}</td>
              <td style={{ ...td, textAlign: "right" }}>{kg3(line.net_weight)}</td>
            </tr>
          ))}
          <tr style={{ background: "#f0ebe3", fontWeight: 700 }}>
            <td colSpan={2} style={td}>Total Items: {lines.length}</td>
            <td style={{ ...td, textAlign: "center" }}>{count(totals.boxes)}</td>
            <td style={{ ...td, textAlign: "center" }}>{count(totals.units)}</td>
            <td style={{ ...td, textAlign: "right" }}>{kg3(totals.net_weight)}</td>
          </tr>
          <tr>
            <td colSpan={2} style={{ ...td, padding: "16px 5px" }}>Security Sign: ______________</td>
            <td colSpan={3} style={{ ...td, padding: "16px 5px" }}>Driver Sign: ______________</td>
          </tr>
          <tr><td colSpan={GATE_COLS} style={{ ...td, fontSize: "10px", color: "#666", textAlign: "center" }}>
            Present this gate pass at security gate • Prepared by: {orDash(preparedBy)} • Boxes: {totals.boxes}
          </td></tr>
        </tbody>
      </table>

      {/* D. Print stylesheet — plain global <style> (this codebase doesn't use styled-jsx) */}
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4; margin: 0; }
        @media print {
          body * { visibility: hidden; }
          .dc-print-content, .dc-print-content * { visibility: visible; }
          .dc-print-content { position: absolute; top: 0; left: 0; width: 100%; }
          .dc-screen-only { display: none !important; }
          /* The app's grey page colour would print as a band below the document. */
          html, body { background: #fff !important; }
          body, * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }
        @media screen { body { background: #f5f5f5; } }
      ` }} />
    </div>
  );
}
