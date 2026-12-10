/**
 * Weekly (or any date range) ecom ads sheets that put ad spend next to store
 * sales, like Minimo's "Ads Report - Weekly Trend": one row per week with
 * Start and End dates, Meta spend, Meta-reported purchases, Shopify orders,
 * new customers and sales. Rate columns (Blended ROAS, NCAC, cost per
 * purchase, AOV) are worked out again from the stored numbers, so they are
 * read for nothing. Summary rows ("Since launch", "Total") are skipped since
 * they repeat the weeks; empty weeks still in progress are skipped too. A
 * "NCAC target" row sets the target for every week in the file.
 *
 * Dates without a year ("Nov 24") take it from the sheet's "Pulled Dec 9,
 * 2026" note when there is one, otherwise from today.
 */
import { addDays, norm, num, parseDate } from "../cells";
import type { Parser } from "../types";
import { cell, mapHeaders } from "./common";

const ROLES = {
  week: ["Week", "Period", "Label"],
  start: ["Start", "Start date", "Week start", "From"],
  end: ["End", "End date", "Week end", "To"],
  metaSpend: ["Meta spend", "Meta ad spend", "Meta ads spend", "Facebook spend", "FB spend"],
  googleSpend: ["Google spend", "Google Ads spend", "Google ad spend"],
  purchases: ["Meta-reported purchases", "Meta reported purchases", "Meta purchases", "Ad purchases"],
  orders: ["Shopify orders", "Orders", "Store orders"],
  newCustomers: ["New customers", "First-time customers"],
  grossSales: ["Gross sales"],
  discounts: ["Discounts"],
  netSales: ["Net sales"],
  shipping: ["Shipping charged", "Shipping charges", "Shipping"],
  totalSales: ["Total sales", "Revenue", "Shopify sales"],
};
const IGNORE = ["Blended ROAS", "ROAS", "MER", "NCAC", "nCAC", "Meta cost per purchase", "Cost per purchase", "CPA", "AOV", "Average order value", "Taxes"];

const VALUES: [keyof typeof ROLES, "meta_ads" | "google_ads" | "shopify", string][] = [
  ["metaSpend", "meta_ads", "ads_spend"],
  ["googleSpend", "google_ads", "gads_spend"],
  ["purchases", "meta_ads", "ads_purchases"],
  ["orders", "shopify", "shop_orders"],
  ["newCustomers", "shopify", "shop_new_customers"],
  ["grossSales", "shopify", "shop_gross_sales"],
  ["discounts", "shopify", "shop_discounts"],
  ["netSales", "shopify", "shop_net_sales"],
  ["shipping", "shopify", "shop_shipping"],
  ["totalSales", "shopify", "shop_total_sales"],
];

const SPEND = ["meta spend", "meta ad spend", "meta ads spend", "facebook spend", "fb spend", "google spend", "google ads spend", "google ad spend"];
const SALES = ["shopify orders", "total sales", "net sales", "new customers", "blended roas", "ncac", "revenue", "shopify sales"];

function headerRow(rows: string[][]): number {
  return rows.slice(0, 15).findIndex((r) => {
    const h = new Set(r.map(norm));
    return SPEND.some((x) => h.has(x)) && SALES.some((x) => h.has(x)) && (h.has("start") || h.has("start date") || h.has("week start") || h.has("week"));
  });
}

export const ecomWeeklyParser: Parser = {
  id: "ecom_ads_weekly",
  label: "Ecom ads report (ad spend and store sales by week)",
  sources: ["meta_ads", "shopify", "google_ads"],

  detect(sheets) {
    return sheets.some((s) => headerRow(s.rows) >= 0) ? 0.95 : 0;
  },

  parse(sheets, ctx, out) {
    for (const sheet of sheets) {
      const h = headerRow(sheet.rows);
      if (h < 0) continue;
      const { idx, mapped, unmapped } = mapHeaders(sheet.rows[h], ROLES, IGNORE);
      out.columns(mapped, unmapped);

      // "Pulled Dec 9, 2026" in the notes above the table gives the year.
      const notes = sheet.rows.slice(0, h).flat().join(" ");
      const pulled = /pulled\s+([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})/i.exec(notes);
      const hint = (pulled && parseDate(pulled[1].replace(",", ""))) || ctx.period?.end || ctx.today;

      const weeks: { start: string; end: string }[] = [];
      let target: number | null = null;

      for (const row of sheet.rows.slice(h + 1)) {
        const label = (row[0] ?? "").trim();
        if (!row.some((c) => String(c ?? "").trim())) continue;
        if (/target/i.test(label)) {
          // The target sits in the first column that has a number.
          const v = row.slice(1).map((c) => num(c)).find((x) => x !== null);
          if (/ncac|acquisition/i.test(label) && v !== undefined && v !== null) target = v;
          continue;
        }
        if (/^(since|total|all time|overall|launch to date|summary)/i.test(label)) continue;

        const start = parseDate(cell(row, idx.start), hint);
        const end = idx.end >= 0 ? parseDate(cell(row, idx.end), hint) : start ? addDays(start, 6) : null;
        if (!start || !end) {
          if (label) out.warn(`Skipped "${label}": its dates could not be read.`);
          continue;
        }
        // A December start with a January end crosses the new year.
        const fixedEnd = end < start ? `${Number(end.slice(0, 4)) + 1}${end.slice(4)}` : end;
        const values = VALUES.map(([role, source, key]) => {
          let v = num(cell(row, idx[role]));
          if (v !== null && role === "discounts") v = Math.abs(v);
          return { source, key, v };
        });
        if (values.every((x) => x.v === null)) {
          out.warn(`Skipped "${label || start}": no numbers yet (week still in progress?).`);
          continue;
        }
        out.rowsRead++;
        weeks.push({ start, end: fixedEnd });
        for (const { source, key, v } of values) out.value(source, key, { start, end: fixedEnd }, v);
      }

      if (target !== null) for (const w of weeks) out.value("meta_ads", "ads_ncac_target", w, target);
      if (weeks.length) out.warn("Weekly totals are kept as entered. Daily numbers uploaded from Ads Manager or Shopify take priority for the same dates.");
    }
  },
};
