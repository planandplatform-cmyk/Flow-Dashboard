import { describe, expect, it } from "vitest";
import { parseUploadFile } from "./index";
import { tablesFromPages } from "./pdf-tables";

// Text pieces as a PDF printed from Google Sheets places them: labels at the
// left, numbers right-aligned under their headings.
const row = (y: number, label: string, ...values: [number, string][]) => [{ x: 209, y, text: label }, ...values.map(([x, text]) => ({ x, y, text }))];
const header = (y: number, first: string) => row(y, first, [285, "Clicks"], [361, "Impressions"], [436, "CTR"], [512, "Position"]);
const nums = (c: string, i: string, ctr: string, p: string): [number, string][] => [[350, c], [415, i], [490, ctr], [560, p]];

describe("PDF tables", () => {
  it("rebuilds tables across pages, joining wrapped cells and split numbers", () => {
    const sheets = tablesFromPages([
      [
        ...header(546, "Top queries"),
        ...row(530, "firstlight ai", ...nums("7", "50", "14%", "1.7")),
        { x: 209, y: 515, text: "what are typical pricing steps for replacing legacy" },
        ...row(504, "reports?", ...nums("0", "129", "0%", "6.35")),
        ...row(490, "what is a fabric license0", ...nums("", "9", "0%", "21.44").filter(([, t]) => t)),
      ],
      [...row(546, "power bi f64", ...nums("0", "1", "0%", "10"))],
      [...header(546, "Top pages"), ...row(530, "https://site.com/careers 1", ...nums("", "77", "1.30%", "5.53").filter(([, t]) => t))],
    ]);
    expect(sheets.map((s) => s.name)).toEqual(["Top queries", "Top pages"]);
    expect(sheets[0].rows).toEqual([
      ["Top queries", "Clicks", "Impressions", "CTR", "Position"],
      ["firstlight ai", "7", "50", "14%", "1.7"],
      ["what are typical pricing steps for replacing legacy reports?", "0", "129", "0%", "6.35"],
      ["what is a fabric license", "0", "9", "0%", "21.44"],
      ["power bi f64", "0", "1", "0%", "10"],
    ]);
    expect(sheets[1].rows[1]).toEqual(["https://site.com/careers", "1", "77", "1.30%", "5.53"]);
  });

  it("sends PDFs without text tables to the Screenshots & PDFs tab", async () => {
    const r = await parseUploadFile(new TextEncoder().encode("%PDF-1.4 not really"), { fileName: "scan.pdf", today: "2026-12-10" });
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(/PDF/);
  });
});
