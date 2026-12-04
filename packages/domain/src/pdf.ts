import { existsSync } from "node:fs";
import PDFDocument from "pdfkit";
import { Sequelize } from "sequelize";
import { RequestContext } from "@reales/database";
import { authorize } from "@reales/rbac";
import { createDocument } from "./documents";
import { getInvoice, getPayment } from "./finance";
import { getSetting } from "./config";
import { getLease } from "./leases";
import { getOffer } from "./offers";
import { getOwnerStatement } from "./statements";
import { bidiRuns, hasArabic, SHAPE_FEATURES, shapeLine, wrapLogical } from "./pdf-bidi";
import { withUow } from "./uow";

export interface PdfSpec {
  title: string; subtitle?: string; watermark?: string;
  meta?: Array<[string, string]>;
  sections: Array<{ heading: string; paragraphs?: string[]; table?: { columns: string[]; rows: string[][]; align?: Array<"left" | "right"> } }>;
  footer?: string;
}

/**
 * A TrueType/OpenType font with Arabic AND Latin glyphs (for example IBM Plex Sans Arabic, Amiri or Tahoma), set with PDF_FONT_ARABIC (and optionally
 * PDF_FONT_ARABIC_BOLD). Only text that contains Arabic uses it; everything else stays in Helvetica. Without it Arabic prints as "?".
 */
export function arabicPdfFonts(): { regular: string; bold: string } | null {
  const regular = process.env.PDF_FONT_ARABIC, bold = process.env.PDF_FONT_ARABIC_BOLD || regular;
  return regular && bold && existsSync(regular) && existsSync(bold) ? { regular, bold } : null;
}

type Face = "Helvetica" | "Helvetica-Bold" | "Helvetica-Oblique";

/**
 * Plain, dependency-light PDF in Helvetica. Arabic text (names, addresses, descriptions) is shaped and laid out right-to-left with the font from
 * `arabicPdfFonts()` when one is configured (see pdf-bidi.ts); otherwise non-Latin characters are replaced with "?" rather than printed as garbage.
 */
export function renderPdf(spec: PdfSpec): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: spec.title, Producer: "Reales CRM" } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    const latin = (s: string) => String(s ?? "").replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ]/g, "?");
    const W = doc.page.width - 100;
    const ar = arabicPdfFonts();
    if (ar) { doc.registerFont("ar", ar.regular); doc.registerFont("ar-bold", ar.bold); }
    const isArabic = (s: string) => !!ar && hasArabic(s);
    const setFace = (s: string, face: Face) => doc.font(isArabic(s) ? (face === "Helvetica-Bold" ? "ar-bold" : "ar") : face);
    const linesOf = (s: string, width: number) => wrapLogical(s, width, (t) => doc.widthOfString(t, { features: SHAPE_FEATURES as never }));
    /** Height of `s` in `width` with the current font size. */
    const heightOf = (s: string, face: Face, width: number) => {
      setFace(s, face);
      return isArabic(s) ? linesOf(s, width).length * doc.currentLineHeight(true) : doc.heightOfString(latin(s), { width });
    };
    /** Write `s` at (x, y) or at the cursor. Arabic text is wrapped on its logical order and right-aligned when the paragraph is right-to-left. */
    const put = (s: string, face: Face, o: { x?: number; y?: number; width?: number; align?: "left" | "right" | "center" } = {}) => {
      const str = String(s ?? "");
      setFace(str, face);
      if (!isArabic(str)) {
        const opts = { width: o.width ?? W, align: o.align ?? "left" };
        if (o.x !== undefined) doc.text(latin(str), o.x, o.y ?? doc.y, opts); else doc.text(latin(str), opts);
        return;
      }
      const width = o.width ?? W, x = o.x ?? doc.x;
      const align = !o.align || o.align === "left" ? (bidiRuns(str).rtl ? "right" : "left") : o.align;
      let y = o.y ?? doc.y;
      for (const line of linesOf(str, width)) {
        if (o.y === undefined && y + doc.currentLineHeight(true) > doc.page.height - doc.page.margins.bottom) { doc.addPage(); y = doc.y; }
        doc.text(shapeLine(line), x, y, { width, align, lineBreak: false, features: SHAPE_FEATURES as never });
        y += doc.currentLineHeight(true);
      }
      doc.x = x;
      doc.y = y;
    };

    const watermark = () => {
      if (!spec.watermark) return;
      // runs on every new page, possibly mid-paragraph: keep the caller's font, size and cursor (save/restore only covers graphics state)
      const d = doc as any, keep = { font: d._font, size: d._fontSize, x: doc.x, y: doc.y };
      doc.save().rotate(-35, { origin: [300, 420] }).font("Helvetica").fontSize(64).fillColor("#e6e6e6").text(latin(spec.watermark), 60, 380, { width: 480, align: "center" }).restore();
      d._font = keep.font; d._fontSize = keep.size; doc.x = keep.x; doc.y = keep.y;
      doc.fillColor("#000000");
    };
    watermark();
    doc.on("pageAdded", watermark);

    doc.fontSize(20); put(spec.title, "Helvetica-Bold");
    if (spec.subtitle) { doc.fontSize(11).fillColor("#555555"); put(spec.subtitle, "Helvetica"); doc.fillColor("#000000"); }
    doc.moveDown(0.8);
    for (const [k, v] of spec.meta ?? []) {
      // label and value side by side, so an Arabic value can run right-to-left in its own column
      doc.fontSize(10);
      const y = doc.y, h = Math.max(heightOf(k, "Helvetica-Bold", 130), heightOf(v, "Helvetica", W - 135));
      put(`${k}:`, "Helvetica-Bold", { x: 50, y, width: 130 });
      put(v, "Helvetica", { x: 185, y, width: W - 135 });
      doc.x = 50; doc.y = y + h + 2;
    }
    for (const s of spec.sections) {
      doc.moveDown(1).fontSize(13); put(s.heading, "Helvetica-Bold");
      doc.moveDown(0.3);
      for (const p of s.paragraphs ?? []) { doc.fontSize(10); put(p, "Helvetica"); doc.moveDown(0.4); }
      if (s.table) {
        const cols = s.table.columns.length, cw = W / cols;
        const row = (cells: string[], bold: boolean) => {
          if (doc.y > doc.page.height - 90) doc.addPage();
          const y = doc.y, face: Face = bold ? "Helvetica-Bold" : "Helvetica";
          doc.fontSize(9);
          let h = 12;
          cells.forEach((c) => { h = Math.max(h, heightOf(c, face, cw - 6)); });
          cells.forEach((c, i) => put(c, face, { x: 50 + i * cw, y, width: cw - 6, align: s.table!.align?.[i] ?? "left" }));
          doc.x = 50;
          doc.y = y + h + 4;
          doc.moveTo(50, doc.y - 2).lineTo(50 + W, doc.y - 2).strokeColor("#dddddd").stroke().strokeColor("#000000");
        };
        row(s.table.columns, true);
        for (const r of s.table.rows) row(r, false);
      }
    }
    if (spec.footer) { doc.moveDown(1.5).fontSize(8).fillColor("#555555"); put(spec.footer, "Helvetica-Oblique"); }
    doc.end();
  });
}

const money = (v: unknown, c = "AED") => `${c} ${Number(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : "-");
const nameOf = (c: any) => [c?.firstName, c?.lastName].filter(Boolean).join(" ") || c?.companyName || "Unnamed";

async function tenantName(sq: Sequelize, ctx: RequestContext) {
  return withUow(sq, ctx, async (u) => ((await u.sq.query<any>("SELECT name FROM tenants WHERE id=:t", { replacements: { t: ctx.tenantId }, transaction: u.tx, type: "SELECT" as any })) as any[])[0]?.name ?? "");
}
async function contactName(sq: Sequelize, ctx: RequestContext, id: string | null | undefined) {
  if (!id) return "-";
  return withUow(sq, ctx, async (u) => nameOf((await u.repo("Contact").findById(id, { transaction: u.tx }))?.get({ plain: true })));
}

// ---------------------------------------------------------------- documents
export async function receiptPdf(sq: Sequelize, ctx: RequestContext, paymentId: string) {
  const p: any = await getPayment(sq, ctx, paymentId); // enforces finance.read (tenant-wide)
  const org = await tenantName(sq, ctx);
  const payer = await contactName(sq, ctx, p.contactId);
  return renderPdf({
    title: "Payment receipt", subtitle: org,
    meta: [["Receipt no.", p.receipt?.number ?? "(not issued)"], ["Date", date(p.receivedAt ?? p.createdAt)], ["Received from", payer], ["Method", String(p.method).replace("_", " ")], ["Status", p.status]],
    sections: [
      { heading: "Amount", paragraphs: [money(p.amount, p.currency)] },
      { heading: "Applied to", table: { columns: ["Invoice / item", "Amount"], rows: p.allocations.map((a: any) => [String(a.invoiceId ?? a.id).slice(0, 8), money(a.amount, p.currency)]), align: ["left", "right"] } },
    ],
    footer: "This receipt acknowledges payment received. It is generated by Reales CRM; VAT treatment follows the related tax invoice.",
  });
}

/**
 * Invoice PDF laid out for the UAE VAT rules on tax invoices: the words "Tax Invoice", the supplier's name, address and TRN, a sequential number,
 * the issue date, each line with quantity, unit price, VAT rate and VAT, and the totals with VAT in AED. Without a TRN in the finance settings
 * the document is titled "Invoice" and says so, because a document without a TRN is not a valid tax invoice. Drafts and void invoices are watermarked.
 */
export async function invoicePdf(sq: Sequelize, ctx: RequestContext, invoiceId: string) {
  const inv: any = await getInvoice(sq, ctx, invoiceId); // enforces finance.read and its scope
  const [legal, trn, address] = await Promise.all([
    getSetting<string>(sq, ctx.tenantId, "finance.legal_name"), getSetting<string>(sq, ctx.tenantId, "finance.trn"), getSetting<string>(sq, ctx.tenantId, "finance.address"),
  ]);
  const org = legal || (await tenantName(sq, ctx));
  const c: any = await withUow(sq, ctx, async (u) => (await u.repo("Contact").findById(inv.contactId, { transaction: u.tx }))?.get({ plain: true }));
  const customer = c ? nameOf(c) : "-";
  const customerAddress = c ? [c.addressLine, c.city, c.country].filter(Boolean).join(", ") : "";
  const fx = Number(inv.fxRateToAed) > 0 ? Number(inv.fxRateToAed) : null;
  const aed = (v: unknown) => money(Math.round(Number(v) * fx! * 100) / 100, "AED");
  const cur = inv.currency ?? "AED";
  const pct = (r: unknown) => `${Number(r).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  const notes = [
    ...(trn ? [] : ["The supplier's VAT TRN is not set in Settings > Finance, so this document is not a tax invoice."]),
    ...(cur !== "AED" && !fx ? [`Amounts are in ${cur}. UAE VAT rules require the VAT amount to be stated in AED as well, with the exchange rate used; this invoice has no rate recorded.`] : []),
  ];
  return renderPdf({
    title: trn ? "Tax Invoice" : "Invoice",
    subtitle: [org, address, trn ? `TRN ${trn}` : null].filter(Boolean).join("  |  "),
    watermark: inv.status === "draft" ? "DRAFT" : inv.status === "void" ? "VOID" : undefined,
    meta: [["Invoice no.", inv.number], ["Date of issue", inv.issuedAt ? date(inv.issuedAt) : "(not issued)"], ["Due", inv.dueDate ? String(inv.dueDate).slice(0, 10) : "-"], ["Bill to", customer], ...(customerAddress ? [["Address", customerAddress] as [string, string]] : []), ...(c?.vatTrn ? [["Customer TRN", String(c.vatTrn)] as [string, string]] : []), ["Currency", cur], ...(fx ? [["Exchange rate", `1 ${cur} = ${fx} AED`] as [string, string]] : [])],
    sections: [
      { heading: "Lines", table: { columns: ["Description", "Qty", "Unit price", "VAT rate", "Net", "VAT"], align: ["left", "right", "right", "right", "right", "right"],
        rows: (inv.lines ?? []).map((l: any) => [String(l.description), String(Number(l.quantity)), money(l.unitPrice, cur), pct(l.vatRate), money(l.amount, cur), money(l.vatAmount, cur)]) } },
      { heading: "Totals", table: { columns: ["", "Amount"], align: ["left", "right"], rows: [["Total excluding VAT", money(inv.subtotal, cur)], ["VAT", money(inv.vatAmount, cur)], ["Total including VAT", money(inv.total, cur)], ...(fx ? [["VAT in AED", aed(inv.vatAmount)], ["Total including VAT in AED", aed(inv.total)]] : []), ["Paid", money(inv.paid, cur)], ["Balance due", money(inv.outstanding, cur)]] } },
      ...(notes.length ? [{ heading: "Notes", paragraphs: notes }] : []),
    ],
    footer: `Generated by Reales CRM for ${org}.`,
  });
}

export async function leaseContractDraftPdf(sq: Sequelize, ctx: RequestContext, leaseId: string) {
  const l: any = await getLease(sq, ctx, leaseId);
  const org = await tenantName(sq, ctx);
  const names = new Map<string, string>();
  for (const p of l.parties) names.set(p.contactId, await contactName(sq, ctx, p.contactId));
  const by = (role: string) => l.parties.filter((p: any) => p.role === role).map((p: any) => names.get(p.contactId)).join(", ") || "-";
  return renderPdf({
    title: "Tenancy agreement (DRAFT)", subtitle: `Prepared by ${org}`, watermark: "DRAFT",
    meta: [["Term", `${l.startsOn} to ${l.endsOn}`], ["Annual rent", money(l.annualRent, l.currency)], ["Instalments", String(l.installments)], ["Registration ref.", l.registrationRef ?? "to be registered"]],
    sections: [
      { heading: "Parties", paragraphs: [`Landlord: ${by("landlord")}`, `Tenant: ${by("tenant")}`, ...(by("guarantor") !== "-" ? [`Guarantor: ${by("guarantor")}`] : [])] },
      { heading: "Rent schedule", table: { columns: ["#", "Due", "Amount"], rows: l.schedule.map((r: any) => [String(r.seq), String(r.dueDate), money(r.amount, l.currency)]), align: ["left", "left", "right"] } },
      { heading: "Security deposit", paragraphs: [l.deposit ? `${money(l.deposit.amount, l.currency)} (${l.deposit.status})` : "None recorded."] },
      { heading: "Addenda", paragraphs: l.addenda.length ? l.addenda.map((a: any) => `${a.title} (effective ${a.effectiveOn})`) : ["None."] },
    ],
    footer: "DRAFT SUMMARY of commercial terms generated from CRM data. It is NOT a legal tenancy contract: use the approved contract form for the jurisdiction, have it reviewed by counsel, and register it with the competent authority (e.g. Ejari/Tawtheeq) before activation.",
  });
}

export async function ownerStatementPdf(sq: Sequelize, ctx: RequestContext, statementId: string) {
  return statementPdfFromRow(await getOwnerStatement(sq, ctx, statementId), await tenantName(sq, ctx));
}

/** Also used by the owner portal, which has already proven the owner may see this statement. */
export function statementPdfFromRow(s: any, org: string) {
  return renderPdf({
    title: `Owner statement ${s.period}`, subtitle: `${org} - portfolio ${s.portfolioName ?? ""}`.trim(), watermark: s.status === "draft" ? "DRAFT" : undefined,
    meta: [["Period", s.period], ["Status", s.status], ["Issued", date(s.issuedAt)]],
    sections: [{
      heading: "Summary",
      table: { columns: ["Item", "Amount"], align: ["left", "right"], rows: [["Rent collected", money(s.rentCollected, s.currency)], [`Management fee (${s.detail?.feePct ?? 0}%)`, `- ${money(s.managementFee, s.currency)}`], ["Maintenance costs", `- ${money(s.maintenanceCost, s.currency)}`], ["Net payable to owner", money(s.netPayable, s.currency)]] },
    }],
    footer: "Figures are calculated from recorded rent allocations and completed work orders for the period. A draft statement is provisional.",
  });
}

export async function offerLetterPdf(sq: Sequelize, ctx: RequestContext, offerId: string) {
  const o: any = await getOffer(sq, ctx, offerId);
  const org = await tenantName(sq, ctx);
  const buyer = await contactName(sq, ctx, o.contactId);
  return renderPdf({
    title: "Offer to purchase", subtitle: org, watermark: o.status === "accepted" ? undefined : "NOT BINDING",
    meta: [["Offer date", date(o.createdAt)], ["Buyer", buyer], ["Status", o.status], ["Valid until", date(o.validUntil)]],
    sections: [
      { heading: "Terms", paragraphs: [`Current offered amount: ${money(o.currentAmount, o.currency ?? "AED")}`, ...(o.depositAmount ? [`Holding deposit: ${money(o.depositAmount, o.currency ?? "AED")}`] : [])] },
      { heading: "Negotiation history", table: { columns: ["Rev.", "Amount", "Party", "Date"], rows: (o.revisions ?? []).map((r: any) => [String(r.revision), money(r.amount, o.currency ?? "AED"), String(r.byParty ?? "-"), date(r.createdAt)]), align: ["left", "right", "left", "left"] } },
    ],
    footer: "This letter records commercial terms only. A binding sale requires the signed sale agreement and the registration steps required by the competent authority.",
  });
}

/** Save a rendered PDF into the document store (immutable versions, content hash, document permissions apply). */
export async function savePdfAsDocument(sq: Sequelize, ctx: RequestContext, title: string, bytes: Buffer, links: Array<{ entityType: any; entityId: string }> = [], kind: "contract" | "receipt" | "invoice" | "other" = "other") {
  authorize(ctx, "document.manage");
  return createDocument(sq, ctx, { title, kind, links, file: { filename: `${title.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 80)}.pdf`, mime: "application/pdf", bytes } });
}
