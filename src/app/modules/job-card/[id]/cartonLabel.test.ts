// node "src/app/modules/job-card/[id]/cartonLabel.test.ts"
import {
  apolloStickerSvg, cartonSticker, cartonStickerDocument, cartonStickerSvg, dmartBrandStickerSvg, ean13Modules, ean13Svg, ean13Valid,
  stickerHeightMm,
  fmtDmy, importedStickerSvg, istTodayYmd, money, netLine, trimNum, expiryYmd,
  code128Valid, weightText,
  type CartonLabelData, type Measure,
} from "./cartonLabel.ts";
import {
  CANDOR_COMPLAINTS, HOH_ALLERGY, bigArtDefs, code128Svg, code128Values, code128Widths, isBigArtFormat, stickerSvg, wrap,
  C128_PATTERNS, IMPORTER_NO_CLAIM, monthYear,
} from "./cartonLabelFormats.ts";

const C128_WIDTHS = C128_PATTERNS.map((p) => [...p].reduce((a, c) => a + Number(c), 0));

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
// The MRP is optional in the master (22 Dec 2026): the sticker prints without it.
const noMrp = cartonSticker({ ...PUMPKIN, mrp: null }, { batchNo: "B1", packingYmd: "2026-11-28", packets: 50 });
check("DMart brand without MRP still makes a sticker", [noMrp.mrpEach, noMrp.mrpTotal, noMrp.netLine],
  [null, null, "Net Weight : 100 g x 50 packets = 5 kg"]);
throws("imported with a bad EAN", () => cartonSticker({ ...BLUEBERRY, ean_code: "8906064917465" }, { batchNo: "B1", packingYmd: "2026-11-28", packets: 24 }), "EAN");

// ── SVG ──────────────────────────────────────────────────────────────────────
// A crude measurer: 0.6 em per character. Enough to exercise the squeeze.
const measure: Measure = (t, size) => t.length * size * 0.6;
const art = { fssaiLogo: '<svg viewBox="0 0 1 1"></svg>', handlingIcons: '<svg viewBox="0 0 1 1"></svg>', stackingHeight: '<svg viewBox="0 0 1 1"></svg>' };
const ps = dmartBrandStickerSvg(p, measure);
check("square 101.6 mm", ps.includes('width="101.6mm" height="101.6mm"'), true);
const psNoMrp = dmartBrandStickerSvg(noMrp, measure);
check("DMart brand without MRP: the two M.R.P. lines are left off, the rest prints",
  [psNoMrp.includes("M.R.P."), psNoMrp.includes("Each x"), psNoMrp.includes(">HEALTHY CHOICE ROASTED PUMPKIN SEEDS - 100 g<"),
    psNoMrp.includes(">Net Weight : 100 g x 50 packets = 5 kg<"), psNoMrp.includes(">NON RETAIL CONTAINER<")],
  [false, false, true, true, true]);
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

// ── Del Monte (Candor_Medjoul_Large_500g_Label_4x4.svg, 1 Dec 2026) ─────────
const MEDJOUL: CartonLabelData = {
  label_format: "delmonte", name_on_label: "LARGE\nMEDJOUL DATES 500g", pack_size_g: 500, packets_per_carton: 16,
  mrp: null, shelf_life_months: 6, ean_code: "7290104570551", country_of_origin: "ISRAEL",
  marketer_name: "Del Monte Foods Private Limited",
  marketer_address: "Ground Floor, 31, Sarojini Devi Road, Secunderabad - 500003,\nTelangana",
  marketer_fssai: "10012064000180",
  packer_name: "Candor Foods Private Limited",
  packer_address: "W202A, MIDC, TTC Industrial Area, Khairne, Navi Mumbai, Thane,\nMaharashtra - 400710.",
  packer_fssai: "10016022005363",
  importer_name: "AAT Impex Private Limited",
  importer_address: "BLOCK NO. 981/002, NAVAGAM ROAD, BAREJA, Ahmedabad\nMunicipal Corporation, Ahmedabad, Gujarat - 382425",
  importer_fssai: "10723999000275",
  storage_text: "Store under refrigeration at 2–4 °C.\nFor extended shelf-life can be stored at −18 °C",
};
const dmArt = { ...art, delmonte: { border: "<!--border-->", candorLogo: "<!--logo-->", vegMark: "<!--veg-->",
  fssaiDefs: "<!--fssai-defs-->", stacking: "<!--stacking-->", handlingIcons: "<!--icons-->" } };
check("Del Monte net quantity, as printed", netLine("delmonte", 500, 16), "NET QUANTITY : 16 Nos. × 500 g = 8 kg");
const dm = cartonSticker(MEDJOUL, { batchNo: "JGB14", packingYmd: "2026-07-14", packets: 16, boxId: "90142393-1" });
check("Medjoul sticker = the sample (use-by 6 months − 1 day)", [dm.packingDate, dm.useBy, dm.netLine],
  ["14/07/2026", "13/01/2027", "NET QUANTITY : 16 Nos. × 500 g = 8 kg"]);
check("title on its two lines", dm.titleLines, ["LARGE", "MEDJOUL DATES 500g"]);
check("blocks carried whole", [dm.marketer?.name, dm.marketer?.address.length, dm.packer?.fssai, dm.importer?.fssai],
  ["Del Monte Foods Private Limited", 2, "10016022005363", "10723999000275"]);
check("storage on its two lines", dm.storageLines.length, 2);
throws("no marketer block", () => cartonSticker({ ...MEDJOUL, marketer_name: null }, { batchNo: "B", packingYmd: "2026-07-14", packets: 16 }), "Marketed by");
throws("bad EAN", () => cartonSticker({ ...MEDJOUL, ean_code: "7290104570552" }, { batchNo: "B", packingYmd: "2026-07-14", packets: 16 }), "EAN");
throws("Del Monte layout without its artwork", () => cartonStickerSvg(dm, measure, art, QR), "artwork");
const dmSvg = cartonStickerSvg(dm, measure, dmArt, QR);
for (const t of [">LARGE<", ">MEDJOUL DATES 500g<", ">Marketed by : Del Monte Foods Private Limited<",
  ">Ground Floor, 31, Sarojini Devi Road, Secunderabad - 500003,<", ">Telangana<", ">Lic. No. 10012064000180<",
  ">Packed at : Candor Foods Private Limited<", ">Lic. No. 10016022005363<", ">Imported by : AAT Impex Private Limited<",
  ">Lic. No. 10723999000275<", ">Country of Origin: ISRAEL<", ">Store under refrigeration at 2–4 °C.<",
  ">NET QUANTITY : 16 Nos. × 500 g = 8 kg<", ">BATCH NO.<", ">JGB14<", ">DATE OF PACKAGING<", ">14/07/2026<",
  ">USE BY DATE<", ">13/01/2027<", ">NON RETAIL CONTAINER<"]) {
  check(`Del Monte sticker prints "${t}"`, dmSvg.includes(t), true);
}
check("artwork: border, logo, veg mark, FSSAI defs, stacking, icons",
  ["border", "logo", "veg", "fssai-defs", "stacking", "icons"].every((k) => dmSvg.includes(`<!--${k}-->`)), true);
check("title where the sample has it", [/<text x="61.286" y="7.386" font-size="3.704"[^>]*>LARGE</.test(dmSvg),
  /<text x="61.286" y="11.404" font-size="3.704"[^>]*>MEDJOUL DATES 500g</.test(dmSvg)], [true, true]);
check("text on the sample's baselines", ["16.2", "19.06", "21.92", "25.4", "29.26", "38.46", "42.32", "51.52", "55.38",
  "59.24", "62.1", "65.96", "69.82", "72.68", "75.54", "79.4"].every((y) => dmSvg.includes(` y="${y}" font-size="2.469"`)), true);
check("three FSSAI marks at the sample's places",
  [...dmSvg.matchAll(/<use href="#cl-dm-fssai" x="4.9" y="([\d.]+)" width="6.6" height="3.538"\/>/g)].map((m) => m[1]),
  ["22.612", "35.672", "48.732"]);
check("QR in the sample's QR box (+ its quiet zone)", dmSvg.includes('<svg x="43.438" y="82.508" width="15.778" height="15.778" '), true);
check("barcode digits on the sample's baseline, leading digit end-anchored at 6.903",
  /<text x="6.903" y="97.600" font-size="4.057" font-weight="normal" text-anchor="end">7</.test(dmSvg), true);
const DM_BARS: [number, number][] = [[7.6,0.349],[8.297,0.349],[9.343,0.349],[10.389,0.697],[11.784,0.349],[12.481,1.046],[14.573,0.697],[15.619,0.349],[16.317,0.697],[17.712,0.697],[19.455,0.697],[20.501,0.349],[21.547,1.046],[22.942,0.349],[23.639,0.349],[24.336,0.349],[25.034,0.349],[26.08,1.046],[27.474,0.349],[28.869,0.349],[29.915,1.046],[31.658,0.349],[32.356,0.349],[33.402,1.046],[34.797,0.349],[35.843,1.046],[37.237,0.697],[38.632,0.697],[39.678,0.349],[40.375,0.349]];
check("EAN 7290104570551 bars = the sample's", runs(ean13Modules("7290104570551")), fromSvg(DM_BARS, 7.6, 40.375));
const ourBars = [...dmSvg.matchAll(/<rect x="([\d.]+)" y="81.100" width="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
check("and drawn at the sample's x positions (±0.01 mm)", ourBars.length === DM_BARS.length
  && ourBars.every(([x, w], i) => Math.abs(x - DM_BARS[i][0]) < 0.011 && Math.abs(w - DM_BARS[i][1]) < 0.011), true);
const noImporter = cartonStickerSvg(cartonSticker({ ...MEDJOUL, importer_name: null, importer_address: null, importer_fssai: null },
  { batchNo: "B", packingYmd: "2026-07-14", packets: 16 }), measure, dmArt, null);
check("no importer: no block, two FSSAI marks", [noImporter.includes("Imported by"), (noImporter.match(/<use href/g) ?? []).length], [false, 2]);
const oneLine = cartonStickerSvg(cartonSticker({ ...MEDJOUL, name_on_label: "PRUNES 130g" },
  { batchNo: "B", packingYmd: "2026-07-14", packets: 40 }), measure, dmArt, null);
check("a one-line title sits between the two lines", /<text x="61.286" y="9.395" [^>]*>PRUNES 130g</.test(oneLine), true);
const longTitle = cartonStickerSvg(cartonSticker({ ...MEDJOUL, name_on_label: "ROYAL ARABIAN ZAHIDI DATES\n450g" },
  { batchNo: "B", packingYmd: "2026-07-14", packets: 24 }), measure, dmArt, null);
check("a long title is squeezed to the title width, not cut", /textLength="51.00"[^>]*>ROYAL ARABIAN ZAHIDI DATES</.test(longTitle), true);
check("a short one is left alone", /textLength[^>]*>450g</.test(longTitle), false);

// ── Apollo (photo of the Arabian Dates 500 g carton label, 18 Dec 2026) ─────
const ARABIAN: CartonLabelData = {
  label_format: "apollo", name_on_label: "ARABIAN DATES 500g", pack_size_g: 500, packets_per_carton: 24,
  mrp: null, shelf_life_months: 9, importer_name: null, importer_address: null, importer_fssai: null,
  country_of_origin: null, ean_code: null,
};
check("Apollo net quantity, as printed", netLine("apollo", 500, 24), "NET QTY : 24 NOS* 500 = 12KG");
check("Apollo part carton", netLine("apollo", 500, 13), "NET QTY : 13 NOS* 500 = 6.5KG");
const ap = cartonSticker(ARABIAN, { batchNo: "JL15", packingYmd: "2026-12-15", packets: 24, boxId: "91234567-3" });
check("the photo's dates: 15/12/2026 + 9 months − 1 day = 14/09/2027", [ap.packingDate, ap.useBy], ["15/12/2026", "14/09/2027"]);
check("no EAN or MRP needed, none carried", [ap.ean, ap.mrpEach], [null, null]);
check("even a stray EAN on the row is not carried", cartonSticker({ ...ARABIAN, ean_code: "123" },
  { batchNo: "JL15", packingYmd: "2026-12-15", packets: 24 }).ean, null);
check("Apollo stickers are 4 × 2 in, the others 4 × 4", [stickerHeightMm("apollo"), stickerHeightMm("delmonte"), stickerHeightMm("dmart_brand")],
  [50.8, 101.6, 101.6]);
const apSvg = cartonStickerSvg(ap, measure, art, QR);
check("cartonStickerSvg picks the Apollo layout", apSvg, apolloStickerSvg(ap, measure, QR));
check("101.6 × 50.8 mm", apSvg.includes('width="101.6mm" height="50.8mm" viewBox="0 0 101.6 50.8"'), true);
for (const t of [">ARABIAN DATES 500g<", ">BATCH NO<", ">JL15<", ">PKG. DATE<", ">15/12/2026<", ">EXP. DATE<", ">14/09/2027<",
  ">NET QTY : 24 NOS* 500 = 12KG<"]) {
  check(`Apollo sticker prints "${t}"`, apSvg.includes(t), true);
}
check("three colons lined up at one x", (apSvg.match(/matrix\(0\.7 0 0 1 32\.4 [\d.]+\)"[^>]*>:</g) ?? []).length, 3);
check("five lines on their baselines, bold, condensed to 70 %",
  ["10.3", "18.4", "26.5", "34.6", "42.7"].every((y) => new RegExp(`matrix\\(0\\.7 0 0 1 3 ${y.replace(".", "\\.")}\\)" font-size="7.4" font-weight="bold"`).test(apSvg)), true);
check("veg mark top right, green", [apSvg.includes('<rect x="88.4" y="2.6" width="8" height="8" fill="#fff" stroke="#008000"'),
  apSvg.includes('<circle cx="92.4" cy="6.6" r="2.1" fill="#008000"/>')], [true, true]);
check("the carton's QR under the veg mark, above the NET QTY line",
  apSvg.includes('<svg x="74.4" y="12.6" width="22" height="22" '), true);
check("QR ends 2.8 mm above the NET QTY capitals (42.7 − 0.716 × 7.4), its quiet zone besides",
  Number((42.7 - 0.716 * 7.4 - (12.6 + 22)).toFixed(1)), 2.8);
check("no MRP, barcode or NON RETAIL line", [apSvg.includes("M.R.P"), apSvg.includes("<rect x=\"7."), apSvg.includes("NON RETAIL")],
  [false, false, false]);
check("no QR without a box id", apolloStickerSvg({ ...ap, boxId: null }, measure, QR).includes('<svg x="74.4"'), false);
const longBatch = apolloStickerSvg({ ...ap, batchNo: "BATCH-2026-12-15-LINE-4-SHIFT-B" }, measure, QR);
check("a long batch no. is squeezed to stop short of the QR", /textLength="(\d+\.\d+)"[^>]*>BATCH-2026/.test(longBatch)
  && Number(/textLength="(\d+\.\d+)"[^>]*>BATCH-2026/.exec(longBatch)![1]) * 0.7 <= 74.4 - 1.5 - 34.6 + 0.01, true);
const apDoc = cartonStickerDocument([apSvg], stickerHeightMm("apollo"));
check("Apollo print document is 101.6 × 50.8 mm pages",
  [apDoc.includes("@page{size:101.6mm 50.8mm;margin:0}"), apDoc.includes(".pg{width:101.6mm;height:50.8mm;")], [true, true]);

// ── The label files of 20 Dec 2026 (migration 152; cartonLabelFormats.ts) ───
const C_BASE: CartonLabelData = {
  label_format: "compact", name_on_label: "X", pack_size_g: 100, packets_per_carton: 24, mrp: null, shelf_life_months: 6,
  importer_name: null, importer_address: null, importer_fssai: null, country_of_origin: null, ean_code: null,
};
const W202A = { packer_name: "Candor Foods Private Limited", packer_fssai: "10016022005363",
  packer_address: "W-202A MIDC, TTC Industrial Area, Khairne, Navi Mumbai,Thane, Maharashtra, India - 400710." };
const TRENT = { marketer_name: "Trent Hypermarket Pvt. Ltd.", marketer_fssai: "10017022006910",
  marketer_address: "26th Floor,Vios Tower, New Cuffe Parade, Sewri – Chembur Road, Near\nImax Dome Theatre, Wadala, Mumbai, Maharashtra – 400 037." };
const FABSTA: CartonLabelData = { ...C_BASE, ...W202A, ...TRENT, label_format: "trent_mrp", name_on_label: "Almond Roasted Salted 100 g",
  packets_per_carton: 150, mrp: 155, shelf_life_months: 4, article_no: "1455546", ean_code: "2050007700005",
  packer_caption: "PROCESSED & PACKED BY :", storage_text: "STORE IN A COOL & DRY PLACE. ONCE OPENED, STORE IN AN AIRTIGHT CONTAINER." };
const EZ: CartonLabelData = { ...C_BASE, ...W202A, label_format: "trent_loose", name_on_label: "Ex Pista Roasted Salted Akbari Loose",
  pack_size_g: 1000, packets_per_carton: 10, article_no: "1459065", ean_code: "2050007707479", country_of_origin: "INDIA",
  ingredients: "Inshell Pistachio (98.0%) & Iodized Salt (2%)", packer_caption: "PROCESSED, PACKED& MARKETED BY",
  storage_text: "STORE IN A COOL & DRY PLACE." };
const ALPINO: CartonLabelData = { ...C_BASE, label_format: "copack", name_on_label: "HONEY CHIPOTLE COATED PEANUT 200g", pack_size_g: 200,
  shelf_life_months: 12, ean_code: "8906127551277", country_of_origin: "INDIA", packer_caption: "Packed By",
  packer_name: "Candor Foods Pvt. Ltd,", packer_address: "PLOT NO. W202(A), TTC Industrial Area,\nkhairane, MIDC ,OF THANE BELAPUR ROAD\nNavi Mumbai, Thane, Maharashtra - 400709.",
  packer_fssai: "10016022005363", marketer_name: "ALPINO HEALTH FOODS PVT LTD.",
  marketer_address: "Bungalow no.7 nepolean Estate, Near VR mall\nDumas Roas, Magdalla, Surat 395007 GJ", marketer_fssai: "10716022000249",
  storage_text: "STORE IN A COOL, DRY & HYGIENIC PLACE." };
const at = (row: CartonLabelData, packingYmd: string, packets: number, batchNo = "B-1", extra: object = {}) =>
  cartonSticker(row, { batchNo, packingYmd, packets, boxId: "20261220-17", ...extra });

// Net quantity, as each label file prints it.
check("Trent MRP net (046)", netLine("trent_mrp", 100, 150), "NET QUANTITY .: 15 kg (100g x 150 UNITS)");
check("Trent MRP net (088: 500 g x 35)", netLine("trent_mrp", 500, 35), "NET QUANTITY .: 17.5 kg (500g x 35 UNITS)");
check("Trent loose carton net (036)", netLine("trent_loose", 1000, 10), "NET QUANTITY .: 10 kg (1 kg x 10 units)");
check("Trent loose carton net (066: 500 g x 20)", netLine("trent_loose", 500, 20), "NET QUANTITY .: 10 kg (500 g x 20 units)");
check("Trent loose unit pack (035, 065): one packet, no brackets",
  [netLine("trent_loose", 1000, 1), netLine("trent_loose", 500, 1)], ["NET QUANTITY .: 1 kg", "NET QUANTITY .: 500 g"]);
check("co-packed net (003, 005)", [netLine("copack", 200, 24), netLine("copack", 60, 72)],
  ["NET QUANTITY : 24Nos. * 200g = 4.8 kg", "NET QUANTITY : 72Nos. * 60g = 4.32 kg"]);
check("own-brand net (021)", netLine("candor_own", 10000, 1), "NET QUANTITY : 1 Nos. * 10 kg = 10kg");
check("bulk net (031)", netLine("bulk", 10000, 1), "NET QTY : 1 NOS * 10 KG = 10 KG");
check("four-line sticker (033)", netLine("compact", 100, 24), "100 g * 24NOs");
check("More Munch In net (025)", netLine("more_munchin", 190, 30), "NET QTY: 190 g X 30 NOs = 5.7 Kg");
check("Handful of Health net (100)", netLine("hoh_loose", 1000, 1), "NET WEIGHT .: 1kg");
check("Del Monte wholesale net (108)", netLine("delmonte_wholesale", 200, 36), "36 N x 200g = 7.2 kg");
check("EatRite net (109)", netLine("eatrite", 500, 16), "NET QTY. : 16Nos. x 500g: 8kg");
check("Noice net (110)", netLine("noice", 90, 40), "40 NOS X 90g = 3.6kg");
check("weights: grams under a kilo, kg from it", [weightText(190), weightText(1000), weightText(5700), weightText(37.5, "")],
  ["190 g", "1 kg", "5.7 kg", "37.5g"]);
check("heights: 4 x 2 in stickers, the tall Noice, the rest square",
  [stickerHeightMm("compact"), stickerHeightMm("more_munchin"), stickerHeightMm("noice"), stickerHeightMm("trent_mrp"), stickerHeightMm("eatrite")],
  [50.8, 50.8, 170, 101.6, 101.6]);

// Trent MRP (046: packed 26/05/2026, 4 months → 25/09/2026; MRP 155 x 150).
const tm = at(FABSTA, "2026-05-26", 150, "JE26");
check("Trent MRP sticker = label 046", [tm.useBy, tm.mrpTotal, tm.articleNo, tm.packerCaption, tm.ean],
  ["25/09/2026", "23250.00", "1455546", "PROCESSED & PACKED BY", "2050007700005"]);
const tmSvg = stickerSvg(tm, measure, art, QR);
for (const t of [">NON-RETAIL CONTAINER<", ">Almond Roasted Salted 100 g<", ">Article No.: 1455546<", ">NET QUANTITY .:<", ">15 kg<",
  ">(100g x 150 UNITS)<", ">MRP ₹ 23250.00<", ">(inclusive of all taxes)<", ">BATCH NO.: JE26<", ">PACKED ON : 26/05/2026<",
  ">USE BY : 25/09/2026<", ">Lic. No. 10017022006910<", "AIRTIGHT CONTAINER.<"]) {
  check(`Trent MRP prints "${t}"`, tmSvg.includes(t), true);
}
check("the packed-by block carries caption, name, address and licence", ["PROCESSED &amp; PACKED BY : Candor Foods Private Limited",
  "FSSAI Lic. No. 10016022005363", "MARKETED BY : Trent Hypermarket Pvt. Ltd."].every((t) => tmSvg.includes(t)), true);
check("QR top right, where F08's sample has it (81.5 / 6.3 on the 102.6 mm original)",
  tmSvg.includes('<svg x="80.71" y="6.55" width="15.6" height="15.6" '), true);
check("EAN bars drawn", (tmSvg.match(/<rect x="\d+\.\d+" y="37\.550"/g) ?? []).length, 30);
const tmNoMrp = at({ ...FABSTA, mrp: null }, "2026-05-26", 150, "JE26");
const tmNoMrpSvg = stickerSvg(tmNoMrp, measure, art, QR);
check("Trent MRP without MRP: no MRP line or caption, the rest as before",
  [tmNoMrp.mrpTotal, tmNoMrpSvg.includes("MRP ₹"), tmNoMrpSvg.includes("(inclusive of all taxes)"),
    tmNoMrpSvg.includes(">(100g x 150 UNITS)<"), tmNoMrpSvg.includes(">BATCH NO.: JE26<")],
  [null, false, false, true, true]);
throws("Trent MRP without article no.", () => at({ ...FABSTA, article_no: " " }, "2026-05-26", 150), "article number");
throws("Trent MRP without its marketer", () => at({ ...FABSTA, marketer_name: null }, "2026-05-26", 150), "marketed-by");
throws("Trent MRP with a bad EAN", () => at({ ...FABSTA, ean_code: "2050007700006" }, "2026-05-26", 150), "EAN");

// Trent loose (038 carton; 037 unit).
const tl = at(EZ, "2026-03-04", 10, "JC04");
const tlSvg = stickerSvg(tl, measure, art, QR);
for (const t of [">Ex Pista Roasted Salted Akbari Loose<", ">Article No.: 1459065<", ">10 kg<", ">(1 kg x 10 units)<", ">BATCH NO.: JC04<",
  ">PACKED ON : 04/03/2026<", ">USE BY : 03/09/2026<", ">INGREDIENTS: Inshell Pistachio (98.0%) &amp; Iodized Salt (2%)<",
  ">Lic. No. 10016022005363<", ">COUNTRY OF ORIGIN: INDIA<", ">STORE IN A COOL &amp; DRY PLACE.<"]) {
  check(`Trent loose prints "${t}"`, tlSvg.includes(t), true);
}
check("no MRP line on the loose label", tlSvg.includes("MRP"), false);
check("QR bottom right (80.8 / 77.2)", tlSvg.includes('<svg x="80.01" y="77.45" width="15.8" height="15.8" '), true);
const unit = stickerSvg(at(EZ, "2026-03-04", 1, "JC04"), measure, art, QR);
check("one packet prints the unit-pack label: 1 kg, no brackets", [unit.includes(">1 kg<"), unit.includes("units)")], [true, false]);
const plain = stickerSvg(at({ ...EZ, ingredients: null, country_of_origin: null }, "2026-03-04", 10), measure, art, null);
check("no ingredients / origin / QR when the row has none", [plain.includes("INGREDIENTS"), plain.includes("COUNTRY OF ORIGIN"), plain.includes('<svg x="80.01"')],
  [false, false, false]);

// Co-packed (003) and own-brand (021).
const cp = at(ALPINO, "2026-04-23", 24, "CH CF DD/23");
const cpSvg = stickerSvg(cp, measure, art, QR);
check("co-packed use-by: 12 months − 1 day", cp.useBy, "22/04/2027");
for (const t of [">Packed By : Candor Foods Pvt. Ltd,<", ">PLOT NO. W202(A), TTC Industrial Area,<", ">LIC NO. 10016022005363<",
  ">Marketed By : ALPINO HEALTH FOODS PVT LTD.<", ">Dumas Roas, Magdalla, Surat 395007 GJ<", ">LIC NO. 10716022000249<",
  ">COUNTRY OF ORIGIN: INDIA<", ">NET QUANTITY : 24Nos. * 200g = 4.8 kg<", ">DATE OF PACKAGING<", ">CH CF DD/23<", ">NON RETAIL CONTAINER<"]) {
  check(`co-packed prints "${t}"`, cpSvg.includes(t), true);
}
check("QR top left (4.2 / 2.7, 13.2 mm)", cpSvg.includes('<svg x="4.2" y="2.7" width="13.2" height="13.2" '), true);
throws("co-packed without its marketer", () => at({ ...ALPINO, marketer_name: "" }, "2026-04-23", 24), "marketed-by");
const own = at({ ...ALPINO, label_format: "candor_own", name_on_label: "ROASTED AND SALTED CALIFORNIA PISTA", pack_size_g: 10000,
  marketer_name: null, ean_code: null, shelf_life_months: 6, packer_caption: "Process Packed & Marketed By" }, "2026-12-17", 1, "A- JL17");
const ownSvg = stickerSvg(own, measure, art, QR);
check("own-brand: no barcode, no marketer, the complaints lines, PRODUCT OF", [own.ean, ownSvg.includes(">Marketed By :"),
  CANDOR_COMPLAINTS.every((l) => ownSvg.includes(`>${l}<`)), ownSvg.includes(">PRODUCT OF INDIA<"), ownSvg.includes(">16/06/2027<")],
  [null, false, true, true, true]);

// Bulk (031) and the two 4 x 2 in stickers (033, 025).
const bulkSvg = stickerSvg(at({ ...C_BASE, ...W202A, label_format: "bulk", name_on_label: "ROASTED AND SALTED CALIFORNIA PISTACHIO",
  pack_size_g: 10000 }, "2026-02-10", 1, "B- JB10"), measure, art, QR);
check("bulk rows", [">BATCH NO<", ">B- JB10<", ">PKG DATE<", ">10/02/2026<", ">USE BY<", ">09/08/2026<", ">NET QTY<", ">1 NOS * 10 KG = 10 KG<",
  ">NON RETAIL CONTAINER<", ">Lic.No. 10016022005363<"].every((t) => bulkSvg.includes(t)), true);
throws("bulk without the packed-by block", () => at({ ...C_BASE, label_format: "bulk" }, "2026-02-10", 1), "packed-by");
const co = stickerSvg(at({ ...C_BASE, name_on_label: "SMOKED ALMOND 100 g" }, "2026-12-16", 24, "B-JL16"), measure, art, QR);
check("four-line sticker = label 033", [">SMOKED ALMOND 100 g * 24NOs<", ">DATE OF PACKAGING :16/12/2026<", ">USE BY : 15/06/2027<", ">BATCH NO : B-JL16<"]
  .every((t) => co.includes(t)), true);
check("it is a 101.6 x 50.8 sticker with the QR bottom right", [co.includes('viewBox="0 0 101.6 50.8"'), co.includes('<svg x="79.9" y="29.2" width="16.6"')], [true, true]);
const mm = stickerSvg(at({ ...C_BASE, ...W202A, label_format: "more_munchin", name_on_label: "MORE MUNCHIN R & S ALMOND 190 g", pack_size_g: 190,
  packets_per_carton: 30, packer_caption: "PACKED & MANUFACTURED BY" }, "2026-12-16", 30, "OM-JL16"), measure, art, QR);
check("More Munch In = label 025", [">MORE MUNCHIN R &amp; S ALMOND 190 g<", ">NET QTY: 190 g X 30 NOs = 5.7 Kg<", ">BATCH NO: OM-JL16<",
  ">PACKED ON: 16/12/2026<", ">USE BY: 15/06/2027<", ">PACKED &amp; MANUFACTURED BY:<", ">NON RETAIL CONTAINER<"].every((t) => mm.includes(t)), true);

// Handful of Health (100) and Code 128.
check("Code 128 B: start, data, check, stop for Y0257", code128Values("Y0257"), [104, 57, 16, 18, 21, 23, 34, 106]);
check("every symbol is 11 modules, the stop 13", [C128_WIDTHS.slice(0, 106).every((w) => w === 11), C128_WIDTHS[106], C128_WIDTHS.length], [true, 13, 107]);
check("symbols are all different", new Set(C128_PATTERNS).size, 107);
check("Y0257 is 8 symbols: 7 x 11 + 13 modules", code128Widths("Y0257").reduce((a, b) => a + b, 0), 90);
throws("Code 128 refuses what set B cannot carry", () => code128Values("Y₹257"), "Code 128");
check("item codes", [code128Valid("Y0257"), code128Valid(""), code128Valid("Y₹257"), code128Valid("X".repeat(21))], [true, false, false, false]);
const HOH: CartonLabelData = { ...C_BASE, ...W202A, label_format: "hoh_loose", name_on_label: "Dates Maryam Loose", pack_size_g: 1000,
  packets_per_carton: 1, article_no: "Y0257", packer_caption: "PACKED BY", marketer_name: "Handful of Health pvt.ltd.",
  marketer_address: "Plot No.A-101,TTC Industrial Area,MIDC,kairne,Navi-Mumbai\n400710 Maharashtra,India\nwww.handfulofhealth", marketer_fssai: "11522998000380" };
const hoh = stickerSvg(at(HOH, "2026-10-06", 1, "JJ06"), measure, art, QR);
check("Handful of Health = label 100", [">Dates Maryam Loose<", ">NET WEIGHT .: 1kg<", ">BATCH NO.: JJ06<", ">PACKED ON : 06/10/2026<",
  ">USE BY : 05/04/2027<", ">PACKED BY :<", ">MARKETED BY : Handful of Health pvt.ltd.<", ">LIC. NO. 11522998000380<", ">www.handfulofhealth<",
  ">Y0257<", `>${HOH_ALLERGY[1].replace("&", "&amp;")}<`].every((t) => hoh.includes(t)), true);
check("its barcode: three bars a symbol, four in the stop", (code128Svg("Y0257", 0, 0, 90, 5).match(/<rect /g) ?? []).length, 7 * 3 + 4);
throws("Handful of Health without an item code", () => at({ ...HOH, article_no: null }, "2026-10-06", 1), "item code");

// The three artworks: only the live values and the QR are drawn; the artwork is <use>d.
const dw = stickerSvg(at({ ...C_BASE, label_format: "delmonte_wholesale", pack_size_g: 200, packets_per_carton: 36, shelf_life_months: 12 },
  "2026-11-12", 36, "C-F26I26"), measure, art, QR);
check("Del Monte wholesale = DELMONTE.pdf's values at its places (+0.8 mm: 100 mm art on 101.6 stock)",
  [dw.includes('<use href="#cl-art-delmonte_wholesale" x="0.8" y="0.8" width="100" height="100"/>'),
    /matrix\(0\.82 0 0 1 24\.9 73\.02\)" font-size="2\.72"[^>]*>36 N x 200g = 7\.2 kg</.test(dw),
    /36\.09 79\.88\)[^>]*>C-F26I26</.test(dw), /36\.09 86\.3\)[^>]*>12\/11\/2026</.test(dw), /36\.09 92\.52\)[^>]*>11\/11\/2027</.test(dw),
    dw.includes('<g fill="#00a551">'), dw.includes('<svg x="65.35" y="33.29" width="19.73" height="19.73" ')],
  [true, true, true, true, true, true, true]);
const er = stickerSvg(at({ ...C_BASE, label_format: "eatrite", pack_size_g: 500, packets_per_carton: 16 }, "2026-08-25", 16, "A-JH25"), measure, art, QR);
check("EatRite = EATRITE.pdf's values", [er.includes('<use href="#cl-art-eatrite"'), />A-JH25</.test(er), />25\/08\/2026</.test(er), />24\/02\/2027</.test(er),
  er.includes(">NET QTY. : 16Nos. x 500g: 8kg<"), er.includes('<svg x="83.95" y="85.52" width="12.9" height="12.9" ')], [true, true, true, true, true, true]);
const no = stickerSvg(at({ ...C_BASE, label_format: "noice", name_on_label: "DRYFRUIT DATE BITE 90g", pack_size_g: 90, packets_per_carton: 40,
  shelf_life_months: 4 }, "2026-11-24", 40, "CFK24K2601", { poNumber: " CADPO240208 " }), measure, art, QR);
check("Noice = NOICE.pdf's six values, on a 101.6 x 170 sticker", [no.includes('viewBox="0 0 101.6 170"'),
  no.includes('<use href="#cl-art-noice" x="0.8" y="0" width="100" height="170"/>'),
  [">CADPO240208<", ">DRYFRUIT DATE BITE 90g<", ">40 NOS X 90g = 3.6kg<", ">CFK24K2601<", ">24/11/2026<", ">23/03/2027<"].every((t) => no.includes(t))],
  [true, true, true]);
check("big-art formats", [isBigArtFormat("noice"), isBigArtFormat("eatrite"), isBigArtFormat("delmonte_wholesale"), isBigArtFormat("delmonte"), isBigArtFormat("trent_mrp")],
  [true, true, true, false, false]);
const defs = bigArtDefs("noice", { w: 283.465, h: 481.89, body: "<path/>" });
check("the artwork symbol the stickers use", defs, '<symbol id="cl-art-noice" viewBox="0 0 283.465 481.89"><path/></symbol>');
const artDoc = cartonStickerDocument([no, no], stickerHeightMm("noice"), defs);
check("the print document carries the artwork once, however many stickers", [(artDoc.match(/<symbol id="cl-art-noice"/g) ?? []).length,
  (artDoc.match(/<use href="#cl-art-noice"/g) ?? []).length, artDoc.includes("@page{size:101.6mm 170mm;margin:0}")], [1, 2, true]);
check("no shared artwork, no extra svg", cartonStickerDocument([co], 50.8).includes('aria-hidden="true"'), false);

// The older layouts still go through the one dispatcher.
check("stickerSvg falls back to the four older layouts", stickerSvg(ap, measure, art, QR), apolloStickerSvg(ap, measure, QR));
check("wrap: greedy, at most n lines, the rest joins the last", [wrap("aaa bbb ccc ddd", 4.3, 1, 1, measure, 3), wrap("aaa bbb ccc ddd", 4.3, 1, 1, measure, 2), wrap("aaa", 1, 1, 1, measure, 2)],
  [["aaa bbb", "ccc ddd"], ["aaa bbb", "ccc ddd"], ["aaa"]]);

// ── Ship-to (002) and importer (081) labels (migration 155) ─────────────────
const PECAN: CartonLabelData = { ...C_BASE, label_format: "importer_text", name_on_label: "HABIT PECAN MAMMOTH HALVES DR", pack_size_g: 10000,
  packets_per_carton: 1, shelf_life_months: 18, ingredients: "PECAN", country_of_origin: "USA",
  storage_text: "ALLERGEN: CONTAINS NUTS (PECAN)\nPROPRIETARY FOOD: 4.1.2.2 DRIED FRUITS, NUTS AND SEEDS",
  marketer_name: "CHASE PECAN LP, TEXAS 76877.", importer_name: "FRUNUTS EXIM LLP", importer_fssai: "10018022007196",
  importer_address: "F59 APMC MARKET NO.1, PHASE II, SECTOR 19, VASHI INDIA.\nCONTACT CUSTOMER CARE EXECUTIVE ON:\n+91 9930332333 OR EMAIL: atc@theatco.com\nor above mentioned address in case of complaints or feedback" };
check("month / year, as the importer prints dates", [monthYear("15/04/2026"), monthYear("14/10/2027", 1), monthYear("30/09/2027", 1), monthYear("31/12/2026", 1), monthYear("x")],
  ["APR/2026", "OCT/2027", "OCT/2027", "JAN/2027", ""]);
const pecan = stickerSvg(at(PECAN, "2026-04-15", 1, "031625"), measure, art, QR);
check("importer label = label 081, line for line", ['>&quot;NON-RETAIL CONTAINER&quot;<', ">HABIT PECAN MAMMOTH HALVES DR<", ">INGREDIENTS: PECAN<",
  ">ALLERGEN: CONTAINS NUTS (PECAN)<", ">PROPRIETARY FOOD: 4.1.2.2 DRIED FRUITS, NUTS AND SEEDS<", ">NET WEIGHT: 10 kg<", ">BATCH NO.: 031625<",
  ">PRODUCTION DATE: APR/2026<", ">EXPIRY DATE: OCT/2027<", ">PRODUCED BY: CHASE PECAN LP, TEXAS 76877.<", ">PRODUCT OF USA<",
  ">IMPORTED BY: FRUNUTS EXIM LLP<", ">+91 9930332333 OR EMAIL: atc@theatco.com<", ">FSSAI LIC.NO. 10018022007196<",
  `>${IMPORTER_NO_CLAIM[0]}<`, `>${IMPORTER_NO_CLAIM[1]}<`].every((t) => pecan.includes(t)), true);
check("a first-of-month packing date still expires in the 18th month after", stickerSvg(at(PECAN, "2026-04-01", 1), measure, art, null).includes(">EXPIRY DATE: OCT/2027<"), true);
check("QR beside the batch and date lines (80.9 / 35.3)", pecan.includes('<svg x="80.9" y="34.96" width="15.6" height="15.6" '), true);
throws("importer label without its importer", () => at({ ...PECAN, importer_name: null }, "2026-04-15", 1), "importer block");
const SHIP: CartonLabelData = { ...C_BASE, label_format: "ship_to", name_on_label: "JINAL VIKAMSEY", pack_size_g: 30000, packets_per_carton: 1,
  shelf_life_months: 12, article_no: "+919833414990", packer_caption: "Bigbasket.com", marketer_name: "SUPERMARKET GROCERY SUPPLIES PVT LTD",
  marketer_address: "8TH FLOOR FAIRWAY BUSINESS\nPARK EMBASSY GOLF LINKS\nBUSINESS PARK CHALLAGHATTA\nBENGALURU,KARNATAKA 560071" };
const ship = stickerSvg(at(SHIP, "2026-12-20", 1, "B-9"), measure, art, QR);
check("ship-to label = label 002", [">JINAL VIKAMSEY<", ">Bigbasket.com<", ">+919833414990<", ">8TH FLOOR FAIRWAY BUSINESS<", ">BENGALURU,KARNATAKA 560071<"]
  .every((t) => ship.includes(t)) && ship.includes("SUPERMARKET GROCERY"), true);
check("nothing about the goods on it: no batch, dates or weight", [ship.includes("B-9"), ship.includes("20/12/2026"), ship.includes("30 kg")], [false, false, false]);
check("the company is underlined; QR beside the consignee lines", [(ship.match(/height="0.5" fill="#000"/g) ?? []).length >= 1,
  ship.includes('<svg x="79.4" y="40.7" width="15.7" height="15.7" ')], [true, true]);
throws("ship-to without an address", () => at({ ...SHIP, marketer_address: null }, "2026-12-20", 1), "ship-to");

if (failures) { console.error(`${failures} failure(s)`); process.exit(1); }
console.log("cartonLabel: all checks passed");
