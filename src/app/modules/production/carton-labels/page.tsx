"use client";

// Production → Carton Labels — the carton label master (migrations 143, 144, 151, 152).
//
// One row per customer + article: what the shipper-carton sticker printed from
// a packaging (FG) job card needs that the ERP does not otherwise hold — the
// name as printed, pack size, packets per carton, MRP, shelf life in months,
// and for imported dried fruit the importer block, its FSSAI licence, origin
// and EAN-13; for Del Monte also the "Marketed by" / "Packed at" blocks and the
// storage lines. Three customers have sticker formats, each on its own tab: DMart
// (Avenue Supermarts), Del Monte Foods and Apollo Healthco. A new Del Monte
// article starts from the Large Medjoul Dates 500 g label (DELMONTE_TEMPLATE), a
// new Apollo one from the Arabian Dates 500 g label (APOLLO_TEMPLATE) — change
// what differs.
//
// The label files of 20 Dec 2026 (migration 152) add Trent, the co-packed
// brands, More, Handful of Health, MedPlus, Scootsy and "Candor own label / bulk"
// (rows that print for any customer). Which fields a layout prints — and so
// which the form shows — is FORMAT_FIELDS; a new row of one of those layouts
// starts from the label file's own text (FORMAT_TEMPLATE).
//
// "Still to set up" lists articles on the customer's job cards / SO lines from the last
// 180 days with no active row: a packaging card for one of them cannot print
// its stickers until it is added here. Rows are retired (Active off), never
// deleted.
//
// Layout: bordered table from md up, stacked cards below it.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { BrandMark } from "@/components/BrandMark";
import {
  APOLLO_TEMPLATE, CARTON_CUSTOMERS, createCartonLabel, DELMONTE_TEMPLATE, FORMAT_FIELDS, FORMAT_TEMPLATE,
  LABEL_FORMAT_NAME, listCartonLabels, updateCartonLabel,
  type CartonCustomerKey, type CartonLabel, type CartonLabelInput, type CartonLabelList, type LabelFormat,
} from "@/lib/carton-labels";
import { useHasPermission, useMe, useRequireAuth, useRequireModuleAccess, useUserInitial } from "@/lib/user";

const CARD =
  "bg-white border border-[var(--aws-border)] rounded-md shadow-[0_1px_1px_rgba(0,28,36,0.18)] p-3 sm:p-4 mb-4";
const TABLE = "w-full text-[12px] border-collapse";
const TH =
  "border border-[var(--aws-border)] bg-[#fafafa] px-2.5 py-2 text-left text-[10px] font-bold uppercase " +
  "tracking-wide text-[var(--text-secondary)] whitespace-nowrap";
const TD = "border border-[var(--aws-border)] px-2.5 py-2 align-top";
const HINT = "text-[12px] text-[var(--text-muted)] italic";
const INPUT =
  "w-full h-8 max-sm:h-10 px-2 text-[13px] rounded-[2px] bg-white border border-[var(--aws-border-strong)] outline-none " +
  "focus:border-[#9a393e] focus:shadow-[0_0_0_1px_#9a393e]";
const FIELD = "flex flex-col gap-1 text-[11px] font-semibold text-[var(--text-secondary)]";
const BTN_PRIMARY =
  "h-8 max-sm:h-10 px-4 rounded-[2px] text-[13px] font-semibold border bg-[var(--aws-orange)] " +
  "border-[var(--aws-orange-active)] hover:bg-[var(--aws-orange-hover)] text-white disabled:opacity-50 disabled:cursor-not-allowed";
const BTN =
  "h-8 max-sm:h-10 px-3 rounded-[2px] text-[13px] border border-[var(--aws-border-strong)] bg-white " +
  "hover:border-[var(--aws-navy)] disabled:opacity-50 disabled:cursor-not-allowed";

function Chrome({ children }: { children: ReactNode }) {
  const router = useRouter();
  const initial = useUserInitial();
  return (
    <div className="min-h-screen flex flex-col bg-[var(--background)]">
      <header className="bg-[var(--aws-navy)] h-[45px] flex items-center px-4 sm:px-6 gap-4">
        <BrandMark />
        <span className="text-[#d5dbdb] text-[13px] hidden sm:inline">Console</span>
        <nav className="text-[12px] text-[#d5dbdb] hidden md:flex items-center gap-2 ml-2">
          <button onClick={() => router.push("/modules")} className="hover:underline">Modules</button>
          <span>/</span>
          <button onClick={() => router.push("/modules/production")} className="hover:underline">Production</button>
          <span>/</span>
          <span className="text-white">Carton Labels</span>
        </nav>
        <div className="flex-1" />
        <button
          onClick={() => router.push("/modules/profile")}
          aria-label="Open profile"
          title="Profile"
          className="w-8 h-8 rounded-full bg-[var(--aws-orange)] text-white text-[13px] font-bold flex items-center justify-center hover:bg-[var(--aws-orange-hover)]"
        >
          {initial}
        </button>
      </header>
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6">
        <div className="mb-3">
          <BackLink parentHref="/modules/production" label="production" />
        </div>
        {children}
      </main>
    </div>
  );
}

// ── Form state: every field as text, converted on save ───────────────────────
type Draft = {
  fg_sku_name: string; label_format: LabelFormat; name_on_label: string; pack_size_g: string;
  packets_per_carton: string; mrp: string; shelf_life_months: string; importer_name: string;
  importer_address: string; importer_fssai: string; country_of_origin: string; ean_code: string;
  marketer_name: string; marketer_address: string; marketer_fssai: string;
  packer_name: string; packer_address: string; packer_fssai: string; storage_text: string;
  article_no: string; ingredients: string; packer_caption: string;
  is_active: boolean;
};

const EMPTY: Draft = {
  fg_sku_name: "", label_format: "dmart_brand", name_on_label: "", pack_size_g: "", packets_per_carton: "50",
  mrp: "", shelf_life_months: "9", importer_name: "", importer_address: "", importer_fssai: "",
  country_of_origin: "", ean_code: "", marketer_name: "", marketer_address: "", marketer_fssai: "",
  packer_name: "", packer_address: "", packer_fssai: "", storage_text: "",
  article_no: "", ingredients: "", packer_caption: "", is_active: true,
};

/** A new Del Monte article: the Medjoul label's blocks, to change as needed. */
const EMPTY_DELMONTE: Draft = {
  ...EMPTY,
  label_format: "delmonte",
  pack_size_g: String(DELMONTE_TEMPLATE.pack_size_g),
  packets_per_carton: String(DELMONTE_TEMPLATE.packets_per_carton),
  shelf_life_months: String(DELMONTE_TEMPLATE.shelf_life_months),
  marketer_name: DELMONTE_TEMPLATE.marketer_name, marketer_address: DELMONTE_TEMPLATE.marketer_address,
  marketer_fssai: DELMONTE_TEMPLATE.marketer_fssai,
  packer_name: DELMONTE_TEMPLATE.packer_name, packer_address: DELMONTE_TEMPLATE.packer_address,
  packer_fssai: DELMONTE_TEMPLATE.packer_fssai,
  importer_name: DELMONTE_TEMPLATE.importer_name, importer_address: DELMONTE_TEMPLATE.importer_address,
  importer_fssai: DELMONTE_TEMPLATE.importer_fssai, country_of_origin: DELMONTE_TEMPLATE.country_of_origin,
  storage_text: DELMONTE_TEMPLATE.storage_text,
};

/** A new Apollo article: the Arabian Dates 500 g label's pack, packets and shelf life. */
const EMPTY_APOLLO: Draft = {
  ...EMPTY,
  label_format: "apollo",
  pack_size_g: String(APOLLO_TEMPLATE.pack_size_g),
  packets_per_carton: String(APOLLO_TEMPLATE.packets_per_carton),
  shelf_life_months: String(APOLLO_TEMPLATE.shelf_life_months),
};

/** The label file's own text for a migration-152 layout, as form values. */
function templateOf(format: LabelFormat): Partial<Draft> {
  const out: Partial<Draft> = {};
  for (const [k, v] of Object.entries(FORMAT_TEMPLATE[format] ?? {})) {
    if (v != null) (out as Record<string, string>)[k] = String(v);
  }
  return out;
}

/** A new row of `format`: its template over the blank form. */
const emptyOfFormat = (format: LabelFormat): Draft => ({
  ...EMPTY, packets_per_carton: "", shelf_life_months: "", ...templateOf(format), label_format: format,
});

const emptyFor = (customer: CartonCustomerKey): Draft => {
  if (customer === "delmonte") return EMPTY_DELMONTE;
  if (customer === "apollo") return EMPTY_APOLLO;
  if (customer === "dmart") return EMPTY;
  const first = CARTON_CUSTOMERS.find((c) => c.key === customer)?.formats[0];
  return first ? emptyOfFormat(first) : EMPTY;
};

function draftOf(r: CartonLabel): Draft {
  const s = (v: string | number | null) => (v == null ? "" : String(v));
  return {
    fg_sku_name: r.fg_sku_name, label_format: r.label_format, name_on_label: r.name_on_label,
    pack_size_g: s(r.pack_size_g), packets_per_carton: s(r.packets_per_carton), mrp: s(r.mrp),
    shelf_life_months: s(r.shelf_life_months), importer_name: s(r.importer_name),
    importer_address: s(r.importer_address), importer_fssai: s(r.importer_fssai),
    country_of_origin: s(r.country_of_origin), ean_code: s(r.ean_code),
    marketer_name: s(r.marketer_name), marketer_address: s(r.marketer_address), marketer_fssai: s(r.marketer_fssai),
    packer_name: s(r.packer_name), packer_address: s(r.packer_address), packer_fssai: s(r.packer_fssai),
    storage_text: s(r.storage_text),
    article_no: s(r.article_no ?? null), ingredients: s(r.ingredients ?? null), packer_caption: s(r.packer_caption ?? null),
    is_active: r.is_active,
  };
}

/** A guess at the printed name, pack size and packets from an ERP article name. */
function draftForArticle(article: string, customer: CartonCustomerKey): Draft {
  const g = /(\d+(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\b/i.exec(article);
  if (customer === "delmonte") {
    // Pack size also when the case count follows at once: "(160gx12)".
    const gDm = /(\d+(?:\.\d+)?)\s*(?:grams?|gms|gm|g)(?=x\d|\b)/i.exec(article);
    // "Delmonte Prunes 130g [1 Case x 40 unit]", "Del Monte Dark Choco Dates (160gx12)",
    // "… 450gm [1Case x 24Pack]PR": the title is the product without the brand,
    // the pack size and the case notes, on two lines as the Medjoul label.
    const packets = /x\s*(\d+)\s*(?:unit|units|pack|packs|nos|pcs)?\s*[\])]/i.exec(article);
    const product = article
      .replace(/[[(].*$/, "")
      .replace(/\bdel\s*-?\s*monte\b/i, "")
      .replace(/\s*(\d+(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\b.*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
    return {
      ...EMPTY_DELMONTE,
      fg_sku_name: article,
      name_on_label: gDm ? `${product}\n${gDm[1]}g` : product,
      pack_size_g: gDm ? gDm[1] : EMPTY_DELMONTE.pack_size_g,
      packets_per_carton: packets ? packets[1] : EMPTY_DELMONTE.packets_per_carton,
    };
  }
  if (customer === "apollo") {
    // "Apollo Life Arabian Dates 500g" prints as "ARABIAN DATES 500g".
    const product = article
      .replace(/\bapollo(\s+life)?\b/i, "")
      .replace(/\s*(\d+(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\b.*$/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
    return {
      ...EMPTY_APOLLO,
      fg_sku_name: article,
      name_on_label: g ? `${product} ${g[1]}g` : product,
      pack_size_g: g ? g[1] : EMPTY_APOLLO.pack_size_g,
    };
  }
  if (customer !== "dmart") {
    // The migration-152 customers: the layout's template, the article as the
    // printed name (Trent's "(1468499)" is its article number, not part of it).
    const base = emptyFor(customer);
    const no = /\((\d{6,})\)\s*$/.exec(article);
    return {
      ...base,
      fg_sku_name: article,
      name_on_label: article.replace(/\s*\(\d{6,}\)\s*$/, "").trim(),
      pack_size_g: g ? g[1] : base.pack_size_g,
      article_no: no && FORMAT_FIELDS[base.label_format].articleNo !== "none" ? no[1] : base.article_no,
    };
  }
  const name = article.replace(/\s*\(\d{6,}\)\s*$/, "").replace(/\s*(\d+(?:\.\d+)?)\s*(?:g|gm|gms|grams?)\b\s*$/i, "").trim();
  return {
    ...EMPTY,
    fg_sku_name: article,
    name_on_label: g ? `${name.toUpperCase()} - ${g[1]} g` : article.toUpperCase(),
    pack_size_g: g ? g[1] : "",
  };
}

function toInput(d: Draft): { body?: CartonLabelInput; error?: string } {
  const num = (v: string) => (v.trim() === "" ? null : Number(v));
  const pack = num(d.pack_size_g), packets = num(d.packets_per_carton), months = num(d.shelf_life_months), mrp = num(d.mrp);
  if (!d.fg_sku_name.trim()) return { error: "Type the article exactly as the job card shows it." };
  if (!d.name_on_label.trim()) return { error: "Type the name as it prints on the sticker." };
  if (pack == null || !(pack > 0)) return { error: "Pack size (g) must be more than 0." };
  if (packets == null || !Number.isInteger(packets) || packets < 1) return { error: "Packets per carton must be a whole number." };
  if (months == null || !Number.isInteger(months) || months < 1 || months > 60) return { error: "Shelf life must be 1 to 60 months." };
  if (mrp != null && !(mrp > 0)) return { error: "MRP must be more than 0." };
  // A blank MRP is fine on every layout (22 Dec 2026): the sticker prints without it.
  const use = FORMAT_FIELDS[d.label_format];
  const t = (v: string) => (v.trim() === "" ? null : v.trim());
  const delmonte = d.label_format === "delmonte";
  if (use.nameLines === 1 && d.name_on_label.trim().includes("\n")) {
    return { error: "The name fits on one line of this sticker." };
  }
  // What the layout cannot print without (the server checks the same).
  const need = (on: boolean, ...fields: [keyof Draft, string][]) =>
    on ? fields.find(([k]) => !String(d[k]).trim())?.[1] : undefined;
  const missing =
    need(use.articleNo === "required", ["article_no", use.articleNoLabel ?? "the article no."]) ??
    need(use.ean === "required", ["ean_code", "the EAN-13"]) ??
    need(use.packer === "required", ["packer_name", "the packed-by name"], ["packer_address", "the packed-by address"],
      ["packer_fssai", "the packed-by FSSAI licence no."]) ??
    need(use.marketer === "required", ["marketer_name", "the marketed-by name"], ["marketer_address", "the marketed-by address"]) ??
    need(use.marketer === "required" && !use.marketerNoFssai, ["marketer_fssai", "the marketed-by FSSAI licence no."]) ??
    need(use.importer === "required", ["importer_name", "the importer's name"], ["importer_address", "the importer's address"],
      ["importer_fssai", "the importer's FSSAI licence no."]);
  if (missing) return { error: `This sticker needs ${missing}.` };
  const on = (u: string) => u !== "none";
  if (delmonte) {
    const tooLong = ([["name_on_label", "The title"], ["marketer_address", "The marketer's address"],
      ["packer_address", "The packing unit's address"], ["importer_address", "The importer's address"],
      ["storage_text", "Storage"]] as const)
      .find(([k]) => d[k].split("\n").filter((l) => l.trim()).length > 2);
    if (tooLong) return { error: `${tooLong[1]} fits on 2 lines of the sticker.` };
  }
  return {
    body: {
      fg_sku_name: d.fg_sku_name.trim(), label_format: d.label_format, name_on_label: d.name_on_label.trim(),
      pack_size_g: pack, packets_per_carton: packets, mrp, shelf_life_months: months,
      importer_name: on(use.importer) ? t(d.importer_name) : null,
      importer_address: on(use.importer) ? t(d.importer_address) : null,
      importer_fssai: on(use.importer) ? t(d.importer_fssai) : null,
      country_of_origin: on(use.origin) ? t(d.country_of_origin) : null,
      ean_code: on(use.ean) ? t(d.ean_code.replace(/\s+/g, "")) : null,
      marketer_name: on(use.marketer) ? t(d.marketer_name) : null,
      marketer_address: on(use.marketer) ? t(d.marketer_address) : null,
      marketer_fssai: on(use.marketer) && !use.marketerNoFssai ? t(d.marketer_fssai) : null,
      packer_name: on(use.packer) ? t(d.packer_name) : null,
      packer_address: on(use.packer) ? t(d.packer_address) : null,
      packer_fssai: on(use.packer) ? t(d.packer_fssai) : null,
      storage_text: on(use.storage) ? t(d.storage_text) : null,
      article_no: on(use.articleNo) ? t(d.article_no) : null,
      ingredients: on(use.ingredients) ? t(d.ingredients) : null,
      packer_caption: on(use.packerCaption) ? t(d.packer_caption) : null,
      is_active: d.is_active,
    },
  };
}

function LabelForm({ editing, initial, customer, canSave, onSaved, onCancel }: {
  editing: CartonLabel | null; initial: Draft; customer: CartonCustomerKey; canSave: boolean;
  onSaved: (r: CartonLabel) => void; onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const imported = d.label_format === "imported";
  const delmonte = d.label_format === "delmonte";
  const use = FORMAT_FIELDS[d.label_format];
  // The layouts of migration 152 share one set of fields, shown by what each prints.
  const generic = !imported && !delmonte && d.label_format !== "dmart_brand" && d.label_format !== "apollo";
  const artwork = d.label_format === "delmonte_wholesale" || d.label_format === "eatrite";
  const noMrp = use.mrp === "none";
  const formats = CARTON_CUSTOMERS.find((c) => c.key === customer)?.formats ?? [];
  // A new row switching layout takes the new layout's template for whatever is
  // still blank; a saved row keeps what it has.
  const setFormat = (f: LabelFormat) => setD((x) => {
    if (editing) return { ...x, label_format: f };
    const tpl = emptyOfFormat(f);
    const next = { ...x, label_format: f };
    for (const k of Object.keys(tpl) as (keyof Draft)[]) {
      if (k !== "label_format" && k !== "is_active" && k !== "fg_sku_name" && k !== "name_on_label" && String(x[k]).trim() === "") {
        (next as Record<string, unknown>)[k] = tpl[k];
      }
    }
    return next;
  });
  const area = `${INPUT} h-16 max-sm:h-20 py-1`;
  // One "name / two-line address / FSSAI licence" block of the Del Monte sticker.
  const blockFields = (title: string, keys: readonly ["marketer_name" | "packer_name" | "importer_name",
    "marketer_address" | "packer_address" | "importer_address", "marketer_fssai" | "packer_fssai" | "importer_fssai"],
  hint?: string) => (
    <fieldset className="md:col-span-2 lg:col-span-3 grid grid-cols-1 md:grid-cols-3 gap-3 border border-[var(--aws-border)] rounded-[2px] p-3">
      <legend className="px-1 text-[12px] font-semibold text-[var(--text-primary)]">{title}{hint ? <span className="font-normal text-[var(--text-muted)]"> — {hint}</span> : null}</legend>
      <label className={FIELD}>Name (as printed)
        <input className={INPUT} value={d[keys[0]]} onChange={(e) => set(keys[0], e.target.value)} />
      </label>
      <label className={FIELD}>{delmonte ? "Address (two lines)" : "Address (a line of the sticker per line)"}
        <textarea className={area} value={d[keys[1]]} onChange={(e) => set(keys[1], e.target.value)} />
      </label>
      <label className={FIELD}>FSSAI licence no.
        <input className={INPUT} inputMode="numeric" value={d[keys[2]]} onChange={(e) => set(keys[2], e.target.value)} />
      </label>
    </fieldset>
  );

  async function save() {
    setErr(null);
    const { body, error } = toInput(d);
    if (!body) { setErr(error ?? "Check the form."); return; }
    setSaving(true);
    try {
      onSaved(editing ? await updateCartonLabel(editing.label_id, body) : await createCartonLabel(body, customer));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={CARD}>
      <h2 className="text-[15px] font-bold mb-3">{editing ? `Edit — ${editing.fg_sku_name}` : "Add an article"}</h2>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <label className={FIELD}>Article (exactly as on the job card)
          <input className={INPUT} value={d.fg_sku_name} onChange={(e) => set("fg_sku_name", e.target.value)} />
        </label>
        <label className={FIELD}>Sticker layout
          <select className={INPUT} value={d.label_format} onChange={(e) => setFormat(e.target.value as LabelFormat)}>
            {formats.map((f) => <option key={f} value={f}>{LABEL_FORMAT_NAME[f]}</option>)}
          </select>
        </label>
        {delmonte ? (
          <label className={FIELD}>Title as printed (two lines)
            <textarea className={area} value={d.name_on_label} onChange={(e) => set("name_on_label", e.target.value)} />
          </label>
        ) : (
          <label className={FIELD}>{use.nameLabel ?? "Name as printed"}
            <input className={INPUT} value={d.name_on_label} onChange={(e) => set("name_on_label", e.target.value)} />
          </label>
        )}
        <label className={FIELD}>Pack size (g)
          <input className={INPUT} inputMode="decimal" value={d.pack_size_g} onChange={(e) => set("pack_size_g", e.target.value)} />
        </label>
        <label className={FIELD}>Packets per carton
          <input className={INPUT} inputMode="numeric" value={d.packets_per_carton} onChange={(e) => set("packets_per_carton", e.target.value)} />
        </label>
        <label className={FIELD}>Shelf life (months) — use-by = packing date + this − 1 day
          <input className={INPUT} inputMode="numeric" value={d.shelf_life_months} onChange={(e) => set("shelf_life_months", e.target.value)} />
        </label>
        <label className={FIELD}>MRP per packet (₹){noMrp ? " — not printed on this layout"
          : d.label_format === "trent_mrp" ? " — optional; the label prints it × packets, or no MRP line when blank"
          : " — optional; the sticker prints no MRP line when blank"}
          <input className={INPUT} inputMode="decimal" value={d.mrp} onChange={(e) => set("mrp", e.target.value)} />
        </label>
        {generic ? (
          <>
            {artwork ? (
              <p className="md:col-span-2 lg:col-span-3 text-[12px] text-[var(--text-secondary)]">
                This layout is a finished artwork: the product name, addresses and licence numbers are part of the picture.
                Only net quantity, batch and dates change.
              </p>
            ) : null}
            {d.label_format === "noice" ? (
              <p className="md:col-span-2 lg:col-span-3 text-[12px] text-[var(--text-secondary)]">
                The Noice artwork prints the name above as PRODUCT NAME; the PO number is typed when printing.
              </p>
            ) : null}
            {use.articleNo !== "none" ? (
              <label className={FIELD}>{use.articleNoLabel ?? "Article no."}
                <input className={INPUT} value={d.article_no} onChange={(e) => set("article_no", e.target.value)} />
              </label>
            ) : null}
            {use.ean !== "none" ? (
              <label className={FIELD}>EAN-13
                <input className={INPUT} inputMode="numeric" value={d.ean_code} onChange={(e) => set("ean_code", e.target.value)} />
              </label>
            ) : null}
            {use.origin !== "none" ? (
              <label className={FIELD}>Country of origin (blank = not printed)
                <input className={INPUT} value={d.country_of_origin} onChange={(e) => set("country_of_origin", e.target.value)} />
              </label>
            ) : null}
            {use.storage !== "none" ? (
              use.storageLabel ? (
                <label className={`${FIELD} md:col-span-2`}>{use.storageLabel}
                  <textarea className={area} value={d.storage_text} onChange={(e) => set("storage_text", e.target.value)} />
                </label>
              ) : (
                <label className={FIELD}>Storage line (blank = none)
                  <input className={INPUT} value={d.storage_text} onChange={(e) => set("storage_text", e.target.value)} />
                </label>
              )
            ) : null}
            {use.ingredients !== "none" ? (
              <label className={`${FIELD} md:col-span-2`}>Ingredients (blank = not printed)
                <input className={INPUT} value={d.ingredients} onChange={(e) => set("ingredients", e.target.value)} />
              </label>
            ) : null}
            {use.packerCaption !== "none" ? (
              <label className={FIELD}>{use.packerCaptionLabel ?? "Words before the packing unit (e.g. PROCESSED & PACKED BY)"}
                <input className={INPUT} value={d.packer_caption} onChange={(e) => set("packer_caption", e.target.value)} />
              </label>
            ) : null}
            {use.packer !== "none" ? blockFields("Packed by", ["packer_name", "packer_address", "packer_fssai"]) : null}
            {use.marketer !== "none" ? blockFields(use.marketerLabel ?? "Marketed by", ["marketer_name", "marketer_address", "marketer_fssai"]) : null}
            {use.importer !== "none" ? blockFields("Imported by", ["importer_name", "importer_address", "importer_fssai"]) : null}
            {d.label_format === "ship_to" ? (
              <p className="md:col-span-2 lg:col-span-3 text-[12px] text-[var(--text-secondary)]">
                This label prints only the address — no product, batch or dates. Pack size and shelf life are kept for the
                carton&apos;s box record. Leave the FSSAI licence box empty.
              </p>
            ) : null}
          </>
        ) : null}
        {delmonte ? (
          <>
            <label className={FIELD}>EAN-13
              <input className={INPUT} inputMode="numeric" value={d.ean_code} onChange={(e) => set("ean_code", e.target.value)} />
            </label>
            <label className={FIELD}>Country of origin (blank = not printed)
              <input className={INPUT} value={d.country_of_origin} onChange={(e) => set("country_of_origin", e.target.value)} />
            </label>
            <label className={FIELD}>Storage (two lines, blank = none)
              <textarea className={area} value={d.storage_text} onChange={(e) => set("storage_text", e.target.value)} />
            </label>
            {blockFields("Marketed by", ["marketer_name", "marketer_address", "marketer_fssai"])}
            {blockFields("Packed at", ["packer_name", "packer_address", "packer_fssai"])}
            {blockFields("Imported by", ["importer_name", "importer_address", "importer_fssai"], "leave all three blank if not imported")}
          </>
        ) : null}
        {imported ? (
          <>
            <label className={FIELD}>Imported by (as printed)
              <input className={INPUT} value={d.importer_name} onChange={(e) => set("importer_name", e.target.value)} />
            </label>
            <label className={FIELD}>Importer FSSAI licence no.
              <input className={INPUT} inputMode="numeric" value={d.importer_fssai} onChange={(e) => set("importer_fssai", e.target.value)} />
            </label>
            <label className={`${FIELD} md:col-span-2`}>Importer address (two lines)
              <textarea className={`${INPUT} h-16 max-sm:h-20 py-1`} value={d.importer_address} onChange={(e) => set("importer_address", e.target.value)} />
            </label>
            <label className={FIELD}>Country of origin (blank = not printed)
              <input className={INPUT} value={d.country_of_origin} onChange={(e) => set("country_of_origin", e.target.value)} />
            </label>
            <label className={FIELD}>EAN-13
              <input className={INPUT} inputMode="numeric" value={d.ean_code} onChange={(e) => set("ean_code", e.target.value)} />
            </label>
          </>
        ) : null}
        {editing ? (
          <label className="flex items-center gap-2 text-[13px] self-end h-8">
            <input type="checkbox" checked={d.is_active} onChange={(e) => set("is_active", e.target.checked)} />
            Active (untick to retire this row)
          </label>
        ) : null}
      </div>
      {err ? <p className="mt-3 text-[12px] text-[var(--aws-error)]">{err}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={!canSave || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className={BTN} disabled={saving} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

const fmtWhen = (iso: string) => {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};

export default function CartonLabelsPage() {
  const router = useRouter();
  useRequireAuth(router.replace);
  useRequireModuleAccess("production/carton-labels", router.replace);
  const me = useMe();
  const canView = useHasPermission("production", "carton_labels", null, "view");
  const canCreate = useHasPermission("production", "carton_labels", null, "create");
  const canUpdate = useHasPermission("production", "carton_labels", null, "update");

  const [customer, setCustomer] = useState<CartonCustomerKey>("dmart");
  const [data, setData] = useState<CartonLabelList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [form, setForm] = useState<{ editing: CartonLabel | null; initial: Draft; key: number } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await listCartonLabels(showInactive, customer));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load the carton label master.");
    }
  }, [showInactive, customer]);

  const switchCustomer = (key: CartonCustomerKey) => {
    if (key === customer) return;
    setForm(null);
    setSaved(null);
    setData(null);
    setCustomer(key);
  };

  useEffect(() => {
    if (!canView) return;
    queueMicrotask(() => { void load(); });
  }, [canView, load]);

  const openForm = (editing: CartonLabel | null, initial: Draft) => {
    setSaved(null);
    // A fresh key remounts the form, so switching rows resets its fields.
    setForm((f) => ({ editing, initial, key: (f?.key ?? 0) + 1 }));
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (!me) return <Chrome><div className={CARD}><p className={HINT}>Loading…</p></div></Chrome>;
  if (!canView) {
    return (
      <Chrome>
        <div className={CARD}>
          <p className={HINT}>You don&apos;t have access to the carton label master. Ask an admin for the Carton Labels view permission.</p>
        </div>
      </Chrome>
    );
  }

  const labels = data?.labels ?? [];
  return (
    <Chrome>
      <div className="mb-4">
        <h1 className="text-[22px] leading-[28px] font-semibold text-[var(--text-primary)]">Carton Labels</h1>
        <p className="text-[13px] text-[var(--text-secondary)] mt-1">
          What each article&apos;s shipper-carton sticker prints, customer by customer: name, packets per carton, shelf
          life, MRP, importer / marketer / packer blocks, storage and EAN. Packaging job cards print from this.
        </p>
      </div>

      <div role="tablist" aria-label="Customer" className="mb-4 flex flex-wrap gap-2">
        {CARTON_CUSTOMERS.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={customer === c.key}
            onClick={() => switchCustomer(c.key)}
            className={`h-8 max-sm:h-10 px-3 rounded-[2px] text-[13px] border ${customer === c.key
              ? "bg-[var(--aws-navy)] border-[var(--aws-navy)] text-white font-semibold"
              : "bg-white border-[var(--aws-border-strong)] text-[var(--text-primary)] hover:border-[var(--aws-navy)]"}`}>
            {c.label}
          </button>
        ))}
      </div>

      {form ? (
        <LabelForm
          key={form.key}
          editing={form.editing}
          initial={form.initial}
          customer={customer}
          canSave={form.editing ? canUpdate : canCreate}
          onCancel={() => setForm(null)}
          onSaved={(r) => { setForm(null); setSaved(`Saved ${r.fg_sku_name}.`); void load(); }}
        />
      ) : null}
      {saved ? <p className="mb-3 text-[12px] text-[var(--text-success)]">{saved}</p> : null}

      {(data?.missing_articles.length ?? 0) > 0 ? (
        <div className={CARD}>
          <h2 className="text-[14px] font-bold mb-1">Still to set up</h2>
          <p className="text-[12px] text-[var(--text-secondary)] mb-2">
            On {data?.customer_label} job cards or orders in the last 180 days, with no sticker yet. Their packaging cards
            cannot print carton stickers until they are added. Bulk lines need none.
          </p>
          <ul className="flex flex-wrap gap-2">
            {data!.missing_articles.map((a) => (
              <li key={a}>
                <button type="button" className={`${BTN} h-auto max-sm:h-auto py-1 text-left`} disabled={!canCreate}
                  title={canCreate ? "Add this article" : "You need the Carton Labels create permission"}
                  onClick={() => openForm(null, draftForArticle(a, customer))}>
                  + {a}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className={CARD}>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-[14px] font-bold">{labels.length} article{labels.length === 1 ? "" : "s"}</h2>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Show retired
            </label>
            {canCreate ? <button type="button" className={BTN_PRIMARY} onClick={() => openForm(null, emptyFor(customer))}>Add article</button> : null}
          </div>
        </div>
        {err ? (
          <p className="text-[12px] text-[var(--aws-error)]">{err} <button type="button" className="underline" onClick={() => void load()}>Retry</button></p>
        ) : !data ? (
          <p className={HINT}>Loading…</p>
        ) : labels.length === 0 ? (
          <p className={HINT}>No articles yet.</p>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className={TABLE}>
                <thead>
                  <tr>
                    <th className={TH}>Article</th><th className={TH}>Printed as</th><th className={TH}>Layout</th>
                    <th className={`${TH} text-right`}>Pack</th><th className={`${TH} text-right`}>Packets</th>
                    <th className={`${TH} text-right`}>MRP</th><th className={`${TH} text-right`}>Shelf life</th>
                    <th className={TH}>EAN</th><th className={TH}>Updated</th><th className={TH}></th>
                  </tr>
                </thead>
                <tbody>
                  {labels.map((r) => (
                    <tr key={r.label_id} className={r.is_active ? "" : "opacity-60"}>
                      <td className={TD}>{r.fg_sku_name}{r.is_active ? "" : " (retired)"}</td>
                      <td className={`${TD} whitespace-pre-line`}>{r.name_on_label}</td>
                      <td className={TD}>{LABEL_FORMAT_NAME[r.label_format]}</td>
                      <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{r.pack_size_g} g</td>
                      <td className={`${TD} text-right tabular-nums`}>{r.packets_per_carton}</td>
                      <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{r.mrp != null ? `₹ ${r.mrp.toFixed(2)}` : "—"}</td>
                      <td className={`${TD} text-right tabular-nums whitespace-nowrap`}>{r.shelf_life_months} mo</td>
                      <td className={`${TD} font-mono`}>{r.ean_code ?? "—"}</td>
                      <td className={`${TD} text-[11px] text-[var(--text-muted)]`}>{r.updated_by ?? ""}<br />{fmtWhen(r.updated_at)}</td>
                      <td className={TD}>
                        {canUpdate ? <button type="button" className="underline text-[12px]" onClick={() => openForm(r, draftOf(r))}>Edit</button> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="md:hidden flex flex-col gap-2">
              {labels.map((r) => (
                <li key={r.label_id} className={`border border-[var(--aws-border)] rounded-[2px] p-3 text-[13px] ${r.is_active ? "" : "opacity-60"}`}>
                  <div className="font-semibold break-words">{r.fg_sku_name}{r.is_active ? "" : " (retired)"}</div>
                  <div className="text-[12px] text-[var(--text-secondary)] break-words">{r.name_on_label}</div>
                  <div className="mt-1 text-[12px] flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>{LABEL_FORMAT_NAME[r.label_format]}</span>
                    <span>{r.pack_size_g} g × {r.packets_per_carton}</span>
                    {r.mrp != null ? <span>MRP ₹ {r.mrp.toFixed(2)}</span> : null}
                    <span>{r.shelf_life_months} months</span>
                    {r.ean_code ? <span className="font-mono">EAN {r.ean_code}</span> : null}
                  </div>
                  {canUpdate ? <button type="button" className={`${BTN} mt-2`} onClick={() => openForm(r, draftOf(r))}>Edit</button> : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Chrome>
  );
}
