import { Sequelize } from "sequelize";
import type { RequestContext } from "@reales/database";
import { authorize, hasPermission } from "@reales/rbac";
import { aiComplete, AiUnavailableError, parseAiJson } from "./ai";
import { getConversation } from "./messaging";
import { listingRef, scopedListing } from "./listings";
import { ConflictError, NotFoundError, withUow } from "./uow";

type Http = typeof fetch;
const nice = (v: unknown) => String(v ?? "").replace(/_/g, " ");
/** Numbers in a text, with Arabic-Indic digits read as Western ones and thousands separators dropped. */
export function numbersIn(t: string): string[] {
  const western = t.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return (western.replace(/(?<=\d)[,\u066C](?=\d{3})/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(Number(n)));
}
/** Every number the model wrote must come from the facts it was given (no invented sizes, prices or distances). */
function assertNoNewNumbers(facts: string, out: string) {
  const allowed = new Set(numbersIn(facts));
  const extra = numbersIn(out).filter((n) => !allowed.has(n) && Number(n) > 10); // small counts ("2 pools", "5 minutes") are left to review
  if (extra.length) throw new AiUnavailableError(`The AI draft contained figures that are not in the listing (${[...new Set(extra)].slice(0, 3).join(", ")}). Try again or write it by hand.`);
}

// ---------------------------------------------------------------- listing copy in English and Arabic
export interface ListingCopy { title: string; description: string; titleAr: string; descriptionAr: string }

/**
 * Draft a listing title and description in English AND Arabic from the listing's own facts. Nothing is saved: the agent reviews the draft and saves it
 * through the normal listing edit (so the publication gate still applies). Needs listing.manage on that listing.
 */
export async function draftListingCopy(sq: Sequelize, ctx: RequestContext, listingId: string, o: { tone?: "professional" | "luxury" | "friendly"; http?: Http } = {}): Promise<ListingCopy> {
  const facts = await withUow(sq, ctx, async (u) => {
    const l: any = await scopedListing(u, ctx, listingId);
    authorize(ctx, "listing.manage", listingRef(l));
    const unit: any = await u.repo("Unit").findById(l.get("unitId"), { transaction: u.tx });
    const b: any = unit ? await u.repo("Building").findById(unit.get("buildingId"), { transaction: u.tx }) : null;
    const f: Record<string, unknown> = {
      purpose: l.get("purpose") === "rent" ? "for rent" : "for sale", type: nice(unit?.get("type")), bedrooms: unit?.get("bedrooms"), bathrooms: unit?.get("bathrooms"),
      area_sqft: unit?.get("areaSqft") ? Number(unit.get("areaSqft")) : null, plot_sqft: unit?.get("plotAreaSqft") ? Number(unit.get("plotAreaSqft")) : null, view: unit?.get("view"), floor: unit?.get("floor"),
      building: b?.get("name"), community: b?.get("community"), sub_community: b?.get("subCommunity"), city: b?.get("city"),
      price: l.get("price") ? `${Number(l.get("price")).toLocaleString("en-US")} ${l.get("currency")}` : null,
      rent_frequency: l.get("purpose") === "rent" ? l.get("rentFrequency") : null, cheques: l.get("cheques"), furnishing: nice(l.get("furnishing")), parking_spaces: l.get("parkingSpaces"),
      completion: nice(l.get("completionStatus")), ownership: nice(l.get("ownership")), year_built: l.get("yearBuilt"), available_from: l.get("availableFrom"),
      features: Array.isArray(l.get("features")) ? l.get("features") : null, current_title: l.get("title"), current_description: (l.get("description") ?? "").slice(0, 1500),
    };
    return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)));
  });
  const factsText = JSON.stringify(facts);
  const r = await aiComplete(sq, ctx, {
    task: "listing_description", maxTokens: 1400, temperature: 0.5, json: true,
    system: [
      "You write property listing copy for a licensed real-estate brokerage in the UAE, for Bayut, Property Finder and the brokerage website.",
      `Tone: ${o.tone ?? "professional"}. Use ONLY the facts given. Never invent sizes, prices, distances, amenities, views, returns or awards.`,
      "Dubai advertising rules: no misleading claims, no guaranteed returns or yields, no 'best price' or 'lowest price' claims, no discriminatory wording.",
      "Write a title of at most 80 characters and a description of 80 to 180 words with a short paragraph and a few bullet points (lines starting with '- ').",
      "Then write the same in Modern Standard Arabic (natural Arabic, not word-for-word; keep numbers as digits).",
      'Reply ONLY with JSON: {"title": "...", "description": "...", "titleAr": "...", "descriptionAr": "..."}',
    ].join("\n"),
    prompt: factsText,
  }, o.http);
  let copy: ListingCopy;
  try { copy = parseAiJson<ListingCopy>(r.text); } catch { throw new AiUnavailableError("The AI reply could not be read. Try again."); }
  for (const k of ["title", "description", "titleAr", "descriptionAr"] as const) {
    if (typeof copy[k] !== "string" || !copy[k].trim()) throw new AiUnavailableError("The AI reply was incomplete. Try again.");
    copy[k] = copy[k].trim();
  }
  copy.title = copy.title.slice(0, 255); copy.titleAr = copy.titleAr.slice(0, 255);
  copy.description = copy.description.slice(0, 10000); copy.descriptionAr = copy.descriptionAr.slice(0, 10000);
  assertNoNewNumbers(factsText, `${copy.title} ${copy.description} ${copy.titleAr} ${copy.descriptionAr}`);
  return copy;
}

// ---------------------------------------------------------------- translation
/** Translate text between English and Arabic (real-estate register). Any signed-in user; the text is masked like every other call. */
export async function translateText(sq: Sequelize, ctx: RequestContext, text: string, to: "ar" | "en", http?: Http): Promise<{ text: string }> {
  const src = text.trim();
  if (!src) throw new ConflictError("Nothing to translate");
  if (src.length > 5000) throw new ConflictError("Text is too long to translate at once (5,000 characters)");
  const r = await aiComplete(sq, ctx, {
    task: "translate", maxTokens: Math.min(2000, Math.ceil(src.length * 1.5) + 50), temperature: 0.2,
    system: `Translate the user's text into ${to === "ar" ? "Modern Standard Arabic" : "English"} for a UAE real-estate context. Keep numbers, prices, unit references, names and line breaks. Output only the translation.`,
    prompt: src,
  }, http);
  assertNoNewNumbers(src, r.text);
  return { text: r.text };
}

// ---------------------------------------------------------------- inbox reply suggestion
/** Suggest the next reply in a WhatsApp/SMS/e-mail conversation, in the customer's language. Nothing is sent: the agent edits and sends it. */
export async function suggestReply(sq: Sequelize, ctx: RequestContext, conversationId: string, http?: Http): Promise<{ reply: string }> {
  if (!hasPermission(ctx, "inbox.send")) throw new NotFoundError("Conversation");
  const c: any = await getConversation(sq, ctx, conversationId, false); // scope-checked
  const msgs = (c.messages as any[]).slice(-12);
  if (!msgs.length) throw new ConflictError("There is nothing to reply to yet");
  const transcript = msgs.map((m) => `${m.direction === "inbound" ? "Customer" : "Agent"}: ${String(m.body).slice(0, 800)}`).join("\n");
  const r = await aiComplete(sq, ctx, {
    task: "reply_draft", maxTokens: 400, temperature: 0.4,
    system: [
      `You draft the next ${c.channel === "email" ? "e-mail" : "chat"} reply for a real-estate agent at a UAE brokerage. Reply in the language of the customer's last message.`,
      "Be brief, warm and professional. Answer what was asked; suggest a next step (call, viewing) when it fits.",
      "Never invent prices, availability, fees or legal facts that are not in the conversation; offer to check instead. Output only the reply text.",
    ].join("\n"),
    prompt: transcript,
  }, http);
  return { reply: r.text.slice(0, 2000) };
}
