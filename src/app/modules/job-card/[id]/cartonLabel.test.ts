// node "src/app/modules/job-card/[id]/cartonLabel.test.ts"
import {
  cartonSticker, cartonStickerDocument, dmartBrandStickerSvg, ean13Modules, ean13Svg, ean13Valid,
  fmtDmy, importedStickerSvg, istTodayYmd, money, netLine, trimNum, expiryYmd,
  type CartonLabelData, type Measure,
} from "./cartonLabel.ts";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { failures++; console.error(`FAIL ${name}\n  got  ${g}\n  want ${w}`); }
}
function throws(name: string, fn: () => unknown, needle: string) {
  try { fn(); failures++; console.error(`FAIL ${name}: did not throw`); }
  catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (!m.includes(needle)) { failures++; console.error(`FAIL ${name}: threw "${m}"`); }
  }
}

// ── Use-by: every pair printed on the BarTender files of 30 Nov 2026 ─────────
const expiry = (packing: string, months: number) => fmtDmy(expiryYmd(packing, months));
check("roasted pumpkin 100 g, 9 months", expiry("2026-11-28", 9), "27/08/2027");
check("5-in-1, 9 months", expiry("2026-11-26", 9), "25/08/2027");
check("chia 200 g, 9 months", expiry("2026-11-22", 9), "21/08/2027");
check("pumpkin 200 g (April file), 9 months", expiry("2026-04-25", 9), "24/01/2027");
check("watermelon 100 g, 9 months", expiry("2026-11-21", 9), "20/08/2027");
check("unroasted pumpkin, 6 months", expiry("2026-11-28", 6), "27/05/2027");
check("unroasted watermelon, 6 months", expiry("2026-11-27", 6), "26/05/2027");
check("prunes, 6 months", expiry("2026-11-20", 6), "19/05/2027");
check("blueberry, 9 months", expiry("2026-11-24", 9), "23/08/2027");
check("month end clamps (EDATE): 31 May + 9 → 28 Feb − 1", expiry("2026-05-31", 9), "27/02/2027");
check("leap year clamp: 31 Aug 2027 + 6 → 29 Feb 2028 − 1", expiry("2027-08-31", 6), "28/02/2028");
check("1st of a month rolls back into the previous one", expiry("2026-12-01", 6), "31/05/2027");
check("not a date", expiryYmd("2026-02-30", 6), "");
check("no shelf life", expiryYmd("2026-11-28", 0), "");
check("dd/mm/yyyy", fmtDmy("2026-11-05"), "05/11/2026");
check("IST today rolls over at 18:30 UTC", [istTodayYmd(new Date("2026-11-30T18:29:00Z")), istTodayYmd(new Date("2026-11-30T18:30:00Z"))], ["2026-11-30", "2026-12-01"]);

// ── Net weight and MRP lines, as printed ─────────────────────────────────────
check("DMart 100 g x 50", netLine("dmart_brand", 100, 50), "Net Weight : 100 g x 50 packets = 5 kg");
check("DMart 200 g x 50", netLine("dmart_brand", 200, 50), "Net Weight : 200 g x 50 packets = 10 kg");
check("imported 24 x 100 g", netLine("imported", 100, 24), "NET QUANTITY : 24Nos. * 100g = 2.4kg");
check("imported 30 x 200 g", netLine("imported", 200, 30), "NET QUANTITY : 30Nos. * 200g = 6kg");
check("imported 50 x 100 g (abjosh)", netLine("imported", 100, 50), "NET QUANTITY : 50Nos. * 100g = 5kg");
check("part carton", netLine("dmart_brand", 100, 37), "Net Weight : 100 g x 37 packets = 3.7 kg");
check("odd pack size rounds on whole grams", netLine("dmart_brand", 12.5, 3), "Net Weight : 12.5 g x 3 packets = 0.038 kg");
check("trimNum", [trimNum(5), trimNum(2.4), trimNum(10), trimNum(0.1 + 0.2)], ["5", "2.4", "10", "0.3"]);
check("money", [money(150), money(150 * 50), money(205 * 50), money(48)], ["150.00", "7500.00", "10250.00", "48.00"]);

// ── EAN-13: the bars must be the BarTender file's own ────────────────────────
for (const e of ["8906064917464", "8906064917501", "8906064915019", "8906064917747"]) check(`valid ${e}`, ean13Valid(e), true);
check("bad check digit", ean13Valid("8906064917465"), false);
check("12 digits", ean13Valid("890606491746"), false);
check("95 modules", ean13Modules("8906064917464").length, 95);

function runs(mods: string): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < mods.length;) {
    if (mods[i] !== "1") { i++; continue; }
    let j = i; while (mods[j] === "1") j++;
    out.push([i, j - i]); i = j;
  }
  return out;
}
function fromSvg(rects: [number, number][], x0: number, xLast: number): [number, number][] {
  const m = (xLast - x0) / 94; // first and last bars are single modules at 0 and 94
  return rects.map(([x, w]) => [Math.round((x - x0) / m), Math.round(w / m)]);
}
const BLUEBERRY_BARS: [number, number][] = [[9.7,0.63],[10.95,0.63],[13.46,0.63],[14.71,1.25],[16.59,0.63],[18.46,1.88],[20.97,0.63],[22.22,2.5],[25.35,0.63],[27.23,1.88],[31.61,0.63],[32.86,0.63],[34.11,0.63],[36.62,1.25],[38.49,0.63],[39.74,0.63],[41,1.88],[43.5,0.63],[45.38,1.25],[47.88,1.25],[49.76,0.63],[52.26,0.63],[54.14,0.63],[55.39,1.88],[58.52,0.63],[59.77,0.63],[62.9,0.63],[64.15,1.88],[67.28,0.63],[68.54,0.63]];
const SLICED_BARS: [number, number][] = [[9.7,0.63],[10.95,0.63],[13.46,0.63],[14.71,1.25],[16.59,0.63],[18.47,1.88],[20.98,0.63],[22.23,2.51],[25.36,0.63],[27.24,1.88],[31.63,0.63],[32.88,0.63],[34.14,0.63],[36.64,1.25],[38.52,0.63],[39.78,0.63],[41.03,1.88],[43.54,0.63],[45.42,1.25],[47.92,1.25],[49.8,0.63],[51.68,1.88],[54.19,1.88],[57.32,0.63],[58.57,1.25],[61.08,1.25],[62.96,1.88],[65.47,0.63],[67.35,0.63],[68.6,0.63]];
check("blueberry 8906064917464 bars = BarTender's", runs(ean13Modules("8906064917464")), fromSvg(BLUEBERRY_BARS, 9.7, 68.54));
check("sliced cranberry 8906064915019 bars = BarTender's", runs(ean13Modules("8906064915019")), fromSvg(SLICED_BARS, 9.7, 68.6));
throws("invalid EAN refused", () => ean13Modules("8906064917465"), "Not a valid EAN-13");
const barSvg = ean13Svg("8906064917464", 9.7, 87.58, 0.626, 6.7, 8.36, 4.3);
check("13 digits printed under the bars", (barSvg.match(/<text /g) ?? []).length, 13);
check("leading digit sits left of the bars, as on the original (x 5.1)", /<text x="5\.09\d" [^>]*>8</.test(barSvg), true);

// ── The sticker data ─────────────────────────────────────────────────────────
const PUMPKIN: CartonLabelData = {
  label_format: "dmart_brand", name_on_label: "HEALTHY CHOICE ROASTED PUMPKIN SEEDS - 100 g",
  pack_size_g: 100, packets_per_carton: 50, mrp: 150, shelf_life_months: 9,
  importer_name: null, importer_address: null, importer_fssai: null, country_of_origin: null, ean_code: null,
};
const BLUEBERRY: CartonLabelData = {
  label_format: "imported", name_on_label: "DRIED BLUEBERRY", pack_size_g: 100, packets_per_carton: 24,
  mrp: null, shelf_life_months: 9, importer_name: "Tajir Pvt. Ltd,",
  importer_address: "Adie Mansion,1st Floor ,334 Maulana Shaukat Ali\nRoad,Greater Mumbai 400007,Maharashtra",
  importer_fssai: "10012022000597", country_of_origin: "USA", ean_code: "8906064917464",
};
const p = cartonSticker(PUMPKIN, { batchNo: "  B  SB28K60150 ", packingYmd: "2026-11-28", packets: 50 });
check("pumpkin sticker = the BarTender file", [p.batchNo, p.packingDate, p.useBy, p.mrpEach, p.mrpTotal, p.netLine],
  ["B SB28K60150", "28/11/2026", "27/08/2027", "150.00", "7500.00", "Net Weight : 100 g x 50 packets = 5 kg"]);
const part = cartonSticker(PUMPKIN, { batchNo: "B SB28K60150", packingYmd: "2026-11-28", packets: 20 });
check("a part carton recomputes MRP total and net", [part.mrpTotal, part.netLine], ["3000.00", "Net Weight : 100 g x 20 packets = 2 kg"]);
const b = cartonSticker(BLUEBERRY, { batchNo: "B-JK24", packingYmd: "2026-11-24", packets: 24 });
check("blueberry sticker = the BarTender file", [b.useBy, b.netLine, b.mrpEach, b.importerAddress.length],
  ["23/08/2027", "NET QUANTITY : 24Nos. * 100g = 2.4kg", null, 2]);
const threeLines = cartonSticker({ ...BLUEBERRY, importer_address: "a\nb\nc" }, { batchNo: "X", packingYmd: "2026-11-24", packets: 24 });
check("a third address line joins the second (two fit)", threeLines.importerAddress, ["a", "b c"]);
throws("no batch", () => cartonSticker(PUMPKIN, { batchNo: " ", packingYmd: "2026-11-28", packets: 50 }), "batch number");
throws("no date", () => cartonSticker(PUMPKIN, { batchNo: "B1", packingYmd: "", packets: 50 }), "packing date");
throws("0 packets", () => cartonSticker(PUMPKIN, { batchNo: "B1", packingYmd: "2026-11-28", packets: 0 }), "Packets per carton");
throws("fractional packets", () => cartonSticker(PUMPKIN, { batchNo: "B1", packingYmd: "2026-11-28", packets: 2.5 }), "Packets per carton");
throws("DMart brand without MRP", () => cartonSticker({ ...PUMPKIN, mrp: null }, { batchNo: "B1", packingYmd: "2026-11-28", packets: 50 }), "no MRP");
throws("imported with a bad EAN", () => cartonSticker({ ...BLUEBERRY, ean_code: "8906064917465" }, { batchNo: "B1", packingYmd: "2026-11-28", packets: 24 }), "EAN");

// ── SVG ──────────────────────────────────────────────────────────────────────
// A crude measurer: 0.6 em per character. Enough to exercise the squeeze.
const measure: Measure = (t, size) => t.length * size * 0.6;
const art = { fssaiLogo: '<svg viewBox="0 0 1 1"></svg>', handlingIcons: '<svg viewBox="0 0 1 1"></svg>', stackingHeight: '<svg viewBox="0 0 1 1"></svg>' };
const ps = dmartBrandStickerSvg(p, measure);
check("square 101.6 mm", ps.includes('width="101.6mm" height="101.6mm"'), true);
// DMART Label.pdf, line for line.
for (const t of [">BATCH NO<", ">PACKAGING DATE<", ">USE BY<", ">B SB28K60150<", ">28/11/2026<", ">27/08/2027<",
  ">HEALTHY CHOICE ROASTED PUMPKIN SEEDS - 100 g<", ">M.R.P. ₹ (Inclusive of all taxes) =<",
  ">₹ 150.00 Each x 50 packets = ₹ 7500.00<", ">Net Weight : 100 g x 50 packets = 5 kg<",
  ">Packed By - Candor Foods Pvt. Ltd.<", ">Plot No. A-185, TTC Industrial Area,<", ">MIDC, Khairne,Navi Mumbai - 400709,<",
  ">Maharashtra.<", ">FSSAI Lic. No. 11521998000014<", ">Phone No. : 022-71230555<",
  ">Email ID : SUGGESTION@DMARTINDIA.COM<", ">NON RETAIL CONTAINER<"]) {
  check(`DMart sticker prints "${t}"`, ps.includes(t), true);
}
check("phone comes before e-mail, as the format", ps.indexOf("Phone No.") < ps.indexOf("Email ID"), true);
check("regular weight throughout, not bold", ps.includes('font-weight="bold"'), false);
check("set in Swiss 721 Medium, Arial after it", ps.includes("font-family=\"&#39;Swiss721 Md BT&#39;, &#39;Swiss721 BT&#39;") && ps.includes("Arial"), true);
check("every line at the format's 96.3 % width", (ps.match(/matrix\(0\.963 0 0 1 /g) ?? []).length, (ps.match(/<text /g) ?? []).length);
check("font sizes as the PDF (16.05 / 14.32 / 14.58 / 9.65 / 21.31 pt)",
  ["5.662", "5.052", "5.144", "3.404", "7.518"].every((mm) => ps.includes(`font-size="${mm}"`)), true);
check("batch block on the format's baselines (+0.8 mm centring)",
  ["10.76", "17.11", "23.45"].every((y) => ps.includes(` 5.87 ${y})"`)), true);
check("two 1 pt rules", (ps.match(/height="0\.353"/g) ?? []).length, 2);
check("Medium weight by a hairline outline when Swiss 721 Medium is not installed",
  (ps.match(/ stroke="#000" stroke-width="/g) ?? []).length, (ps.match(/<text /g) ?? []).length);
check("no outline when it is", dmartBrandStickerSvg(p, measure, null, false).includes(' stroke="#000"'), false);
check("a long name is squeezed to the width, not cut", /textLength="[\d.]+"[^>]*>HEALTHY CHOICE ROASTED PUMPKIN/.test(ps), true);
const shortName = dmartBrandStickerSvg({ ...p, name: "CHIA" }, measure);
check("a short name is left alone", /textLength[^>]*>CHIA</.test(shortName), false);
const bs = importedStickerSvg(b, measure, art);
for (const t of ["DRIED BLUEBERRY", "Packed &amp; Marketed By : Candor Foods Pvt. Ltd,", "Imported By : Tajir Pvt. Ltd,",
  "LIC NO. 10012022000597", "Country Of Origin - USA", "NET QUANTITY : 24Nos. * 100g = 2.4kg", "B-JK24", "23/08/2027",
  "NOT FOR RETAIL SALE", "STORE IN A COOL, DRY &amp; HYGIENIC PLACE."]) {
  check(`imported sticker prints "${t}"`, bs.includes(t), true);
}
check("imported sticker has no MRP", bs.includes("M.R.P"), false);
check("artwork placed 3 times (2 FSSAI logos + icons + stacking = 4)", (bs.match(/<svg x=/g) ?? []).length, 4);
check("no origin line when the master has none", importedStickerSvg({ ...b, countryOfOrigin: null }, measure, art).includes("Country Of Origin"), false);
const evil = dmartBrandStickerSvg({ ...p, batchNo: `<script>"&'` }, measure);
check("typed text is escaped", [evil.includes("<script>"), evil.includes("&lt;script&gt;&quot;&amp;&#39;")], [false, true]);

// ── Print document ───────────────────────────────────────────────────────────
// ── Per-carton QR ───────────────────────────────────────────────────────────
const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 25 25"><path d="M0 0h1v1H0z"/></svg>';
const withBox = (id: string) => cartonSticker(PUMPKIN, { batchNo: "B SB28K60150", packingYmd: "2026-11-28", packets: 50, boxId: ` ${id} ` });
check("the box id is carried, trimmed", withBox("12345678-8").boxId, "12345678-8");
check("no box id → null", p.boxId, null);
const q1 = dmartBrandStickerSvg(withBox("12345678-8"), measure, QR);
check("DMart sticker places the QR bottom right, where the format's sample is",
  q1.includes('<svg x="72.54" y="60.01" width="22.9" height="22.9" '), true);
check("no caption under it (the format has none)", />12345678-8<\/text>/.test(q1), false);
check("no QR when there is no box id", dmartBrandStickerSvg(p, measure, QR).includes('<svg x="72.54"'), false);
check("lines beside the QR stop short of it", /textLength="[\d.]+"[^>]*>Plot No\. A-185/.test(q1), true);
check("without a QR the same line has the full width",
  /textLength="[\d.]+"[^>]*>Plot No\. A-185/.test(dmartBrandStickerSvg(p, measure, null)), false);
const bq = importedStickerSvg({ ...b, boxId: "12345678-9" }, measure, art, QR);
check("imported sticker puts the QR top left, where the logo was", bq.includes('<svg x="2.6" y="1.2" width="16.8" height="16.8" '), true);
check("its name moves right of the QR, box id under the name",
  [/<text x="60" [^>]*>DRIED BLUEBERRY</.test(bq), />12345678-9<\/text>/.test(bq)], [true, true]);

// ── Print document ───────────────────────────────────────────────────────────
const doc = cartonStickerDocument([q1, dmartBrandStickerSvg(withBox("12345678-9"), measure, QR), dmartBrandStickerSvg(withBox("12345678-10"), measure, QR)]);
check("one page per carton", (doc.match(/class="pg"/g) ?? []).length, 3);
check("each page its own QR, in order (the encoder input differs per carton)",
  [doc.indexOf(q1) >= 0, (doc.match(/<svg x="72\.54"/g) ?? []).length], [true, 3]);
check("page is 101.6 mm square", doc.includes("@page{size:101.6mm 101.6mm;margin:0}"), true);
check("no script in the print document", /<script/i.test(doc), false);
check("no cartons, no pages", (cartonStickerDocument([]).match(/class="pg"/g) ?? []).length, 0);

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("cartonLabel: all checks passed");
