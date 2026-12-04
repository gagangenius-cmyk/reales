import { afterAll, afterEach, describe, expect, it } from "vitest";
import { aiStatus, createListingFromProperty, draftListingCopy, setSettings, translateText } from "@reales/domain";
import { closeTestDb, makeTenant, testDb } from "./helpers";

const sq = () => testDb();
afterAll(closeTestDb);
const saved = { o: process.env.OPENAI_API_KEY, g: process.env.GEMINI_API_KEY };
afterEach(() => { process.env.OPENAI_API_KEY = saved.o; process.env.GEMINI_API_KEY = saved.g; if (saved.o === undefined) delete process.env.OPENAI_API_KEY; if (saved.g === undefined) delete process.env.GEMINI_API_KEY; });

type Call = { url: string; body: any; headers: Record<string, string> };
/** A fake fetch: OpenAI answers with `openai` (or fails with a status), Gemini with `gemini`. */
function fakeHttp(o: { openai?: string | number; gemini?: string | number }) {
  const calls: Call[] = [];
  const http = (async (url: string, init: any) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const which = url.includes("openai") ? o.openai : o.gemini;
    if (which === undefined || typeof which === "number") return new Response("{}", { status: typeof which === "number" ? which : 500 });
    const j = url.includes("openai")
      ? { choices: [{ message: { content: which } }], usage: { total_tokens: 42 } }
      : { candidates: [{ content: { parts: [{ text: which }] } }], usageMetadata: { totalTokenCount: 17 } };
    return new Response(JSON.stringify(j), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  return { http, calls };
}

describe("AI gateway (OpenAI and Gemini)", () => {
  it("is off until the workspace enables it and the server has a key", async () => {
    const t = await makeTenant();
    delete process.env.OPENAI_API_KEY; delete process.env.GEMINI_API_KEY;
    expect(await aiStatus(sq(), t.tenantId)).toMatchObject({ enabled: false, available: false });
    await expect(translateText(sq(), t.admin, "hello", "ar", fakeHttp({ openai: "x" }).http)).rejects.toThrow(/switched off/);
    await setSettings(sq(), t.admin, { "ai.enabled": true });
    await expect(translateText(sq(), t.admin, "hello", "ar", fakeHttp({ openai: "x" }).http)).rejects.toThrow(/No AI provider/);
    process.env.GEMINI_API_KEY = "test-gemini";
    expect(await aiStatus(sq(), t.tenantId)).toMatchObject({ enabled: true, providers: ["gemini"], available: true });
  });

  it("uses the chosen provider, falls back to the other, masks personal data and never sends the keys anywhere else", async () => {
    const t = await makeTenant();
    process.env.OPENAI_API_KEY = "test-openai"; process.env.GEMINI_API_KEY = "test-gemini";
    await setSettings(sq(), t.admin, { "ai.enabled": true, "ai.provider": "openai" });
    const ok = fakeHttp({ openai: "marhaba" });
    expect((await translateText(sq(), t.admin, "Hello, call me on +971 50 123 4567", "ar", ok.http)).text).toBe("marhaba");
    expect(ok.calls).toHaveLength(1);
    expect(ok.calls[0]!.headers.authorization).toBe("Bearer test-openai");
    expect(JSON.stringify(ok.calls[0]!.body)).not.toMatch(/123 4567/);
    // OpenAI down: Gemini answers
    const fb = fakeHttp({ openai: 503, gemini: "marhaba" });
    expect((await translateText(sq(), t.admin, "Hello", "ar", fb.http)).text).toBe("marhaba");
    expect(fb.calls.map((c) => (c.url.includes("openai") ? "openai" : "gemini"))).toEqual(["openai", "gemini"]);
    expect(fb.calls[1]!.headers["x-goog-api-key"]).toBe("test-gemini");
    // both down: a clear error, no answer
    await expect(translateText(sq(), t.admin, "Hello", "ar", fakeHttp({ openai: 500, gemini: 500 }).http)).rejects.toThrow(/did not answer/);
    // Gemini first when chosen
    await setSettings(sq(), t.admin, { "ai.provider": "gemini" });
    const g = fakeHttp({ openai: "o", gemini: "g" });
    expect((await translateText(sq(), t.admin, "Hello", "ar", g.http)).text).toBe("g");
    expect(g.calls).toHaveLength(1);
    // the workspace can allow personal data deliberately
    await setSettings(sq(), t.admin, { "ai.allow_personal_data": true });
    const raw = fakeHttp({ gemini: "g" });
    await translateText(sq(), t.admin, "call +971 50 123 4567", "ar", raw.http);
    expect(JSON.stringify(raw.calls[0]!.body)).toMatch(/123 4567/);
  });

  it("drafts listing copy in English and Arabic from the listing's facts and rejects invented figures", async () => {
    const t = await makeTenant();
    process.env.OPENAI_API_KEY = "test-openai";
    await setSettings(sq(), t.admin, { "ai.enabled": true });
    const l: any = await createListingFromProperty(sq(), t.admin, { emirate: "Dubai", community: "Dubai Marina", buildingName: "AI Tower", unitNumber: "1204", type: "apartment", purpose: "sale", price: 1_850_000, bedrooms: 2, builtUpAreaSqft: 1250 });
    const good = { title: "2 bed in AI Tower, Dubai Marina", description: "1,250 sqft. AED 1,850,000.", titleAr: "شقة غرفتين", descriptionAr: "1250 قدم مربع" };
    const h = fakeHttp({ openai: JSON.stringify(good) });
    const copy = await draftListingCopy(sq(), t.admin, l.id, { tone: "luxury", http: h.http });
    expect(copy).toEqual(good);
    const sent = h.calls[0]!.body;
    expect(sent.response_format).toEqual({ type: "json_object" });
    expect(sent.messages[1].content).toMatch(/Dubai Marina/);
    expect(sent.messages[0].content).toMatch(/luxury/);
    // a figure that is not in the listing is refused
    const bad = fakeHttp({ openai: JSON.stringify({ ...good, description: "Only 300 metres from the beach" }) });
    await expect(draftListingCopy(sq(), t.admin, l.id, { http: bad.http })).rejects.toThrow(/figures that are not in the listing/);
    await expect(draftListingCopy(sq(), t.admin, l.id, { http: fakeHttp({ openai: "not json" }).http })).rejects.toThrow(/could not be read/);
  });
});
