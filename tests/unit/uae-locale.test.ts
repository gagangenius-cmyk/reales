import { describe, expect, it } from "vitest";
import { normalizePhone } from "../../packages/domain/src/normalize";
import { dubaiDay } from "../../packages/domain/src/time";

describe("UAE phone numbers", () => {
  it.each([
    ["050 123 4567", "+971501234567"],
    ["+971 50 123 4567", "+971501234567"],
    ["00971501234567", "+971501234567"],
    ["971501234567", "+971501234567"],
    ["+971 050 123 4567", "+971501234567"], // trunk 0 kept after the country code
    ["50 123 4567", "+971501234567"], // mobile without trunk 0
    ["04 123 4567", "+97141234567"], // Dubai landline
    ["+44 20 7946 0958", "+442079460958"],
  ])("%s -> %s", (raw, e164) => expect(normalizePhone(raw)).toBe(e164));

  it("rejects what it cannot interpret", () => {
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone("not a number")).toBeNull();
  });
});

describe("Dubai calendar date", () => {
  it("is already the next day between 00:00 and 04:00 Gulf time", () => {
    expect(dubaiDay(new Date("2026-03-09T21:30:00Z"))).toBe("2026-03-10"); // 01:30 in Dubai
    expect(dubaiDay(new Date("2026-03-09T19:59:59Z"))).toBe("2026-03-09"); // 23:59 in Dubai
  });
  it("accepts epoch milliseconds", () => expect(dubaiDay(Date.parse("2026-12-31T20:00:00Z"))).toBe("2027-01-01"));
});

describe("Arabic in PDFs (bidi for pdfkit)", async () => {
  const { bidiRuns, shapeLine, wrapLogical } = await import("../../packages/domain/src/pdf-bidi");
  const ALM = String.fromCharCode(0x061c);

  it("leaves text without Arabic untouched", () => expect(shapeLine("Tax Invoice (AED)")).toBe("Tax Invoice (AED)"));
  it("keeps a pure Arabic line in logical order for shaping, marked right-to-left", () => expect(shapeLine("محمد أحمد")).toBe(ALM + "محمد أحمد"));
  it("puts numbers inside an Arabic line left-to-right", () => {
    expect(bidiRuns("شقة 12")).toEqual({ rtl: true, runs: [{ dir: "R", text: "شقة " }, { dir: "L", text: "12" }] });
    expect(shapeLine("شقة 12")).toBe(ALM + "شقة " + "21"); // fontkit reverses the whole run: "12" then reads left-to-right
  });
  it("keeps a Latin-first line left-to-right with the Arabic word reversed in place", () => expect(shapeLine("Villa فيلا")).toBe(ALM + "فيلا" + " alliV"));
  it("mirrors brackets inside right-to-left text", () => expect(shapeLine("(قابل)")).toBe(ALM + ")قابل("));
  it("wraps on logical word order", () => expect(wrapLogical("aaa bbb ccc", 8, (s) => s.replace(ALM, "").length)).toEqual(["aaa bbb", "ccc"]));
});
