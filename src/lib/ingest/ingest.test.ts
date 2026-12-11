import { MetricResolver } from "@/lib/metrics/aggregate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { parseDate, parseTimestamp, num, rate } from "./cells";
import { parseUpload } from "./index";
import { parseCsv } from "./table";
import type { ParseContext } from "./types";

const fixture = (name: string) => readFileSync(join(__dirname, "__fixtures__", name));
const ctx = (fileName: string, extra: Partial<ParseContext> = {}): ParseContext => ({ fileName, today: "2026-10-07", ...extra });
const parse = (name: string, extra: Partial<ParseContext> = {}) => parseUpload(fixture(name), ctx(name, extra));
const total = (r: ReturnType<typeof parse>, key: string) => r.totals.find((t) => t.metric_key === key)?.value;

describe("cell helpers", () => {
  it("parses platform number formats", () => {
    expect(num("1,234")).toBe(1234);
    expect(num("$719.19")).toBe(719.19);
    expect(num("(12)")).toBe(-12);
    expect(num("--")).toBeNull();
    expect(rate("98.7%")).toBeCloseTo(0.987);
    expect(rate("0.987")).toBeCloseTo(0.987);
  });

  it("parses platform date formats", () => {
    expect(parseDate("20260701")).toBe("2026-07-01");
    expect(parseDate("2026-07-01T00:00:00")).toBe("2026-07-01");
    expect(parseDate("07/03/2026")).toBe("2026-07-03");
    expect(parseDate("Jul 14, 2026")).toBe("2026-07-14");
    expect(parseDate("July 1", "2026-10-07")).toBe("2026-07-01");
    // A December date seen in January belongs to the previous year.
    expect(parseDate("December 30", "2027-01-05")).toBe("2026-12-30");
    expect(parseDate("2026-02-30")).toBeNull();
    expect(parseTimestamp("07/03/2026 2:15 PM")).toBe("2026-07-03T14:15:00Z");
  });

  it("parses quoted CSV with the Excel sep line", () => {
    expect(parseCsv('sep=;\na;"b;c"\n"x ""y""";2\n')).toEqual([
      ["a", "b;c"],
      ['x "y"', "2"],
    ]);
  });
});

describe("Google Analytics 4", () => {
  it("reads a traffic acquisition report as July totals by channel", () => {
    const r = parse("ga4-traffic-acquisition.csv");
    expect(r.ok).toBe(true);
    expect(r.parserId).toBe("ga4_report");
    expect([r.periodStart, r.periodEnd]).toEqual(["2026-07-01", "2026-07-31"]);
    expect(r.granularity).toBe("period");
    expect(total(r, "ga4_sessions")).toBe(430);
    expect(total(r, "ga4_engaged_sessions")).toBe(424);
    expect(total(r, "ga4_key_events")).toBe(391);
    const paid = r.batch.period.find((p) => p.metric_key === "ga4_sessions" && p.dimension_value === "Paid Social");
    expect(paid?.value).toBe(154);
    expect(r.warnings.join(" ")).toMatch(/adding up all channels/);
    expect(r.unmappedColumns).toEqual([]);
  });

  it("reads a daily report", () => {
    const r = parse("ga4-daily.csv");
    expect(r.granularity).toBe("daily");
    expect(r.batch.daily.filter((d) => d.metric_key === "ga4_sessions").map((d) => d.value)).toEqual([10, 12, 14]);
    expect(total(r, "ga4_users")).toBe(33);
  });

  it("needs a period when the file has no dates, and derives engaged sessions from the rate", () => {
    const missing = parse("ga4-landing-no-dates.csv", { source: "ga4" });
    expect(missing.ok).toBe(false);
    expect(missing.errors[0]).toMatch(/Enter the period/);

    const r = parse("ga4-landing-no-dates.csv", { source: "ga4", period: { start: "2026-07-01", end: "2026-07-31" } });
    expect(r.ok).toBe(true);
    const engaged = r.batch.period.find((p) => p.metric_key === "ga4_engaged_sessions" && p.dimension_value === "/roof-inspection");
    expect(engaged?.value).toBe(255);
    expect(r.warnings.join(" ")).toMatch(/engagement rate/);
  });
});

describe("Meta organic", () => {
  it("reads a single-metric Facebook insights export", () => {
    const r = parse("fb-views.csv", { source: "meta_facebook" });
    expect(r.ok).toBe(true);
    expect(r.parserId).toBe("meta_insights");
    expect(total(r, "fb_views")).toBe(325);
  });

  it("infers the platform from the file name", () => {
    expect(parse("fb-views.csv").sources).toEqual(["meta_facebook"]);
  });

  it("refuses to guess the platform when the file does not say", () => {
    const r = parseUpload(fixture("fb-views.csv"), ctx("views.csv"));
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toMatch(/Facebook or an Instagram/);
  });

  it("reads Instagram follows and warns that unfollows are missing", () => {
    const r = parse("ig-follows.csv", { source: "meta_instagram" });
    expect(total(r, "ig_net_new_followers")).toBe(3);
    expect(r.warnings.join(" ")).toMatch(/unfollows/);
  });

  it("reads an Instagram content export into posts", () => {
    const r = parse("ig-content.csv");
    expect(r.ok).toBe(true);
    expect(r.sources).toEqual(["meta_instagram"]);
    expect(r.batch.posts).toHaveLength(3);
    const top = r.batch.posts[0];
    expect(top).toMatchObject({ format: "reel", views: 679, interactions: 40, published_at: "2026-07-03T10:00:00Z" });
    expect(top.summary?.length).toBeLessThanOrEqual(83);
    expect(r.batch.posts[2].format).toBe("photo");
  });
});

describe("Meta Ads", () => {
  it("reads a campaign summary export with exact reach and the report's figures", () => {
    const r = parse("meta-ads-campaign.csv");
    expect(r.ok).toBe(true);
    expect(r.batch.adCampaigns[0]).toMatchObject({ name: "Roof Inspection Lead Gen | West Texas", start_date: "2026-07-14", end_date: null });
    const p = (key: string) => r.batch.period.find((x) => x.metric_key === key && x.dimension === "")?.value;
    expect(p("ads_spend")).toBe(719.19);
    expect(p("ads_leads")).toBe(23);
    expect(p("ads_reach")).toBe(13020);
    expect(p("ads_clicks")).toBe(622);
    expect(r.unmappedColumns).toEqual([]);
  });

  it("reads every column of an ecom campaign export", () => {
    const r = parse("meta-ads-ecom-campaigns.csv");
    expect(r.ok).toBe(true);
    expect(r.unmappedColumns).toEqual([]);
    const p = (key: string) => r.batch.period.find((x) => x.metric_key === key && x.dimension === "")?.value;
    expect(p("ads_spend")).toBe(550);
    expect(p("ads_purchases")).toBe(8);
    expect(p("ads_adds_to_cart")).toBe(31);
    expect(p("ads_checkouts")).toBe(15);
    expect(p("ads_clicks")).toBe(290);
    expect(p("ads_shop_clicks")).toBe(12);
    // Outbound clicks from Outbound CTR: 1.5% of 10,000 + 2% of 4,000.
    expect(p("ads_outbound_clicks")).toBe(230);
    // No leads on purchase campaigns, rather than a 0.
    expect(p("ads_leads")).toBeUndefined();
    expect(r.batch.daily).toContainEqual(expect.objectContaining({ metric_key: "ads_daily_budget", date: "2026-11-30", value: 65 }));
    expect(r.warnings.join(" ")).not.toMatch(/No Leads column/);
  });

  it("reads a daily export, adding up rows and taking leads from Results", () => {
    const r = parse("meta-ads-daily.csv");
    expect(r.ok).toBe(true);
    expect(r.batch.adDaily).toHaveLength(3);
    expect(r.batch.adCampaigns.map((c) => c.name).sort()).toEqual(["Brand Awareness", "Roof Inspection Lead Gen"]);
    expect(total(r, "ads_spend")).toBe(70);
    expect(total(r, "ads_leads")).toBe(3);
    expect(r.warnings.join(" ")).toMatch(/Clicks \(all\)/);
    expect(r.warnings.join(" ")).toMatch(/Results column/);
  });
});

describe("Google Ads", () => {
  it("reads a campaign export with the date range in its header", () => {
    const r = parse("google-ads-campaigns.csv");
    expect(r.errors).toEqual([]);
    expect(r.parserId).toBe("google_ads");
    expect(r.batch.period.every((p) => p.source === "google_ads" && p.period_start === "2026-07-01" && p.period_end === "2026-07-31")).toBe(true);
    // Account totals are the sum of campaigns; Google's "Total:" rows are not double counted.
    const account = (key: string) => r.batch.period.find((p) => p.metric_key === key && !p.dimension)?.value;
    expect(account("gads_spend")).toBe(1314.15);
    expect(account("gads_impressions")).toBe(42595);
    expect(account("gads_clicks")).toBe(1013);
    expect(account("gads_conversions")).toBe(40);
    expect(account("gads_conversion_value")).toBe(8000);
    expect(r.batch.period.find((p) => p.metric_key === "gads_spend" && p.dimension_value === "Storm Damage - PMax")?.value).toBe(445.11);
    // Rates come from the parts, never from the CTR / CPC columns.
    expect(r.batch.period.some((p) => /ctr|cpc|cpa/.test(p.metric_key))).toBe(false);
  });

  it("reads a search terms report: totals from Google's total row, terms combined across match types", () => {
    const r = parse("google-ads-search-terms.csv");
    expect(r.errors).toEqual([]);
    expect(r.parserId).toBe("google_ads");
    const p = r.batch.period;
    expect(p.every((x) => x.period_start === "2026-09-01" && x.period_end === "2026-09-30")).toBe(true);
    const total = (key: string) => p.find((x) => x.metric_key === key && !x.dimension)?.value;
    // "Total: Campaign" includes Google's unlisted "Other search terms".
    expect([total("gads_clicks"), total("gads_impressions"), total("gads_spend"), total("gads_conversions")]).toEqual([120, 802, 349.01, 3]);
    const term = (t: string, key: string) => p.find((x) => x.dimension === "search_term" && x.dimension_value === t && x.metric_key === key)?.value;
    expect(term("faa academy housing", "gads_clicks")).toBe(18);
    expect(term("faa housing", "gads_impressions")).toBe(64); // 21 phrase + 43 exact
    expect(term("faa crashpads", "gads_conversions")).toBe(1);
    expect(r.warnings.join(" ")).toMatch(/Total: Campaign/);
  });

  it("reads a daily export", () => {
    const r = parse("google-ads-daily.csv");
    expect(r.errors).toEqual([]);
    const day1 = r.batch.daily.find((d) => d.metric_key === "gads_spend" && d.date === "2026-07-01" && !d.dimension);
    expect(day1?.value).toBe(41.9);
    expect(r.batch.daily.filter((d) => d.metric_key === "gads_clicks" && !d.dimension).reduce((a, d) => a + d.value, 0)).toBe(54);
  });
});

describe("Shopify", () => {
  it("reads inventory and works out sell-through per product and variant", () => {
    const r = parse("Products by sell-through rate - 2026-11-01 - 2026-11-30.csv");
    expect(r.errors).toEqual([]);
    expect(r.unmappedColumns).toEqual([]);
    expect(r.rowsRead).toBe(3);
    const nov = { start: "2026-11-01", end: "2026-11-30" };
    const res = new MetricResolver({ daily: r.batch.daily, period: r.batch.period }, { prorate: false });
    expect(res.resolve("shop_inventory_start", nov).value).toBe(150);
    expect(res.resolve("shop_inventory_end", nov).value).toBe(133);
    expect(res.resolve("shop_units_sold", nov).value).toBe(17);
    expect(res.resolve("shop_sell_through", nov, { dimension: "variant", value: "Trail Jacket / S (TJ-RED-S)" }).value).toBeCloseTo(0.2);
    expect(res.resolve("shop_sell_through", nov, { dimension: "product", value: "Trail Jacket" }).value).toBeCloseTo(7 / 50);
    expect(res.breakdown("shop_units_sold", "product", nov).map((b) => b.bucket)).toEqual(["Camp Mug", "Trail Jacket"]);
  });

  it("accepts refund days with negative sales and skips comparison columns", () => {
    const name = "Total sales over time - 2026-11-01 - 2026-11-03.csv";
    const r = parse(name);
    expect(r.errors).toEqual([]);
    expect(r.unmappedColumns).toEqual([]);
    const sum = (key: string) => r.batch.daily.filter((d) => d.metric_key === key && !d.dimension).reduce((s, d) => s + d.value, 0);
    expect(sum("shop_total_sales")).toBe(360);
    expect(sum("shop_net_sales")).toBe(350);
    expect(sum("shop_shipping")).toBe(10);
    expect(sum("shop_orders")).toBe(3);
    expect(r.batch.daily.find((d) => d.metric_key === "shop_total_sales" && d.date === "2026-11-02")?.value).toBe(-25);
  });

  const shopPeriod = (r: ReturnType<typeof parse>, key: string, dim: string, bucket: string) =>
    r.batch.period.find((p) => p.metric_key === key && p.dimension === dim && p.dimension_value === bucket)?.value;

  it("reads in-store (POS) sales by location and staff, dated from the file name", () => {
    const r = parse("Shopify POS staff sales total - 2026-11-01 - 2026-11-30.csv");
    expect(r.errors).toEqual([]);
    expect(r.parserId).toBe("shopify_report");
    expect([r.periodStart, r.periodEnd]).toEqual(["2026-11-01", "2026-11-30"]);
    expect(shopPeriod(r, "shop_total_sales", "pos_location", "Main Street")).toBe(1127.2);
    expect(shopPeriod(r, "shop_orders", "staff", "Alex Doe")).toBe(15);
    expect(shopPeriod(r, "shop_discounts", "pos_location", "Main Street")).toBe(60);
    // In-store sales never become the store total.
    expect(total(r, "shop_total_sales")).toBeUndefined();
  });

  it("reads sessions by landing page with the shopping funnel", () => {
    const r = parse("Shopify Sessions by landing page - 2026-11-01 - 2026-11-30.csv");
    expect(r.errors).toEqual([]);
    expect(shopPeriod(r, "shop_sessions", "landing_page", "/")).toBe(120);
    expect(shopPeriod(r, "shop_visitors", "landing_page", "/")).toBe(80);
    expect(shopPeriod(r, "shop_cart_sessions", "landing_page", "/products/blue-hoodie")).toBe(1);
    expect(shopPeriod(r, "shop_checkout_sessions", "landing_page", "/")).toBe(3);
    expect(shopPeriod(r, "shop_sessions", "landing_page", "/apps/offers")).toBe(3);
  });

  it("reads sessions by location as cities and countries", () => {
    const r = parse("Shopify Sessions by location - 2026-11-01 - 2026-11-30.csv");
    expect(r.errors).toEqual([]);
    expect(shopPeriod(r, "shop_sessions", "city", "Dallas, Texas")).toBe(70);
    expect(shopPeriod(r, "shop_sessions", "city", "Bogotá, Colombia")).toBe(2);
    expect(shopPeriod(r, "shop_sessions", "country", "United States")).toBe(83);
    expect(shopPeriod(r, "shop_visitors", "country", "United States")).toBe(48);
  });

  it("reads sessions by device and totals them", () => {
    const r = parse("Shopify Sessions by device type - 2026-11-01 - 2026-11-30.csv");
    expect(r.errors).toEqual([]);
    expect(shopPeriod(r, "shop_sessions", "device", "Mobile")).toBe(90);
    expect(total(r, "shop_sessions")).toBe(123);
  });

  it("reads the daily conversion breakdown", () => {
    const r = parse("Shopify Conversion rate breakdown - 2026-11-01 - 2026-11-30.csv");
    expect(r.errors).toEqual([]);
    expect(r.granularity).toBe("daily");
    expect(total(r, "shop_sessions")).toBe(147);
    expect(total(r, "shop_cart_sessions")).toBe(7);
    expect(total(r, "shop_checkout_sessions")).toBe(6);
    expect(total(r, "shop_completed_checkouts")).toBe(2);
  });

  it("reads total sales over time", () => {
    const r = parse("shopify-sales-over-time.csv");
    expect(r.ok).toBe(true);
    expect(total(r, "shop_total_sales")).toBe(596.73);
    expect(total(r, "shop_orders")).toBe(6);
  });

  it("reads monthly sales by channel and derives store totals", () => {
    const r = parse("shopify-sales-by-channel-month.csv");
    expect(r.ok).toBe(true);
    expect(r.granularity).toBe("period");
    expect(total(r, "shop_total_sales")).toBe(4610.75);
    expect(total(r, "shop_orders")).toBe(45);
    expect(r.batch.period.find((p) => p.dimension_value === "Instagram Shop" && p.metric_key === "shop_orders")?.value).toBe(5);
  });
});

describe("TikTok", () => {
  it("reads the overview with year-less dates", () => {
    const r = parse("tiktok-overview.csv", { source: "tiktok" });
    expect(r.ok).toBe(true);
    expect(r.periodStart).toBe("2026-07-01");
    expect(total(r, "tt_views")).toBe(2180);
    expect(total(r, "tt_interactions")).toBe(159);
  });

  it("reads a gender distribution as an audience snapshot", () => {
    const r = parse("tiktok-gender.csv", { source: "tiktok", period: { start: "2026-07-01", end: "2026-07-31" } });
    expect(r.ok).toBe(true);
    expect(r.batch.snapshots).toEqual([
      expect.objectContaining({ breakdown_type: "gender", bucket: "Female", share: 0.54, snapshot_date: "2026-07-31" }),
      expect.objectContaining({ bucket: "Male", share: 0.46 }),
    ]);
  });
});

describe("LinkedIn", () => {
  it("reads a content export workbook with a note row above the header", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Aggregated metrics for all posts by date"],
        ["Date", "Impressions (organic)", "Impressions (sponsored)", "Clicks (organic)", "Reactions (organic)", "Comments (organic)", "Reposts (organic)", "Engagement rate (organic)"],
        ["07/01/2026", "300", "0", "10", "8", "1", "1", "0.066"],
        ["07/02/2026", "250", "50", "6", "5", "0", "0", "0.044"],
      ]),
      "Metrics",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Post performance"],
        ["Post title", "Post link", "Post type", "Created date", "Impressions", "Clicks", "Likes", "Comments", "Reposts", "Content Type"],
        ["We finished a 40 square roof in Lubbock", "https://www.linkedin.com/feed/update/urn:li:activity:7300000000000000001", "Organic", "07/02/2026", "410", "12", "20", "2", "1", "Image"],
      ]),
      "All posts",
    );
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const r = parseUpload(bytes, ctx("company_updates.xlsx", { source: "linkedin" }));
    expect(r.ok).toBe(true);
    expect(total(r, "li_impressions")).toBe(550);
    expect(total(r, "li_interactions")).toBe(31);
    expect(r.batch.posts[0]).toMatchObject({ external_id: "urn:li:activity:7300000000000000001", format: "photo", views: 410, interactions: 35 });
    expect(r.warnings.join(" ")).toMatch(/follower total/);
  });
});

describe("guard rails", () => {
  it("rejects unknown files and wrong extensions", () => {
    expect(parseUpload(new TextEncoder().encode("a,b\n1,2\n"), ctx("x.csv")).errors[0]).toMatch(/could not recognize/);
    expect(parseUpload(new TextEncoder().encode("hello"), ctx("x.pdf")).errors[0]).toMatch(/Screenshots & PDFs tab/);
    expect(parseUpload(new TextEncoder().encode("hello"), ctx("x.docx")).errors[0]).toMatch(/CSV, Excel, ZIP or PDF/);
  });

  it("reads the right parser even when the wrong platform was picked", () => {
    const r = parse("meta-ads-campaign.csv", { source: "ga4" });
    expect(r.parserId).toBe("meta_ads");
    expect(r.warnings[0]).toMatch(/You chose Website/);
  });
});

describe("Google Ads auction insights, demographics and searches", () => {
  it("reads auction insights for the account and competitors", () => {
    const r = parse("google-ads-auction-insights-competitors.csv");
    expect(r.errors).toEqual([]);
    const row = (key: string, dim = "") => r.batch.period.find((p) => p.metric_key === key && p.dimension_value === dim)?.value;
    expect(row("gads_impression_share")).toBe(0.6214);
    expect(row("gads_abs_top_rate")).toBe(0.7027);
    expect(row("gads_overlap_rate")).toBeUndefined();
    expect(row("gads_impression_share", "rivalhousing.com")).toBeUndefined();
    expect(row("gads_outranking_share", "rivalhousing.com")).toBe(0.55);
    expect(r.batch.period[0]).toMatchObject({ period_start: "2026-09-01", period_end: "2026-09-30" });
    expect(r.warnings.join(" ")).toContain("< 10%");
  });

  it("splits a gender and age file into both breakdowns, dated from the file name", () => {
    const r = parse("DemographicsGender_Age_2026.09.01-2026.09.30.csv");
    expect(r.errors).toEqual([]);
    const share = (type: string, bucket: string) => r.batch.snapshots.find((s) => s.breakdown_type === type && s.bucket === bucket)?.share;
    expect(share("age", "25-34")).toBeCloseTo(183 / 497, 3);
    expect(share("gender", "Male")).toBeCloseTo(372 / 497, 3);
    expect(r.batch.snapshots[0]).toMatchObject({ platform: "google_ads", snapshot_date: "2026-09-30", period_start: "2026-09-01" });
  });

  it("reads the overview Searches table as search terms", () => {
    const r = parse("SearchesSearch_2026.09.01-2026.09.30.csv");
    expect(r.errors).toEqual([]);
    const spend = r.batch.period.find((p) => p.metric_key === "gads_spend" && p.dimension_value === "faa academy housing");
    expect(spend).toMatchObject({ value: 48.89, dimension: "search_term", period_start: "2026-09-01" });
  });
});

describe("Google Search Console exports", () => {
  const gsc = (name: string, extra: Partial<ParseContext> = {}) =>
    parseUpload(fixture(name), ctx(name.split("/").pop()!, { source: "search_console", ...extra }));
  const val = (r: ReturnType<typeof parse>, key: string, dim = "", value = "") =>
    r.batch.period.find((p) => p.metric_key === key && p.dimension === dim && p.dimension_value === value)?.value;

  for (const file of ["search-console-export.zip", "search-console-export.xlsx"]) {
    it(`reads the whole export (${file.split(".").pop()})`, () => {
      const r = gsc(file);
      expect(r.errors).toEqual([]);
      // Daily totals from Dates; their range dates the query and page tables.
      expect(r.batch.daily.filter((d) => d.metric_key === "gsc_clicks").map((d) => [d.date, d.value]).sort()).toEqual([
        ["2026-10-01", 3],
        ["2026-10-02", 5],
      ]);
      expect(val(r, "gsc_clicks", "query", "bonita shores")).toBe(40);
      expect(val(r, "gsc_position_weighted", "query", "possum kingdom lake cabins")).toBe(6660);
      expect(val(r, "gsc_impressions", "page", "/cabins?ref=x")).toBe(400);
      expect(r.batch.period[0]).toMatchObject({ period_start: "2026-10-01", period_end: "2026-10-02" });
    });
  }

  it("dates the tables from Filters when there is no Chart or Dates file", () => {
    const r = gsc("search-console-pages-filters.zip");
    expect(r.errors).toEqual([]);
    expect(r.batch.period[0]).toMatchObject({ period_start: "2026-10-01", period_end: "2026-10-31", dimension: "page" });
  });

  it("reads a single Queries file using the period entered", () => {
    const r = gsc("gsc/Queries.csv", { period: { start: "2026-10-01", end: "2026-10-31" } });
    expect(r.errors).toEqual([]);
    expect(val(r, "gsc_clicks", "query", "bonita shores")).toBe(40);
    // A question that wraps onto two lines in the file is kept as one search term.
    expect(val(r, "gsc_impressions", "query", "are there any cabins available for vacation rental at possum kingdom lake in graford, texas?")).toBe(15);
    expect(r.warnings.join(" ")).toContain("Dates");
  });

  it("reads Search appearance, and accepts an empty one with a note", () => {
    const period = { start: "2026-10-01", end: "2026-10-31" };
    const r = gsc("gsc/Search appearance.csv", { period });
    expect(r.errors).toEqual([]);
    expect(val(r, "gsc_clicks", "appearance", "Review snippet")).toBe(4);
    // An empty one (common for small sites) says why there is nothing to save.
    const empty = gsc("gsc-empty/Search appearance.csv", { period });
    expect(empty.errors).toEqual([expect.stringContaining("no search appearance results")]);
  });

  it("explains that Filters.csv on its own has nothing to save", () => {
    const r = gsc("gsc/Filters.csv", { period: { start: "2026-10-01", end: "2026-10-31" } });
    expect(r.errors.join(" ")).toContain("Filters.csv only describes the export");
  });
});

describe("Ecom ads weekly report", () => {
  it("reads weekly ad spend and store sales, skipping summary and empty weeks", () => {
    const r = parse("Ecom Ads Report - Weekly Trend.csv", { today: "2027-01-08" });
    expect(r.errors).toEqual([]);
    expect(r.parserId).toBe("ecom_ads_weekly");
    // Years come from the "Pulled" note, across the new year.
    expect([r.periodStart, r.periodEnd]).toEqual(["2026-12-25", "2027-01-07"]);
    // Totals equal the sheet's "Since launch" row, which is not read twice.
    expect(total(r, "ads_spend")).toBe(1400);
    expect(total(r, "ads_purchases")).toBe(7);
    expect(total(r, "shop_orders")).toBe(12);
    expect(total(r, "shop_new_customers")).toBe(7);
    expect(total(r, "shop_total_sales")).toBe(1230);
    expect(total(r, "shop_shipping")).toBe(30);
    expect(r.batch.period.filter((p) => p.metric_key === "ads_ncac_target").map((p) => p.value)).toEqual([50, 50]);
    expect(r.warnings.some((w) => w.includes("Week 3"))).toBe(true);
  });
});

