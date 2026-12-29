// Mirrors com.candor.ims.ui.modules.ModulesActivity#MODULES — kept hardcoded
// because the server's /api/v1/auth/modules endpoint is admin-only.

import type { ComponentType, SVGProps } from "react";

export interface ModuleItem {
  title: string;
  description: string;
  badge: string;
  stat: string;
  route: string;
  implemented?: boolean;
  // Hide the tile from non-admins on /modules AND have each module's root
  // page inline-gate itself for direct navigation. Matches the existing
  // Admin tile's pattern (route === "admin" was previously hardcoded in
  // /modules/page.tsx; folded into the flag so the rule lives in one place).
  adminOnly?: boolean;
  // When set, the tile/route is visible to admins OR any user holding one of
  // these role codes (and hidden from everyone else). Distinct from adminOnly,
  // which is admin-only. Honored by /modules and the module's route guard.
  allowedRoles?: string[];
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

function PurchaseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.6a2 2 0 0 0 2-1.5L21 8H7" />
      <circle cx="9" cy="20" r="1.4" />
      <circle cx="17" cy="20" r="1.4" />
    </svg>
  );
}

function QcIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

function ProductionIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 20V10l5 3V10l5 3V8l8 4v8z" />
      <path d="M3 20h18" />
      <path d="M7 17h2M12 17h2M17 17h2" />
    </svg>
  );
}

function JobCardIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M8 3v3h8V3" />
      <path d="M8 11h8" />
      <path d="M8 15h6" />
      <path d="M8 19h4" />
    </svg>
  );
}

function SampleIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M9 3h6" />
      <path d="M10 3v6.5L5.5 17a2 2 0 0 0 1.8 3h9.4a2 2 0 0 0 1.8-3L14 9.5V3" />
      <path d="M8 14h8" />
    </svg>
  );
}

function NpdDevIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M9 3h6" />
      <path d="M10 3v6L4.5 18a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3" />
      <path d="M7 14h10" />
      <circle cx="10" cy="16.5" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="13.5" cy="18" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function TransferIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M4 8h13" />
      <path d="M14 5l3 3-3 3" />
      <path d="M20 16H7" />
      <path d="M10 13l-3 3 3 3" />
    </svg>
  );
}

function AdminIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function CustomerReturnsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 7l9-4 9 4v10l-9 4-9-4z" />
      <path d="M3 7l9 4 9-4" />
      <path d="M12 21V11" />
      <path d="M8 13l-2-1M8 13l2 1M8 13v3" />
    </svg>
  );
}

function InventoryLedgerIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M4 4h13a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H6a2 2 0 0 1-2-2z" />
      <path d="M4 7h15M4 11h15M4 15h9" />
      <path d="M8 4v16" />
    </svg>
  );
}

function BomIcon(props: SVGProps<SVGSVGElement>) {
  // A parent node branching into components — the header/line relationship
  // the module is built around.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="9" y="3" width="6" height="4" rx="1" />
      <rect x="3" y="17" width="5" height="4" rx="1" />
      <rect x="10" y="17" width="4" height="4" rx="1" />
      <rect x="16" y="17" width="5" height="4" rx="1" />
      <path d="M12 7v4" />
      <path d="M5.5 17v-3h13v3" />
      <path d="M12 14v3" />
    </svg>
  );
}

function StockTakeIcon(props: SVGProps<SVGSVGElement>) {
  // Counted cartons â€” a stack plus a tick and tally lines. Deliberately unlike
  // the three tiles it sits near: Job Card's clipboard, Inventory Ledger's
  // ruled book and Stores' shelf grid.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="4" width="8" height="7" rx="1" />
      <path d="M6 4v3" />
      <rect x="3" y="14" width="8" height="7" rx="1" />
      <path d="M6 14v3" />
      <path d="M14 8.5l2 2 4.5-4.5" />
      <path d="M14 15h7" />
      <path d="M14 18.5h4.5" />
    </svg>
  );
}

function StoresIcon(props: SVGProps<SVGSVGElement>) {
  // A shelf grid — the racked store the tile stands for. Deliberately unlike
  // Stock Take's counted cartons and Inventory Ledger's ruled book next to it.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="3" width="18" height="18" rx="1.5" />
      <path d="M3 9h18M3 15h18" />
      <path d="M9 3v18M15 3v18" />
      <path d="M5.5 7.2h2M11 7.2h2M17 13.2h2M5.5 19.2h2" />
    </svg>
  );
}

function DebtorsCollectionIcon(props: SVGProps<SVGSVGElement>) {
  // A rupee dropping into an in-tray — money owed, coming in. Deliberately
  // unlike Purchase's cart (money going out) and the box-shaped inventory tiles.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M8.5 2.5h7M8.5 5.5h7" />
      <path d="M13.5 13l-5-4.5h2c4 0 4-6 0-6" />
      <path d="M3 15h4.5l1.5 2h6l1.5-2H21" />
      <path d="M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" />
    </svg>
  );
}

function OutwardIcon(props: SVGProps<SVGSVGElement>) {
  // A loaded truck leaving - goods going out on an invoice. Deliberately unlike
  // Inter-Unit Transfer's two-way arrows and Customer Returns' incoming carton.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M2 6h11v10H2z" />
      <path d="M13 9h4l4 4v3h-8z" />
      <circle cx="6.5" cy="17.5" r="1.8" />
      <circle cx="17" cy="17.5" r="1.8" />
      <path d="M5 9.5h5M5 12.5h3" />
    </svg>
  );
}

function ProjectionsIcon(props: SVGProps<SVGSVGElement>) {
  // A rising line on axes, with a dashed run ahead: what is expected to sell.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 3v18h18" />
      <path d="M7 15l4-4 3 2 3-4" />
      <path d="M17 9l3-3" strokeDasharray="1.5 2" />
      <path d="M17.5 5.5H20.5V8.5" />
    </svg>
  );
}

export const MODULES: ModuleItem[] = [
  {
    title: "Purchase",
    description:
      "Manage Purchase Orders, receive materials, track vendor deliveries, and handle box-level inventory with thermal label printing.",
    badge: "Core",
    stat: "PO Creation & Receiving",
    route: "purchase",
    implemented: true,
    // Admins; purchase_manager and store_head through ROLE_MODULE_SCOPE; and
    // inventory_manager (an unscoped role, so it is listed here) for Material
    // In. The landing page shows each sub-tile only with its permission.
    allowedRoles: ["inventory_manager"],
    Icon: PurchaseIcon,
  },
  {
    title: "QC",
    description:
      "Inward inspection, readings capture, COA, and verdict — quality gating for incoming material.",
    badge: "Core",
    stat: "Inspect & decide",
    route: "qc",
    implemented: true,
    adminOnly: true,
    Icon: QcIcon,
  },
  {
    title: "Production",
    description:
      "Plan production, manage job cards, track fulfillment, handle MRP, indents, inventory, and day-end operations.",
    badge: "Core",
    stat: "Full Production Suite",
    route: "production",
    implemented: true,
    Icon: ProductionIcon,
  },
  {
    title: "Job Card",
    description:
      "Create, issue, and track shop-floor job cards. Record operation status, output, downtime, and operator entries against active production plans.",
    badge: "Shop floor",
    stat: "Track & manage job cards",
    route: "job-card",
    implemented: true,
    Icon: JobCardIcon,
  },
  {
    title: "Sample",
    description:
      "Raise and track sample requisitions (Basis RM, Basis FG, NPD, Internal), run approvals, issue outward & gate passes, and convert internal samples to external dispatch.",
    badge: "Core",
    stat: "Requisitions · Approvals · Gate passes",
    route: "sample",
    implemented: true,
    adminOnly: true,
    Icon: SampleIcon,
  },
  {
    title: "NPD Development",
    description:
      "New product development — raise NPD / customer-trial requests, run NPD review (approve / reject / hold), and build trial recipes into live BOMs via development job cards.",
    badge: "R&D",
    stat: "Requests · Review · Dev job cards",
    route: "npd-development",
    implemented: true,
    allowedRoles: ["npd_team", "business_head", "inventory_manager", "sales"],
    Icon: NpdDevIcon,
  },
  {
    title: "Inter-Unit Transfer",
    description:
      "Raise transfer requests, dispatch stock between units (warehouse & cold), receive against GRN, and track in-transit pending stock across CFPL/CDPL.",
    badge: "Logistics",
    stat: "Requests · Dispatch · Receive · In-Transit",
    route: "transfer",
    implemented: true,
    // Admins, plus inventory managers, who approve transfer requests before anything is
    // scanned (transfer.requests.approve, backend migration 121), and their substitutes
    // (inventory_manager_substitute, migration 120). Both are unscoped roles, so this is
    // allowedRoles (not ROLE_MODULE_SCOPE): a scope entry would hide every other tile
    // from a senior user given the substitute role on top of their own. The page itself
    // still turns away anyone who is neither admin, an approver nor the store team.
    allowedRoles: ["inventory_manager", "inventory_manager_substitute"],
    Icon: TransferIcon,
  },
  {
    title: "Outward",
    description:
      "Send boxes out against an invoice: enter the invoice, transport details and empty carton weight, then scan each box QR and type its gross weight. Net weight is worked out and saved with the article.",
    badge: "Logistics",
    stat: "Invoice · Scan boxes · Net weight",
    route: "outward",
    implemented: true,
    // Admins plus the `outward` role, and nobody else. allowedRoles covers a
    // holder whose other roles are unscoped; ROLE_MODULE_ADDS (below) covers one
    // who also holds a scoped role, or holds nothing else. Unlike Stock Take and
    // Debtors Collection this role is NOT in ROLE_MODULE_SCOPE: it can be given
    // to someone who already has other work here (stores, inventory,
    // production), and a scope entry would hide that person's other tiles.
    //
    // This mirrors, and does not replace, the real gate: backend migration 157
    // grants outward.{view,create} to this role (156 gave them to admins), and
    // every /api/v1/outward/* endpoint requires one of them.
    allowedRoles: ["outward"],
    Icon: OutwardIcon,
  },
  {
    title: "Customer Returns",
    description:
      "Log customer return (CR) documents — header + line items, box-wise weights with QR labels, business-head review, and Excel export across CFPL/CDPL.",
    badge: "Logistics",
    stat: "CR entry · Boxes · Review · Export",
    route: "customer-returns",
    implemented: true,
    // Admins, plus store heads through ROLE_MODULE_SCOPE.store_head below.
    adminOnly: true,
    Icon: CustomerReturnsIcon,
  },
  {
    title: "Inventory Ledger",
    description:
      "Tally-style, quantity-first stock ledger — Stock Summary, group/sub-group drill, item vouchers & monthly summary, batch/lots, ageing, FIFO compliance and reconciliation across CFPL/CDPL, with Excel/CSV export.",
    badge: "Inventory",
    stat: "Stock Summary · Vouchers · Batches · FIFO",
    route: "inventory-ledger",
    implemented: true,
    adminOnly: true,
    Icon: InventoryLedgerIcon,
  },
  {
    title: "BOM",
    description:
      "Browse every bill of materials in one aggregated table — RM / PM line counts, quantities and process-route timings per BOM, expandable to the full material list and ordered route.",
    badge: "Master data",
    stat: "Aggregate · Lines · Route",
    route: "bom",
    implemented: true,
    // Admin-only for now, by request. This is enforced in BOTH places on
    // purpose: 095 grants bom.view to admin and nobody else, so the API denies
    // non-admins, and this flag keeps the tile off their /modules grid. Opening
    // it up later is a role grant in the database plus dropping this flag —
    // note that a SCOPED role also needs its ROLE_MODULE_SCOPE entry, because
    // the scoped branch of the /modules filter bypasses adminOnly.
    adminOnly: true,
    Icon: BomIcon,
  },
  {
    title: "Stores",
    description:
      "Material requests sent from job cards' Material allocation tab — every request in one table with its full report on hover, issued or cancelled from here.",
    badge: "Inventory",
    stat: "Production Indents",
    route: "stores",
    implemented: true,
    // Admins plus store_head, which is scoped in through ROLE_MODULE_SCOPE (the
    // scoped branch of the /modules filter ignores adminOnly); adminOnly only hides
    // the tile from UNSCOPED non-admins. The one sub-module (Production Indents)
    // lists the floor requisitions raised from job cards via
    // /api/v1/floor-requisitions, so the real gate is
    // production.floor_requisitions.{view,issue,cancel} (app/db/111: admin,
    // floor_manager, store_head); these flags only decide who sees the tile.
    // Opening it to a role is a ROLE_MODULE_SCOPE entry ("stores/production-indents")
    // for a scoped role, or - for an unscoped role - dropping this adminOnly flag
    // AND adding an allowedRoles entry (the /modules filter checks !adminOnly
    // first, so allowedRoles alone does nothing while the flag is set).
    adminOnly: true,
    Icon: StoresIcon,
  },
  {
    title: "Stock Take",
    description:
      "Counted stock by article and place, with an append-only adjustment ledger and Excel exports.",
    badge: "Inventory",
    stat: "Counted stock · Adjustments",
    route: "stock-take",
    implemented: true,
    // Admins plus the `stock_take` role, and nobody else. Both this and the
    // ROLE_MODULE_SCOPE entry are needed, and they cover different users:
    // allowedRoles handles someone whose other roles are UNSCOPED (scopedRoutesFor
    // returns null, so the filter falls through to this list), while the scope
    // entry handles someone who ALSO holds a scoped role — that branch matches on
    // the scope map alone and never consults allowedRoles.
    //
    // This mirrors, and does not replace, the real gate: app/db/102_stock_take_rbac.sql
    // grants stock_take.{view,create,export} to this role and to admins, and every
    // /api/v1/stock-take/* endpoint requires it. Hiding a tile removes the link,
    // not the route.
    allowedRoles: ["stock_take"],
    Icon: StockTakeIcon,
  },
  {
    title: "Debtors Collection",
    description:
      "DPD view of what customers owe — CD-CF and APMC + Non-APMC outstanding split into age buckets, with CD / CF, sales person and type breakdowns, and Call now from contact numbers.",
    badge: "Finance",
    stat: "DPD · CD-CF · APMC + Non-APMC",
    route: "debtors-collection",
    implemented: true,
    // Admins plus the `debtors_collection` role, and nobody else. Both this and
    // the ROLE_MODULE_SCOPE entry are needed, for the same reason as Stock Take:
    // allowedRoles covers a holder whose other roles are unscoped, the scope
    // entry one who also holds a scoped role.
    //
    // This mirrors, and does not replace, the real gate: backend migration 136
    // grants debtors_collection.{view,call,edit,export} to this role (upload and
    // delete stay with admins), and every /api/collections/* Route Handler checks
    // the one it needs (lib/server/collections.ts, lib/debtors-access.ts).
    allowedRoles: ["debtors_collection"],
    Icon: DebtorsCollectionIcon,
  },
  {
    title: "Projections",
    description:
      "What each customer is expected to buy: article, quantity in kg and value in INR. Add, search, edit and delete projections, with kg and INR totals.",
    badge: "Sales",
    stat: "Customer · Article · Kg · INR",
    route: "projections",
    implemented: true,
    // Admins plus the `projections` role, an add-on role like `outward` (see
    // ROLE_MODULE_ADDS): it is given next to whatever else the person holds and
    // never hides their other tiles.
    //
    // This mirrors, and does not replace, the real gate: backend migration 166
    // grants projections.{view,create,edit,delete} to this role and to admins,
    // and every /api/v1/projections/* endpoint requires one of them.
    allowedRoles: ["projections"],
    Icon: ProjectionsIcon,
  },
  {
    title: "Admin",
    description:
      "Manage users, assign roles, edit factory / floor scope, and curate the permission catalog. Admin role required.",
    badge: "Admin",
    stat: "Users · Roles · Permissions",
    route: "admin",
    implemented: true,
    adminOnly: true,
    Icon: AdminIcon,
  },
];

// ── Role scoping ────────────────────────────────────────────────────────────
// Roles that are restricted to an explicit set of module routes. A non-admin
// user holding a scoped role sees ONLY the listed routes on /modules — this
// overrides the default adminOnly/allowedRoles visibility (so a scoped role can
// see a tile that is otherwise adminOnly, e.g. Purchase). Admins are never
// scoped. A user holding several scoped roles gets the union of their routes.
export const ROLE_MODULE_SCOPE: Record<string, string[]> = {
  // purchase_manager also gets Production Indents: auth_schema grants it
  // production.indents.{view,send,acknowledge,link_po} — the RM/PM shortage
  // indents it converts into POs — so scoping it to "purchase" alone hid a
  // surface it already holds write permissions on.
  purchase_manager: ["purchase", "production/prod-indents"],
  // store_head = stores/Material-In clerk: receiving ONLY. Scoped to the
  // material-in sub-route, not the whole tile — the Purchase tile still shows
  // (a sub-route keeps its parent visible, see scopeAllowsRoute) but PO Upload
  // and Vendor Management are hidden and their routes bounce. Mirrors the
  // backend, where 085 grants store_head purchase.material_in.* and nothing
  // else, so purchase.po.* / vendor.* would 403 anyway. The scope also
  // overrides Purchase's adminOnly flag.
  // …plus Floor Requisitions, where stores issues what the floor asked for from a
  // job card (production.floor_requisitions.{view,issue,cancel}, app/db/111), and
  // the same requests under Stores → Production Indents (table + request report).
  // That sub-route key also shows the Stores tile, overriding its adminOnly flag.
  // …plus Inter-Unit Transfer: the store team of the warehouse a request asks stock FROM
  // accepts or rejects it, and scans and sends it once an inventory manager has approved
  // it — backend transfer.requests.accept (migration 121). The page gate checks that.
  // …plus Customer Returns: the store team receives a return, so backend migration 163
  // grants store_head customer_returns.{returns.create,edit,delete, boxes.edit}. The
  // entry overrides the tile's adminOnly flag; the screens gate on returns.create.
  store_head:    ["purchase/material-in", "production/floor-requisitions", "stores/production-indents", "transfer", "customer-returns"],
  // Scoped production roles. Keys are either a top-level module route
  // ("job-card") or a "<module>/<sub>" sub-route for finer gating WITHIN a
  // landing page — SO Creation / Planning / Plan List / Production Indents all
  // live under the one "production" tile, so they need sub-route keys. See
  // scopeAllowsRoute.
  so_creator:    ["production/so-creation"],
  // planner also gets SO Creation (Sales-Register upload lives there) so a
  // planner can bring in demand before building a plan, plus Production Indents
  // (auth_schema + 075 grant planner both production.indents.* and
  // production.production_indents.*).
  // No "bom" entry: the BOM module is admin-only for now. Listing it here
  // would UNDO that — the scoped branch of the /modules filter matches on this
  // list alone and never consults adminOnly, so a scope entry makes a tile
  // visible to that role regardless of the flag. Re-add it here (and grant
  // bom.view in the database) when planners are meant to have it.
  // …plus Carton Labels (the carton label master): backend migration 160 grants
  // planner and production_head production.carton_labels.{view,create,update}.
  // production_head needs no entry here: it is not a scoped role, so the
  // permission alone shows it the tile.
  planner:       ["production/so-creation", "production/planning", "production/plan-list", "production/prod-indents", "production/carton-labels", "job-card"],
  floor_manager: ["job-card"],
  // Stock take is the whole job for this role, so it is scoped to that one tile.
  // Listed here as well as in the tile's allowedRoles because a user holding
  // stock_take TOGETHER WITH a scoped role (a floor_manager who also counts —
  // the expected case) takes the scoped branch of the filter, which unions the
  // scope lists and ignores allowedRoles entirely.
  stock_take:    ["stock-take"],
  // Collections staff: Debtors Collection is the whole job, so the role is scoped
  // to that one tile, and listed in the tile's allowedRoles too, like stock_take.
  // The cost of scoping: a user given this role ON TOP of an unscoped one (sales,
  // business_head) sees only this tile, since the scoped branch wins. Fine for
  // dedicated staff; for anyone else, drop this entry and keep allowedRoles.
  debtors_collection: ["debtors-collection"],
  // QC roles see only the standalone QC module (inward inspection / NCR /
  // parameters). The scope overrides the QC tile's adminOnly flag (like
  // purchase); the QC landing page admits qc_manager/qc_inspector to match.
  qc_manager:    ["qc"],
  qc_inspector:  ["qc"],
};

// ── Add-on roles ────────────────────────────────────────────────────────────
// Roles that ADD routes to whatever else their holder may see. A scoped role
// (above) narrows its holder to its own list, which is right for a role that is
// someone's whole job and wrong for one handed out on top of another: given to
// an inventory manager, a scoped `outward` would hide Purchase and Transfer.
//
// Next to other roles an add-on role never scopes its holder. What it does, for
// a holder who:
//   * also has a scoped role (store_head + outward): its routes join that
//     scope, which would otherwise ignore the tile's allowedRoles;
//   * has only unscoped roles (inventory_manager + outward): nothing here —
//     the user stays unscoped and the tile's allowedRoles shows it;
//   * has nothing but add-on roles (a dispatch clerk with outward alone): the
//     user is scoped to these routes, like any other single-module role.
// A route listed here must also name its role in the tile's allowedRoles.
export const ROLE_MODULE_ADDS: Record<string, string[]> = {
  outward: ["outward"],
  projections: ["projections"],
};

/** The routes a scoped user may see, or `null` when the user is not scoped (in
 *  which case the caller applies the default adminOnly/allowedRoles rules).
 *  Admins are never scoped. Add-on roles (ROLE_MODULE_ADDS) widen a scope and,
 *  held alone, are one. */
export function scopedRoutesFor(roles: string[], isAdmin: boolean): string[] | null {
  if (isAdmin) return null;
  const scoped = roles.flatMap((r) => routesOf(ROLE_MODULE_SCOPE, r));
  const onlyAddOns = roles.length > 0 && roles.every((r) => Object.hasOwn(ROLE_MODULE_ADDS, r));
  if (scoped.length === 0 && !onlyAddOns) return null;
  const added = roles.flatMap((r) => routesOf(ROLE_MODULE_ADDS, r));
  const routes = [...new Set([...scoped, ...added])];
  return routes.length > 0 ? routes : null;
}

// A role's own entry in one of the maps above. An own-property read, so a role
// name is never matched against something every object carries ("toString").
function routesOf(map: Record<string, string[]>, role: string): string[] {
  return Object.hasOwn(map, role) ? map[role] : [];
}

/** Whether a user may see/enter route `key` — a top-level tile route
 *  ("production", "job-card") or a sub-route ("production/so-creation"). Admins
 *  and unscoped users (null scope) are always allowed. For a scoped user a scope
 *  entry matches: its exact route; any ANCESTOR of `key` (scope "job-card"
 *  allows "job-card"); or the PARENT tile of a scoped sub-route (scope
 *  "production/planning" keeps the "production" tile visible). */
export function scopeAllowsRoute(roles: string[], isAdmin: boolean, key: string): boolean {
  const scoped = scopedRoutesFor(roles, isAdmin);
  if (scoped === null) return true;
  return scoped.some((k) => k === key || k.startsWith(key + "/") || key.startsWith(k + "/"));
}
