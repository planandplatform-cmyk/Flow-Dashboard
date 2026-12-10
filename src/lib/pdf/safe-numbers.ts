import "server-only";
// pdfkit ships without types; only the prototype is touched here.
// @ts-expect-error no type declarations for pdfkit
import PDFDocument from "pdfkit";

/**
 * pdfkit stops the whole PDF ("unsupported number") when the layout hands it
 * a position or size that is not a normal number. That has happened on real
 * reports, from a layout quirk rather than bad data. Keep those numbers in
 * range instead: the shape lands off the page and the rest of the PDF is
 * fine. Each fix is logged once per PDF so the cause can still be traced.
 */
const LIMIT = 1e7;
const METHODS = ["transform", "moveTo", "lineTo", "bezierCurveTo", "quadraticCurveTo", "rect", "lineWidth", "miterLimit"] as const;

let installed = false;
let fixes: string[] = [];

function safe(n: unknown, method: string): unknown {
  if (typeof n !== "number") return n;
  if (Number.isFinite(n) && Math.abs(n) < LIMIT) return n;
  if (fixes.length < 5) fixes.push(`${method}(${n})`);
  return Number.isNaN(n) ? 0 : Math.sign(n) * LIMIT;
}

export function installPdfNumberGuard(): void {
  if (installed) return;
  installed = true;
  const proto = (PDFDocument as { prototype: Record<string, unknown> }).prototype;
  for (const name of METHODS) {
    const original = proto[name];
    if (typeof original !== "function") continue;
    proto[name] = function (this: unknown, ...args: unknown[]) {
      return original.apply(this, args.map((a) => safe(a, name)));
    };
  }
}

/** Numbers fixed since the last call, then cleared. */
export function takePdfNumberFixes(): string[] {
  const out = fixes;
  fixes = [];
  return out;
}
