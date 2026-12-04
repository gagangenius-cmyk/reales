import { Sequelize } from "sequelize";
import type { RequestContext } from "@reales/database";
import { getSetting } from "./config";
import { ConflictError, withUow } from "./uow";

/**
 * One gateway for every language-model call the CRM makes, over OpenAI and Google Gemini (plain HTTPS, no SDK).
 *
 * - Off unless the workspace turns it on (setting `ai.enabled`) AND the server has a key (OPENAI_API_KEY and/or GEMINI_API_KEY).
 * - `ai.provider` picks the first provider; the other one, if configured, is the fallback when the first fails or times out.
 * - Personal data is masked before it leaves the server (phones, e-mails, Emirates ID, passport-like numbers, IBANs) unless the workspace sets
 *   `ai.allow_personal_data` (UAE PDPL: sending personal data to a processor abroad is a decision the controller has to make deliberately).
 * - Every call is written to the audit log (task, provider, model, tokens), never the prompt or the answer.
 * - The model never touches the database: callers build the prompt from data the user may already see, and get text back.
 */

export type AiProviderCode = "openai" | "gemini";
export type AiTask = "listing_description" | "translate" | "reply_draft" | "lead_summary" | "bot";
export interface AiCall { task: AiTask; system: string; prompt: string; maxTokens: number; temperature?: number; json?: boolean }
export interface AiResult { text: string; provider: AiProviderCode; model: string; tokens: number }
type Http = typeof fetch;

export class AiUnavailableError extends ConflictError {
  constructor(message: string) { super(message); this.name = "AiUnavailableError"; }
}

const TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS ?? 30000);
const model = (p: AiProviderCode) => (p === "openai" ? process.env.OPENAI_MODEL || "gpt-4.1-mini" : process.env.GEMINI_MODEL || "gemini-2.5-flash");
const keyOf = (p: AiProviderCode) => (p === "openai" ? process.env.OPENAI_API_KEY : process.env.GEMINI_API_KEY);
export const configuredAiProviders = (): AiProviderCode[] => (["openai", "gemini"] as const).filter((p) => !!keyOf(p));

// ---------------------------------------------------------------- personal-data masking
const MASKS: Array<[RegExp, string]> = [
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"],
  [/\b784[- ]?\d{4}[- ]?\d{7}[- ]?\d\b/g, "[emirates-id]"],
  [/\bAE\d{2}(?: ?\d){19}\b/gi, "[iban]"],
  [/(?:\+|00)\d[\d\s().-]{7,}\d/g, "[phone]"],
  [/\b0\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b/g, "[phone]"],
  [/\b[A-Z]{1,2}\d{6,8}\b/g, "[document-no]"],
];
/** Replace personal identifiers with placeholders. Exported for tests. */
export function maskPersonalData(text: string): string {
  return MASKS.reduce((t, [re, ph]) => t.replace(re, ph), text);
}

// ---------------------------------------------------------------- providers
async function callOpenAi(c: AiCall, http: Http): Promise<AiResult> {
  const m = model("openai");
  const res = await http("https://api.openai.com/v1/chat/completions", {
    method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { authorization: `Bearer ${keyOf("openai")}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: m, max_completion_tokens: c.maxTokens, temperature: c.temperature ?? 0.4,
      messages: [{ role: "system", content: c.system }, { role: "user", content: c.prompt }],
      ...(c.json ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`OpenAI ${res.status}`);
  const j: any = await res.json();
  return { text: String(j?.choices?.[0]?.message?.content ?? "").trim(), provider: "openai", model: m, tokens: Number(j?.usage?.total_tokens ?? 0) };
}

async function callGemini(c: AiCall, http: Http): Promise<AiResult> {
  const m = model("gemini");
  const res = await http(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
    method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "x-goog-api-key": keyOf("gemini")!, "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: c.system }] },
      contents: [{ role: "user", parts: [{ text: c.prompt }] }],
      generationConfig: { maxOutputTokens: c.maxTokens, temperature: c.temperature ?? 0.4, ...(c.json ? { responseMimeType: "application/json" } : {}) },
    }),
  });
  if (!res.ok) throw new Error(`Gemini ${res.status}`);
  const j: any = await res.json();
  const text = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("").trim();
  return { text, provider: "gemini", model: m, tokens: Number(j?.usageMetadata?.totalTokenCount ?? 0) };
}

const CALL: Record<AiProviderCode, (c: AiCall, http: Http) => Promise<AiResult>> = { openai: callOpenAi, gemini: callGemini };

/** Is AI usable for this workspace right now? (setting on, and at least one provider key on the server) */
export async function aiStatus(sq: Sequelize, tenantId: string) {
  const enabled = await getSetting<boolean>(sq, tenantId, "ai.enabled");
  const providers = configuredAiProviders();
  return { enabled, providers, available: enabled && providers.length > 0 };
}

/**
 * Run one completion through the gateway. Throws AiUnavailableError when AI is off or nothing answered; callers show that message instead of a result.
 */
export async function aiComplete(sq: Sequelize, ctx: RequestContext, c: AiCall, http: Http = (...a) => fetch(...a)): Promise<AiResult> {
  const out = await runAi(sq, ctx.tenantId, c, http);
  if ("failures" in out) {
    await withUow(sq, ctx, (u) => u.audit({ action: "ai.failed", entityType: "ai", entityId: c.task, after: { failures: out.failures } }));
    throw new AiUnavailableError("The AI service did not answer. Try again in a minute.");
  }
  await withUow(sq, ctx, (u) => u.audit({ action: "ai.completion", entityType: "ai", entityId: c.task, after: { provider: out.provider, model: out.model, tokens: out.tokens, masked: out.masked, fallback: out.fallback } }));
  return { text: out.text, provider: out.provider, model: out.model, tokens: out.tokens };
}

/**
 * Provider selection, masking and fallback, without auditing (for callers that are already inside a unit of work and record usage themselves,
 * like the chatbot). Throws AiUnavailableError when AI is off or unconfigured; returns the failures when every provider failed.
 */
export async function runAi(sq: Sequelize, tenantId: string, c: AiCall, http: Http = (...a) => fetch(...a)):
  Promise<(AiResult & { masked: boolean; fallback: boolean }) | { failures: string[] }> {
  const st = await aiStatus(sq, tenantId);
  if (!st.enabled) throw new AiUnavailableError("AI assistance is switched off for this workspace (Settings > AI).");
  if (!st.providers.length) throw new AiUnavailableError("No AI provider is configured on the server (OPENAI_API_KEY or GEMINI_API_KEY).");
  const allowPersonal = await getSetting<boolean>(sq, tenantId, "ai.allow_personal_data");
  const first = await getSetting<AiProviderCode>(sq, tenantId, "ai.provider");
  const order = [first, ...st.providers.filter((p) => p !== first)].filter((p) => st.providers.includes(p));
  const call: AiCall = { ...c, prompt: allowPersonal ? c.prompt : maskPersonalData(c.prompt), maxTokens: Math.min(c.maxTokens, 2000) };
  const failures: string[] = [];
  for (const p of order) {
    try {
      const r = await CALL[p](call, http);
      if (!r.text) throw new Error(`${p} returned no text`);
      return { ...r, masked: !allowPersonal, fallback: p !== order[0] };
    } catch (e) {
      failures.push(`${p}: ${(e as Error).message}`.slice(0, 120));
    }
  }
  return { failures };
}

/** Parse a JSON object from a model reply (tolerates a ```json fence). */
export function parseAiJson<T>(text: string): T {
  const body = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  return JSON.parse(body) as T;
}
