// node "src/app/modules/job-card/[id]/boxLabel.test.ts"
import { boxLabel, boxLabelHtml, fmtKg, istDate, labelCustomer, splitArticle } from "./boxLabel.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}

// Customer — DMart spellings as job_card_v2.customer_name holds them (30 Nov 2026).
const dm = (name: string, shared = false) => {
  const c = labelCustomer(name, shared);
  return [c.kind, c.heading, c.sub, c.dc];
};
check("DMart DC in brackets", dm("Avenue Supermarts Limited ( Indore)"), ["dmart", "DMart", "Avenue Supermarts Ltd", "Indore"]);
check("Ltd. spelling, 'DC' dropped", dm("Avenue Supermarts Ltd. ( DC HYD )"), ["dmart", "DMart", "Avenue Supermarts Ltd", "HYD"]);
check("'Dc' with double space", dm("Avenue Supermarts Ltd. ( Dc  Kheda)"), ["dmart", "DMart", "Avenue Supermarts Ltd", "Kheda"]);
check("'Dc' word kept out of a DC that starts with it", dm("Avenue Supermarts Limited (Dc Antariksh )"), ["dmart", "DMart", "Avenue Supermarts Ltd", "Antariksh"]);
check("DC with a number", dm("Avenue Supermarts Limited ( Haryana 9841 )"), ["dmart", "DMart", "Avenue Supermarts Ltd", "Haryana 9841"]);
check("any case", dm("AVENUE SUPERMARTS LIMITED (Pune)"), ["dmart", "DMart", "Avenue Supermarts Ltd", "Pune"]);
check("written as DMart / D-Mart", [dm("DMart")[0], dm("D-Mart Bhiwandi")[0], dm("D Mart")[0]], ["dmart", "dmart", "dmart"]);
check("no DC given", dm("Avenue Supermarts Limited"), ["dmart", "DMart", "Avenue Supermarts Ltd", null]);
check("merged process card: no DC (it feeds several)", dm("Avenue Supermarts Limited (Andra Pradesh)", true), ["dmart", "DMart", "Avenue Supermarts Ltd", null]);
check("other customer keeps its own name, spaces tidied",
  dm("Nature's Basket  Limited (Howrah)"), ["other", "Nature's Basket Limited (Howrah)", null, null]);
check("a 'mart' inside another word is not DMart", dm("Walmart India")[0], "other");
check("internal SO", dm("Candor Foods Pvt Ltd (Internal SO)")[0], "other");
check("no customer", dm("  ")[0], "none");

// Article
check("DMart article code split off", splitArticle("Premia Trail Mix 100g (100005227)"), { name: "Premia Trail Mix 100g", code: "100005227" });
check("no code", splitArticle("Premia Cashew Black Pepper 100 Gm"), { name: "Premia Cashew Black Pepper 100 Gm", code: null });
check("a short number in brackets is part of the name", splitArticle("Almonds (250)"), { name: "Almonds (250)", code: null });
check("blank", splitArticle(null), { name: "", code: null });

check("kg", [fmtKg(10), fmtKg("10.600"), fmtKg(10.125), fmtKg(null), fmtKg("")], ["10 kg", "10.6 kg", "10.125 kg", null, null]);
check("IST date rolls past midnight UTC", [istDate("2026-11-29T19:00:00Z"), istDate("2026-11-30T05:00:00+00:00"), istDate(null)],
  ["30/11/26", "30/11/26", null]);

// Whole label
const ctx = {
  customerName: "Avenue Supermarts Limited ( Indore)", article: "Card article", entity: "cfpl",
  jobCardId: 91839784, soNumbers: ["PO/00884"], sharedAcrossCards: false,
};
const box = {
  box_id: "48213307-12", fg_sku_name: "Premia Nuts & Seeds Mix 100g (100005422)", sfg_code: "SFG-AFGHANBLAC",
  net_weight: "10.000", gross_weight: 10.6, units: 100, batch_code: " Batch 3 ", created_at: "2026-11-30T06:30:00Z",
};
const l = boxLabel(box, ctx);
check("label fields", l, {
  qr: "48213307-12",
  customer: { kind: "dmart", heading: "DMart", sub: "Avenue Supermarts Ltd", dc: "Indore" },
  article: "Premia Nuts & Seeds Mix 100g", articleCode: "100005422", contents: "SFG-AFGHANBLAC", entity: "CFPL",
  boxNo: "12", net: "10 kg", gross: "10.6 kg", count: "100", batch: "Batch 3", date: "30/11/26",
  jobCard: "91839784", so: "PO/00884", boxId: "48213307-12",
});
check("the QR is the bare box id (what the SFG scan-in reads)", l.qr, box.box_id);
check("box without its own article takes the card's", boxLabel({ ...box, fg_sku_name: null }, ctx).article, "Card article");
check("contents left out when it is the article", boxLabel({ ...box, sfg_code: "Premia Nuts & Seeds Mix 100g" }, ctx).contents, null);
check("several SOs (merged card): none printed", boxLabel(box, { ...ctx, soNumbers: ["A", "B"] }).so, null);
check("no weight/count/batch: left blank", (({ gross, count, batch, date }) => [gross, count, batch, date])(
  boxLabel({ box_id: "1-1", net_weight: 5 }, ctx)), [null, null, null, null]);

const html = boxLabelHtml({ ...l, article: `<b>"A&B"</b>` }, "<svg/>");
check("text is escaped", html.includes("&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;"), true);
check("DMart heading and DC on the label", [html.includes(">DMart<"), html.includes("DC Indore")], [true, true]);
check("blank rows are left out", boxLabelHtml(boxLabel({ box_id: "1-1", net_weight: 5 }, ctx), "").includes("Gross"), false);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("boxLabel: all checks passed");
