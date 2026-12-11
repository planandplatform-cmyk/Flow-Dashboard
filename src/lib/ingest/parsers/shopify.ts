/**
 * Shopify Analytics report exports (Analytics > Reports > any report >
 * Export). Handles both the current report headers ("Total sales", "Orders",
 * "Sessions") and older snake_case ones ("total_sales", "orders").
 *
 * Time column: Day/Date gives daily rows; Month or Week gives period totals.
 * With no time column the dates come from the file name Shopify gives the
 * export ("... - 2026-11-01 - 2026-11-30.csv") or from the period entered.
 *
 * Breakdowns: product, sales channel, landing page, device, location (city
 * and country), and in-store (POS) sales by location and staff member.
 *
 * Inventory reports (Products by sell-through rate) give starting and ending
 * stock and units sold per product variant; the sell-through rate is worked
 * out again from those.
 */
import { addDays, norm, num, parseDate, parseMonth } from "../cells";
import type { Parser, Period } from "../types";
import { cell, fileNamePeriod, headerSet, hasAny, mapHeaders, missingPeriodMessage } from "./common";

const ROLES = {
  day: ["Day", "Date"],
  month: ["Month"],
  week: ["Week"],
  product: ["Product title", "Product", "Product name"],
  variant: ["Product variant title", "Variant title"],
  sku: ["Product variant SKU", "Variant SKU"],
  invStart: ["Starting inventory units"],
  invEnd: ["Ending inventory units"],
  unitsSold: ["Inventory units sold"],
  channel: ["Sales channel", "Channel", "Order sales channel", "Sales channel name"],
  landingPage: ["Landing page path", "Landing page"],
  device: ["Session device type", "Device type"],
  country: ["Session country", "Country"],
  region: ["Session region", "Region"],
  city: ["Session city", "City"],
  staff: ["Staff member name", "Staff member", "Staff"],
  posLocation: ["POS location name", "POS location", "Location name"],
  totalSales: ["Total sales"],
  grossSales: ["Gross sales"],
  discounts: ["Discounts"],
  netSales: ["Net sales"],
  taxes: ["Taxes"],
  shipping: ["Shipping charges", "Shipping"],
  orders: ["Orders", "Total orders"],
  sessions: ["Sessions", "Online store sessions"],
  visitors: ["Online store visitors", "Visitors"],
  cart: ["Sessions with cart additions"],
  checkout: ["Sessions that reached checkout"],
  completed: ["Sessions that completed checkout"],
  customers: ["Customers", "Total customers"],
  firstTime: ["First-time customers", "First time customers", "New customers"],
  returning: ["Returning customers"],
};
const IGNORE = [
  "Returns", "Sales reversals", "Duties", "Additional fees", "Average order value",
  "Returning customer rate", "Conversion rate", "Online store conversion rate", "Net items sold", "Gross items sold*",
  "Product vendor", "Product type", "Variant title", "Variant SKU", "Product variant*", "Added to cart*", "Reached checkout*",
  "Completed checkout*", "Orders fulfilled", "Ordered item quantity", "Cost of goods sold", "Gross profit", "Gross margin",
  "Sell-through rate", "Sell through rate", "Hour", "Year", "Quarter", "Landing page type", "Rate of staff-assisted sales", "Quantity ordered per order",
];

/** Metric written for each value column. */
const VALUES = [
  ["totalSales", "shop_total_sales"],
  ["grossSales", "shop_gross_sales"],
  ["discounts", "shop_discounts"],
  ["netSales", "shop_net_sales"],
  ["taxes", "shop_taxes"],
  ["shipping", "shop_shipping"],
  ["orders", "shop_orders"],
  ["sessions", "shop_sessions"],
  ["visitors", "shop_visitors"],
  ["cart", "shop_cart_sessions"],
  ["checkout", "shop_checkout_sessions"],
  ["completed", "shop_completed_checkouts"],
] as const;

const DEVICE_NAMES: Record<string, string> = { mobile: "Mobile", desktop: "Desktop", tablet: "Tablet", other: "Other" };

const round = (v: number) => Math.round(v * 100) / 100;

export const shopifyParser: Parser = {
  id: "shopify_report",
  label: "Shopify Analytics report export",
  sources: ["shopify"],

  detect(sheets) {
    for (const s of sheets) {
      const h = headerSet(s.rows, 3);
      const shopifyish = hasAny(
        h,
        "Net sales", "Gross sales", "Online store sessions", "Online store visitors", "Sessions that completed checkout",
        "Sessions with cart additions", "Session device type", "Landing page path", "Session country", "POS location name",
        "Product title", "Returning customer rate", "First-time customers",
      );
      if (hasAny(h, "Total sales", "Orders", "Sessions", "Returning customers") && shopifyish) return 0.9;
      if (hasAny(h, "Inventory units sold", "Starting inventory units", "Ending inventory units")) return 0.9;
    }
    return 0;
  },

  parse(sheets, ctx, out) {
    for (const sheet of sheets) {
      const h = sheet.rows.findIndex((r) =>
        r.some((c) => ["total sales", "orders", "sessions", "online store sessions", "returning customers", "customers", "inventory units sold", "ending inventory units"].includes(norm(c))),
      );
      if (h < 0) continue;
      const headers = sheet.rows[h];
      const { idx, mapped, unmapped } = mapHeaders(headers, ROLES, IGNORE);
      out.columns(mapped, unmapped);
      const hasTime = idx.day >= 0 || idx.month >= 0 || idx.week >= 0;
      // Shopify names exports after their dates; an entered period wins.
      const fixedPeriod = ctx.period ?? fileNamePeriod(ctx.fileName);
      if (!hasTime && !fixedPeriod) {
        out.error(missingPeriodMessage("Shopify"));
        return;
      }

      const location = idx.city >= 0 || idx.country >= 0;
      const pos = idx.posLocation >= 0 || idx.staff >= 0;
      // Breakdown rows are added up per bucket: one country spans many cities,
      // one store location many staff members.
      const sums = new Map<string, { when: { date: string } | Period; key: string; dim: string; bucket: string; value: number }>();
      const add = (when: { date: string } | Period, key: string, dim: string, bucket: string, value: number | null) => {
        if (value === null) return;
        const w = "date" in when ? when.date : `${when.start}|${when.end}`;
        const k = `${w}|${key}|${dim}|${bucket}`;
        const prev = sums.get(k);
        if (prev) prev.value += value;
        else sums.set(k, { when, key, dim, bucket, value });
      };

      for (const row of sheet.rows.slice(h + 1)) {
        const first = norm(row[0] ?? "");
        const blank = row.every((c) => !String(c ?? "").trim());
        if (blank || first === "total" || first === "totals" || first === "summary") continue;

        let when: { date: string } | Period | null = null;
        if (idx.day >= 0) {
          const d = parseDate(cell(row, idx.day));
          when = d ? { date: d } : null;
        } else if (idx.month >= 0) {
          when =
            parseMonth(cell(row, idx.month)) ??
            (() => {
              const d = parseDate(cell(row, idx.month));
              return d ? parseMonth(d.slice(0, 7)) : null;
            })();
        } else if (idx.week >= 0) {
          const d = parseDate(cell(row, idx.week));
          when = d ? { start: d, end: addDays(d, 6) } : null;
        } else when = fixedPeriod!;
        if (!when) {
          out.warn(`Skipped a row with an unreadable date ("${row[0]}").`);
          continue;
        }
        const inventory = (["invStart", "invEnd", "unitsSold"] as const).map((r) => num(cell(row, idx[r])));
        const hasInventory = inventory.some((v) => v !== null);
        // Variants never stocked or sold in the period say nothing.
        if (hasInventory && inventory.every((v) => !v) && !VALUES.some(([r]) => num(cell(row, idx[r])))) continue;
        out.rowsRead++;

        // Which breakdowns this row belongs to; an empty list means store totals.
        const dims: [string, string][] = [];
        if (idx.product >= 0) {
          const product = cell(row, idx.product) || "(none)";
          dims.push(["product", product]);
          const variant = (cell(row, idx.variant) ?? "").trim();
          const sku = (cell(row, idx.sku) ?? "").trim();
          // Colors often share a size name, so the SKU tells variants apart.
          if (hasInventory && (variant || sku)) dims.push(["variant", `${product} / ${variant || "Default"}${sku ? ` (${sku})` : ""}`]);
        }
        else if (idx.channel >= 0) dims.push(["channel", cell(row, idx.channel) || "(none)"]);
        else if (idx.landingPage >= 0) dims.push(["landing_page", cell(row, idx.landingPage) || "(none)"]);
        else if (idx.device >= 0) {
          const d = (cell(row, idx.device) ?? "").trim();
          dims.push(["device", DEVICE_NAMES[d.toLowerCase()] ?? (d || "Other")]);
        } else if (location) {
          const country = (cell(row, idx.country) ?? "").trim();
          const region = (cell(row, idx.region) ?? "").trim();
          const city = (cell(row, idx.city) ?? "").trim();
          if (country) dims.push(["country", country]);
          // "Dallas, Texas" at home; "Bogotá, Colombia" abroad.
          if (city) dims.push(["city", `${city}, ${country === "United States" || !country ? region || country : country}`.replace(/, $/, "")]);
        } else if (pos) {
          if (idx.posLocation >= 0) dims.push(["pos_location", cell(row, idx.posLocation) || "(none)"]);
          if (idx.staff >= 0) dims.push(["staff", cell(row, idx.staff) || "(none)"]);
        }

        for (const [role, key] of VALUES) {
          let v = num(cell(row, idx[role]));
          // Discounts are exported as negative amounts; they are kept as positive.
          if (v !== null && role === "discounts") v = Math.abs(v);
          if (dims.length) for (const [dim, bucket] of dims) add(when, key, dim, bucket, v);
          else add(when, key, "", "", v);
        }
        if (hasInventory) {
          const keys = ["shop_inventory_start", "shop_inventory_end", "shop_units_sold"];
          inventory.forEach((v, i) => {
            for (const [dim, bucket] of dims) add(when, keys[i], dim, bucket, v);
            add(when, keys[i], "", "", v);
          });
        }
        if (!dims.length) {
          const firstTime = num(cell(row, idx.firstTime));
          const returning = num(cell(row, idx.returning));
          const customers = num(cell(row, idx.customers)) ?? (firstTime !== null && returning !== null ? firstTime + returning : null);
          // Customer counts are unique, so only whole-period values are exact.
          if (customers !== null) out.value("shopify", "shop_customers", when, customers);
          if (returning !== null) out.value("shopify", "shop_returning_customers", when, returning);
        }
      }

      for (const s of sums.values()) out.value("shopify", s.key, s.when, round(s.value), s.dim, s.bucket);

      // Breakdowns that cover every sale or visit also give the store totals.
      // Sales by product do not (one order can contain several products), and
      // in-store sales leave out online sales.
      const whole = idx.channel >= 0 ? "channel" : idx.device >= 0 ? "device" : "";
      if (whole) {
        const totals = new Map<string, { when: { date: string } | Period; key: string; value: number }>();
        for (const s of sums.values()) {
          if (s.dim !== whole || s.key === "shop_visitors") continue;
          const k = `${"date" in s.when ? s.when.date : `${s.when.start}|${s.when.end}`}|${s.key}`;
          const prev = totals.get(k);
          if (prev) prev.value += s.value;
          else totals.set(k, { when: s.when, key: s.key, value: s.value });
        }
        for (const t of totals.values()) out.value("shopify", t.key, t.when, round(t.value));
        out.warn(whole === "channel" ? "Store totals were calculated by adding up all sales channels." : "Store sessions were calculated by adding up all devices.");
      }
      if (pos) out.warn("In-store (POS) sales are kept separate from online store totals.");
    }
  },
};
