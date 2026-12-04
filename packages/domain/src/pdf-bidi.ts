/**
 * Arabic in PDFs. pdfkit has no bidirectional-text support; its shaping engine (fontkit) joins Arabic letters correctly and, when the FIRST strong
 * character of a string is Arabic, reverses the whole glyph run. So a line is turned into a string that comes out in the right visual order after
 * that reversal: runs are put in reverse visual order, Arabic runs stay in logical order (so they are shaped correctly), Latin runs and numbers are
 * reversed character by character, and an Arabic Letter Mark (U+061C, zero width) in front makes sure fontkit treats the string as right-to-left.
 * This is a simplified Unicode bidi algorithm (one embedding level each way, no explicit embeddings); enough for names, addresses, titles and
 * descriptions with Arabic, Latin and numbers mixed.
 */

const ARABIC_LETTER = /[\u0600-\u065F\u066A-\u06EF\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LTR_STRONG = /[A-Za-z0-9\u00C0-\u024F\u0660-\u0669\u06F0-\u06F9]/; // Latin letters and all digits keep left-to-right order
const ALM = "\u061C";
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<" };

/** Pass as pdfkit `features` for shaped lines: no font-level bracket mirroring (shapeLine does it). */
export const SHAPE_FEATURES = { rtlm: false } as const;

export const hasArabic = (s: string) => ARABIC_LETTER.test(s);

type Dir = "L" | "R";
export interface BidiRun { dir: Dir; text: string }

/** Logical runs of one line with neutrals (spaces, punctuation) resolved, and the paragraph direction (from the first strong character). */
export function bidiRuns(s: string): { rtl: boolean; runs: BidiRun[] } {
  const chars = [...s];
  const type = chars.map((c): Dir | "N" => (ARABIC_LETTER.test(c) ? "R" : LTR_STRONG.test(c) ? "L" : "N"));
  const first = type.find((t) => t !== "N");
  const para: Dir = first === "R" ? "R" : "L";
  // A neutral between two runs of the same direction takes it; otherwise it takes the paragraph direction.
  for (let i = 0; i < type.length; i++) {
    if (type[i] !== "N") continue;
    let j = i;
    while (j < type.length && type[j] === "N") j++;
    const before = i > 0 ? (type[i - 1] as Dir) : para, after = j < type.length ? (type[j] as Dir) : para;
    const d: Dir = before === after ? before : para;
    for (let k = i; k < j; k++) type[k] = d;
    i = j - 1;
  }
  const runs: BidiRun[] = [];
  chars.forEach((c, i) => {
    const d = type[i] as Dir, last = runs[runs.length - 1];
    if (last && last.dir === d) last.text += c; else runs.push({ dir: d, text: c });
  });
  return { rtl: para === "R", runs };
}

/** The string to hand to pdfkit for a line that contains Arabic (see the module comment). Lines without Arabic are returned unchanged. */
export function shapeLine(s: string): string {
  if (!hasArabic(s)) return s;
  const { rtl, runs } = bidiRuns(s);
  const visual = rtl ? [...runs].reverse() : runs; // left-to-right order of the runs on the page
  // Brackets in a right-to-left run are mirrored (Unicode bidi rule L4); the font's own rtlm feature is switched off (SHAPE_FEATURES) so this
  // does not depend on the font. Latin runs are reversed here and reversed back by fontkit, so they need no mirroring.
  const rtl_ = (t: string) => [...t].map((c) => MIRROR[c] ?? c).join("");
  const ltrReversed = (t: string) => [...t].reverse().join("");
  return ALM + [...visual].reverse().map((r) => (r.dir === "R" ? rtl_(r.text) : ltrReversed(r.text))).join("");
}

/** Break a paragraph into lines that fit `width` (measured on the shaped text), breaking on spaces in logical order, as bidi requires. */
export function wrapLogical(s: string, width: number, measure: (shaped: string) => number): string[] {
  const out: string[] = [];
  for (const para of s.split(/\r?\n/)) {
    const words = para.split(/(\s+)/).filter((w) => w.length);
    let line = "";
    for (const w of words) {
      const next = line + w;
      if (line.trim() && measure(shapeLine(next.trimEnd())) > width) { out.push(line.trimEnd()); line = w.trimStart(); } else line = next;
    }
    out.push(line.trimEnd());
  }
  return out;
}
