import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..", "apps", "web");
function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (n === "node_modules" || n === ".next") return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? tsxFiles(p) : p.endsWith(".tsx") ? [p] : [];
  });
}

describe("React components", () => {
  // A component declared inside another one is a new component type on every render: React unmounts and remounts it, so an input inside it
  // loses its value and focus after each keystroke (this broke typing in the contact, lead, lease and campaign forms).
  it("are never declared inside another component", () => {
    const offenders = tsxFiles(root).flatMap((f) =>
      readFileSync(f, "utf8").split(/\r?\n/).flatMap((line, i) => (/^\s+const [A-Z][A-Za-z0-9]* = \(\{/.test(line) ? [`${relative(root, f)}:${i + 1}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
