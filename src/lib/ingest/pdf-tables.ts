/**
 * Tables from a PDF that holds real text, such as a Search Console export
 * opened in Google Sheets and printed or downloaded as PDF. Each table starts
 * with a header row ("Top queries | Clicks | Impressions | CTR | Position");
 * pages after it continue the same columns without repeating the header.
 *
 * Text is grouped into lines by height on the page, and each piece is put in
 * the column whose header starts at or left of it (numbers are right-aligned
 * under their headings). A long cell that wraps puts its first lines above
 * the row's numbers, so lines with text only are joined onto the next row.
 *
 * Scanned PDFs and pictures have no text and give no tables; those are read
 * on the Screenshots & PDFs tab instead.
 */
import type { Sheet } from "./types";

interface Piece {
  x: number;
  y: number;
  text: string;
}

const HEADER_WORDS = new Set(["clicks", "impressions", "ctr", "position", "value", "sessions", "orders", "total sales"]);

/** Lines of text on one page, top to bottom, each sorted left to right. */
function lines(pieces: Piece[]): Piece[][] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);
  const out: Piece[][] = [];
  for (const p of sorted) {
    const line = out.at(-1);
    if (line && Math.abs(line[0].y - p.y) <= 2) line.push(p);
    else out.push([p]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

const isHeader = (line: Piece[]) => {
  const words = line.map((p) => p.text.trim().toLowerCase());
  return line.length >= 2 && words.slice(1).filter((w) => HEADER_WORDS.has(w)).length >= 1 && words.slice(1).every((w) => !/^[\d.,%$-]+$/.test(w));
};

export function tablesFromPages(pages: Piece[][]): Sheet[] {
  const sheets: Sheet[] = [];
  let columns: number[] | null = null;
  let sheet: Sheet | null = null;
  let pending: string[] = [];

  for (const page of pages) {
    for (const line of lines(page)) {
      if (isHeader(line)) {
        columns = line.map((p) => p.x);
        sheet = { name: line[0].text.trim(), rows: [line.map((p) => p.text.trim())] };
        sheets.push(sheet);
        pending = [];
        continue;
      }
      if (!sheet || !columns) continue;
      const cells: string[] = columns.map(() => "");
      for (const p of line) {
        // The last column whose heading starts at or left of this text.
        let col = 0;
        for (let i = 0; i < columns.length; i++) if (columns[i] <= p.x + 1) col = i;
        cells[col] = cells[col] ? `${cells[col]} ${p.text.trim()}` : p.text.trim();
      }
      if (cells.slice(1).every((c) => !c)) {
        // Text only: the start of a wrapped cell, finished on the next line.
        if (cells[0]) pending.push(cells[0]);
        continue;
      }
      // Some PDFs store a short number in the same piece of text as the long
      // label before it ("https://site.com/careers 1"). When the first number
      // columns are empty and the label ends in numbers, those are the values.
      let empty = 0;
      while (empty + 1 < cells.length && !cells[empty + 1]) empty++;
      if (empty > 0 && empty + 1 < cells.length) {
        const tokens = cells[0].split(/\s+/);
        const tail = tokens.slice(-empty);
        const glued = /^(.*\D)(\d[\d.,%]*)$/.exec(cells[0]);
        if (tokens.length > empty && tail.every((t) => /^[\d.,%$-]+$/.test(t))) {
          cells[0] = tokens.slice(0, -empty).join(" ");
          tail.forEach((t, i) => (cells[i + 1] = t));
        } else if (empty === 1 && glued) {
          // Or with no space at all ("fabric license0"); only ever when that column is empty.
          cells[0] = glued[1].trimEnd();
          cells[1] = glued[2];
        }
      }
      if (pending.length) cells[0] = [...pending, cells[0]].filter(Boolean).join(" ");
      pending = [];
      sheet.rows.push(cells);
    }
  }
  return sheets;
}

/** Positioned text from every page of a PDF. Empty for scanned PDFs. */
export async function pdfTables(data: Uint8Array): Promise<Sheet[]> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const pages: Piece[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(
      content.items
        .filter((it): it is typeof it & { str: string; transform: number[] } => "str" in it && typeof it.str === "string" && it.str.trim() !== "")
        .map((it) => ({ x: it.transform[4], y: it.transform[5], text: it.str })),
    );
  }
  return tablesFromPages(pages);
}
