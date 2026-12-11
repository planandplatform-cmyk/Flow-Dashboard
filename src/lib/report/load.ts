import "server-only";
/**
 * Everything the report shows, computed once from the URL. The web page and
 * the PDF export both render from this, so their numbers always match.
 */
import {
  getAdCampaigns,
  getAnnotations,
  getAudienceSnapshots,
  getCommentary,
  getLatestDataDate,
  getLatestPublishedMonth,
  getMetricData,
  getPostCounts,
  getTopPosts,
  type AudienceSnapshot,
  type Client,
} from "@/lib/data/portal";
import { formatDay, formatRange, isValidMonthParam, monthOf, todayIn } from "@/lib/dates";
import { createTimer, type Timer } from "@/lib/timing";
import { compare, MetricResolver, onlyEnabledSources, type DateRange } from "@/lib/metrics/aggregate";
import { METRICS, SOCIAL_OVERVIEW_KEYS } from "@/lib/metrics/config";
import { SOCIAL_SOURCES, SOURCE_LABELS, type DataSource, type SocialSource } from "@/lib/metrics/types";
import { compareWindow, partialPeriodNote, PRESETS, resolvePeriod } from "./period";
import { buildSocial, NOT_AVAILABLE } from "./social";
import { buildSocialGrowth, buildTrends, metricDependencies, TREND_KEYS, trendFetchRange, trendMonths } from "./trends";

/** Three headline tiles per platform, as in the monthly report. */
export const PLATFORM_TILES: Record<SocialSource, { keys: [string, string, string]; headline: [string, string] }> = {
  meta_facebook: { keys: ["fb_followers", "fb_reactions", "fb_page_visits"], headline: ["fb_views", "fb_interactions"] },
  meta_instagram: { keys: ["ig_followers", "ig_reels_views", "ig_profile_visits"], headline: ["ig_views", "ig_interactions"] },
  tiktok: { keys: ["tt_followers", "tt_views", "tt_profile_views"], headline: ["tt_views", "tt_interactions"] },
  linkedin: { keys: ["li_followers", "li_impressions", "li_page_views"], headline: ["li_impressions", "li_interactions"] },
};

/** Average Google position counted as "top" in the Google Search section. */
export const TOP_POSITION = 3.5;

/** Report section ids (and menu anchors) for each social channel. */
export const CHANNEL_IDS: Record<SocialSource, string> = { meta_facebook: "facebook", meta_instagram: "instagram", tiktok: "tiktok", linkedin: "linkedin" };

/** Candidates for the month-over-month grid; only ones with data are shown. */
export const MOM_KEYS = [
  "fb_views",
  "fb_page_visits",
  "fb_interactions",
  "ig_followers",
  "ig_views",
  "ig_interactions",
  "ig_profile_visits",
  "tt_views",
  "li_impressions",
  "li_page_views",
  "ga4_sessions",
  "ga4_key_events",
  "ga4_engagement_rate",
  "ga4_avg_engagement_time",
  "ga4_revenue",
  "ga4_transactions",
  "gsc_clicks",
  "gsc_impressions",
  "gsc_position",
  "gads_conversions",
  "gads_clicks",
  "gads_cpa",
  "shop_total_sales",
  "shop_orders",
  "shop_sessions",
  "shop_session_conversion",
];

/** Meta ads table for ecom clients, whose ads are judged on purchases. */
export const ADS_ECOM_TABLE: { key: string; meaning: string }[] = [
  { key: "ads_purchases", meaning: "Purchases Meta credits to the ads" },
  { key: "ads_cost_per_purchase", meaning: "Average ad cost for each purchase" },
  { key: "ads_spend", meaning: "Total ad spend in the period" },
  { key: "ads_daily_budget", meaning: "Daily budget set at the end of the period" },
  { key: "ads_adds_to_cart", meaning: "Times people added a product to their cart after an ad" },
  { key: "ads_checkouts", meaning: "Times people started checkout after an ad" },
  { key: "ads_reach", meaning: "Number of different people who saw the ads at least once" },
  { key: "ads_impressions", meaning: "Times the ads were shown" },
  { key: "ads_frequency", meaning: "Average number of times each person saw the ads" },
  { key: "ads_cpm", meaning: "Cost for every 1,000 times the ads were shown" },
  { key: "ads_clicks", meaning: "Clicks on links in the ads" },
  { key: "ads_ctr", meaning: "Share of impressions that led to a link click" },
  { key: "ads_outbound_clicks", meaning: "Clicks that took people to the website" },
  { key: "ads_outbound_ctr", meaning: "Share of impressions that led to the website" },
  { key: "ads_shop_clicks", meaning: "Clicks to the shop on Facebook or Instagram" },
];

export const ADS_TABLE: { key: string; meaning: string }[] = [
  { key: "ads_leads", meaning: "People who completed the lead form after seeing the ad" },
  { key: "ads_spend", meaning: "Total ad spend across the campaign period" },
  { key: "ads_reach", meaning: "Number of different people who saw the ads at least once" },
  { key: "ads_frequency", meaning: "Average number of times each person saw the ads" },
  { key: "ads_ctr", meaning: "Share of people who clicked the ad after seeing it" },
  { key: "ads_cpl", meaning: "Average cost for each lead the campaign generated" },
];

/** Google Ads metrics table: metric and what it means. */
export const GOOGLE_ADS_TABLE: { key: string; meaning: string }[] = [
  { key: "gads_conversions", meaning: "Calls, form fills, or other actions counted as conversions" },
  { key: "gads_spend", meaning: "Total spent on Google Ads in the period" },
  { key: "gads_clicks", meaning: "Times people clicked an ad" },
  { key: "gads_impressions", meaning: "Times the ads were shown" },
  { key: "gads_ctr", meaning: "Share of people who clicked after seeing an ad" },
  { key: "gads_cpc", meaning: "Average cost of each click" },
  { key: "gads_conversion_rate", meaning: "Share of clicks that became a conversion" },
  { key: "gads_cpa", meaning: "Average cost of each conversion" },
  { key: "gads_conversion_value", meaning: "Value of the conversions, where tracked" },
  { key: "gads_roas", meaning: "Conversion value for every dollar spent" },
  { key: "gads_impression_share", meaning: "Share of eligible searches where the ad showed" },
  { key: "gads_top_of_page_rate", meaning: "How often the ad showed above the search results" },
  { key: "gads_abs_top_rate", meaning: "How often the ad was the very first result" },
];

/** Short auction insights column headings. */
export const AUCTION_LABELS: Record<string, string> = {
  gads_impression_share: "Impr. Share",
  gads_overlap_rate: "Overlap",
  gads_position_above_rate: "Position Above",
  gads_top_of_page_rate: "Top of Page",
  gads_abs_top_rate: "Abs. Top",
  gads_outranking_share: "Outranking",
};

/** Auction insights columns, in Google's order. */
export const AUCTION_KEYS = [
  "gads_impression_share",
  "gads_overlap_rate",
  "gads_position_above_rate",
  "gads_top_of_page_rate",
  "gads_abs_top_rate",
  "gads_outranking_share",
] as const;

/** Website visitor breakdowns from GA4, in display order. */
export const WEBSITE_AUDIENCE: { type: string; title: string }[] = [
  { type: "age", title: "Visitors by age" },
  { type: "gender", title: "Visitors by gender" },
  { type: "device", title: "Visitors by device" },
  { type: "country", title: "Top countries" },
];

/** Short column headings for website tables. */
export const WEBSITE_COLUMNS: Record<string, string> = {
  ga4_sessions: "Sessions",
  ga4_engaged_sessions: "Engaged Sessions",
  ga4_users: "Users",
  ga4_page_views: "Views",
  ga4_engagement_rate: "Engagement",
  ga4_avg_engagement_time: "Avg. Engagement",
  ga4_key_events: "Key Events",
  ga4_revenue: "Sales",
};

/** Short column headings for online store tables. */
export const STORE_COLUMNS: Record<string, string> = {
  shop_sessions: "Sessions",
  shop_visitors: "Visitors",
  shop_cart_sessions: "Added to Cart",
  shop_checkout_sessions: "Reached Checkout",
  shop_cart_rate: "Cart Rate",
  shop_total_sales: "Total Sales",
  shop_gross_sales: "Gross Sales",
  shop_discounts: "Discounts",
  shop_net_sales: "Net Sales",
  shop_orders: "Orders",
  shop_aov: "Avg. Order",
  shop_units_sold: "Units Sold",
  shop_inventory_start: "Start Stock",
  shop_inventory_end: "End Stock",
  shop_sell_through: "Sell-Through",
};

export interface StoreTable {
  id: string;
  title: string;
  first: string;
  keys: string[];
  rows: { name: string; values: (number | null)[] }[];
  note?: string;
}

/** Everything the online store section shows; parts without data are left out. */
export function buildStore(val: (key: string, r?: DateRange) => number | null, resolver: MetricResolver, range: DateRange) {
  const has = (k: string) => val(k, range) !== null;
  const salesTiles = ["shop_total_sales", "shop_orders", "shop_aov", "shop_returning_customer_rate"].filter(has);
  const stockTiles = ["shop_units_sold", "shop_sell_through", "shop_inventory_end"].filter(has);
  // Shopify's conversion rate (finished checkouts per visit) when the funnel
  // was uploaded; otherwise orders per visit.
  const conversion = has("shop_session_conversion") ? "shop_session_conversion" : has("shop_conversion_rate") ? "shop_conversion_rate" : null;
  const trafficTiles = ["shop_sessions", ...(conversion ? [conversion] : []), "shop_cart_rate", "shop_checkout_rate"].filter(has);

  const sessions = val("shop_sessions", range);
  const funnel =
    sessions && has("shop_cart_sessions")
      ? (["shop_sessions", "shop_cart_sessions", "shop_checkout_sessions", "shop_completed_checkouts"] as const)
          .map((key) => ({ key, value: val(key, range) }))
          .filter((step): step is { key: (typeof step)["key"]; value: number } => step.value !== null)
          .map((step) => ({ ...step, share: step.value / sessions }))
      : [];

  const table = (id: string, title: string, first: string, by: string, dimension: string, extra: string[], limit: number, note?: string): StoreTable => {
    const buckets = resolver.breakdown(by, dimension, range).slice(0, limit);
    const keys = [by, ...extra.filter((k) => buckets.some(({ bucket }) => resolver.resolve(k, range, { dimension, value: bucket }).value !== null))];
    return {
      id,
      title,
      first,
      keys,
      rows: buckets.map(({ bucket, value }) => ({
        name: bucket,
        values: [value, ...keys.slice(1).map((k) => resolver.resolve(k, range, { dimension, value: bucket }).value)],
      })),
      note,
    };
  };
  const salesCols = ["shop_orders", "shop_aov", "shop_gross_sales", "shop_discounts", "shop_net_sales"];
  const tables = [
    table("store-channels", "Sales by channel", "Channel", "shop_total_sales", "channel", salesCols, 10),
    table("store-pos", "In-store sales by location", "Location", "shop_total_sales", "pos_location", salesCols, 10, "Point of sale (POS) sales at each store location."),
    table("store-staff", "In-store sales by staff member", "Staff member", "shop_total_sales", "staff", salesCols, 10),
    table("store-products", "Top products", "Product", "shop_total_sales", "product", ["shop_orders"], 10),
    table("store-inventory", "Inventory by product", "Product", "shop_units_sold", "product", ["shop_inventory_start", "shop_inventory_end", "shop_sell_through"], 10, "Sell-through is units sold divided by units sold plus units left at the end."),
    table("store-variants", "Inventory by variant", "Variant", "shop_units_sold", "variant", ["shop_inventory_start", "shop_inventory_end", "shop_sell_through"], 15),
    table("store-marketing", "Sales by marketing channel", "Marketing channel", "shop_total_sales", "marketing_channel", [], 10),
    table("store-referrer-sales", "Sales by referrer", "Referrer", "shop_total_sales", "referrer", [], 10),
    table("store-referrers", "Store sessions by referrer", "Referrer", "shop_sessions", "referrer", [], 10),
    table("store-social", "Store sessions from social media", "Social site", "shop_sessions", "social_referrer", [], 10),
    table("store-pages", "Store sessions by landing page", "Landing page", "shop_sessions", "landing_page", ["shop_visitors", "shop_cart_sessions", "shop_checkout_sessions", "shop_cart_rate"], 10, "The first page people saw on each visit."),
    table("store-devices", "Store sessions by device", "Device", "shop_sessions", "device", ["shop_visitors"], 5),
    table("store-cities", "Top cities by store sessions", "City", "shop_sessions", "city", ["shop_visitors"], 10),
    table("store-countries", "Top countries by store sessions", "Country", "shop_sessions", "country", ["shop_visitors"], 10),
  ].filter((t) => t.rows.length > 0);

  return { salesTiles, trafficTiles, stockTiles, funnel, tables };
}

/** Weekly ad spend against store sales, columns in order. */
export const ECOM_COLUMNS: { key: string; label: string }[] = [
  { key: "ecom_ad_spend", label: "Ad Spend" },
  { key: "ads_purchases", label: "Meta Purchases" },
  { key: "shop_orders", label: "Orders" },
  { key: "shop_new_customers", label: "New Customers" },
  { key: "shop_total_sales", label: "Total Sales" },
  { key: "ecom_roas", label: "Blended ROAS" },
  { key: "ecom_ncac", label: "NCAC" },
  { key: "ads_cost_per_purchase", label: "Cost / Purchase" },
  { key: "shop_aov", label: "AOV" },
];
const ECOM_BASE = ["ads_spend", "gads_spend", "ads_purchases", "shop_orders", "shop_new_customers", "shop_total_sales"];

/**
 * Ad spend against store sales, week by week (from weekly ecom ads sheets or
 * Shopify weekly exports), for every week that overlaps the range. The total
 * row adds up those weeks and works the rates out again.
 */
export function buildEcom(resolver: MetricResolver, data: { period: { metric_key: string; period_start: string; period_end: string; dimension?: string }[] }, range: DateRange) {
  const seen = new Map<string, DateRange>();
  for (const p of data.period) {
    if ((p.dimension ?? "") !== "" || !ECOM_BASE.includes(p.metric_key)) continue;
    const days = (Date.parse(p.period_end) - Date.parse(p.period_start)) / 86_400_000 + 1;
    if (days > 16 || p.period_end < range.start || p.period_start > range.end) continue;
    seen.set(`${p.period_start}|${p.period_end}`, { start: p.period_start, end: p.period_end });
  }
  const weeks = [...seen.values()].sort((a, b) => a.start.localeCompare(b.start));
  const v = (key: string, r: DateRange) => resolver.resolve(key, r).value;
  // Only weeks with both ad spend and store sales or customers say anything here.
  const rows = weeks
    .map((w) => ({ range: w, label: formatRange(w).replace(/, \d{4}$/, ""), values: ECOM_COLUMNS.map((c) => v(c.key, w)) }))
    .filter((r) => r.values[0] !== null && r.values.slice(1, 5).some((x) => x !== null));
  if (!rows.length) return null;

  const sum = (key: string) => {
    const parts = rows.map((r) => v(key, r.range)).filter((x): x is number => x !== null);
    return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
  };
  const div = (a: number | null, b: number | null) => (a === null || b === null || b === 0 ? null : a / b);
  const meta = sum("ads_spend");
  const google = sum("gads_spend");
  const spend = meta === null && google === null ? null : (meta ?? 0) + (google ?? 0);
  const purchases = sum("ads_purchases");
  const orders = sum("shop_orders");
  const customers = sum("shop_new_customers");
  const sales = sum("shop_total_sales");
  const total: Record<string, number | null> = {
    ecom_ad_spend: spend,
    ads_purchases: purchases,
    shop_orders: orders,
    shop_new_customers: customers,
    shop_total_sales: sales,
    ecom_roas: div(sales, spend),
    ecom_ncac: div(spend, customers),
    ads_cost_per_purchase: div(meta, purchases),
    shop_aov: div(sales, orders),
  };
  const lastWeek = rows.at(-1)!.range;
  const target = v("ads_ncac_target", { start: rows[0].range.start, end: lastWeek.end });
  const keys = ECOM_COLUMNS.map((c) => c.key).filter((k, i) => total[k] !== null || rows.some((r) => r.values[i] !== null));
  return {
    keys,
    rows: rows.map((r) => ({ label: r.label, values: keys.map((k) => r.values[ECOM_COLUMNS.findIndex((c) => c.key === k)]) })),
    total: keys.map((k) => total[k]),
    totals: total,
    target,
    span: formatRange({ start: rows[0].range.start, end: lastWeek.end }),
    tiles: ["ecom_roas", "ecom_ncac", "ecom_ad_spend", "shop_total_sales", "shop_new_customers", "ads_cost_per_purchase"].filter((k) => total[k] !== null),
  };
}

export const ECOM_LABELS = Object.fromEntries(ECOM_COLUMNS.map((c) => [c.key, c.label]));

export const FUNNEL_LABELS: Record<string, string> = {
  shop_sessions: "Visited the store",
  shop_cart_sessions: "Added to cart",
  shop_checkout_sessions: "Reached checkout",
  shop_completed_checkouts: "Completed checkout",
};

export const FORMAT_LABELS: Record<string, string> = {
  reel: "Reel",
  photo: "Photo Post",
  carousel: "Carousel",
  link: "Link Post",
  video: "Video",
  story: "Story",
  text: "Text Post",
  other: "Other",
};

export function snapshotsOf(snaps: AudienceSnapshot[], platform: DataSource, type: string) {
  return snaps.filter((s) => s.platform === platform && s.breakdown_type === type);
}

/** Audience breakdowns shown in the demographics section, with their titles. */
export const DEMOGRAPHICS: { type: string; title: string; sortByBucket?: boolean }[] = [
  { type: "age", title: "age range", sortByBucket: true },
  { type: "gender", title: "gender" },
  { type: "country", title: "top countries" },
  { type: "city", title: "top cities" },
  { type: "language", title: "top languages" },
  { type: "job_function", title: "job function" },
  { type: "seniority", title: "seniority" },
  { type: "industry", title: "industry" },
  { type: "company_size", title: "company size" },
];

/** Video and short-form tiles, shown when the platform supplied them. */
export const VIDEO_KEYS = [
  "fb_reels_views",
  "fb_watch_time",
  "fb_3s_views",
  "fb_1min_views",
  "ig_reels_views",
  "ig_reels_interactions",
  "fb_reels_engagement_share",
];

export const videoLabel = (key: string) => `${METRICS[key].source === "meta_instagram" ? "Instagram" : "Facebook"} ${METRICS[key].label}`;

type Search = Record<string, string | string[] | undefined>;

export async function loadReport(client: Client, search: Search, opts: { publishedOnly?: boolean; timer?: Timer } = {}) {
  const timer = opts.timer ?? createTimer();
  const today = todayIn(client.timezone);
  const thisMonth = monthOf(today);

  // Default landing: the latest month with published commentary, else the
  // latest month with data. Only looked up when the URL does not say.
  const needsDefault = !PRESETS.some((p) => p.id === search.range) && !isValidMonthParam(search.month);
  let defaultMonth = thisMonth;
  if (needsDefault) {
    const [published, latestData] = await timer.time("Find default month", Promise.all([getLatestPublishedMonth(client.id), getLatestDataDate(client.id)]));
    defaultMonth = published ?? (latestData ? monthOf(latestData) : thisMonth);
  }
  const period = resolvePeriod(search, { today, defaultMonth });
  const { range, compareRange } = period;
  const enabled = new Set(client.enabled_sources);

  // For a calendar month the ads section follows the PDF report: it covers the
  // full window of every campaign that ran during the month, even past month
  // end. For any other range it covers the range itself.
  const campaigns = enabled.has("meta_ads") ? await timer.time("Meta Ads campaigns", getAdCampaigns(client.id, range)) : [];
  const adsRange: DateRange | null = !campaigns.length
    ? null
    : period.month
      ? {
          start: campaigns.map((c) => c.start_date ?? range.start).sort()[0],
          end: campaigns.map((c) => c.end_date ?? range.end).sort().at(-1)!,
        }
      : range;
  const adsCompare = adsRange ? compareWindow(period, adsRange) : null;

  const windows = [range, compareRange, adsRange, adsCompare].filter((r): r is DateRange => r !== null);
  const fetchRange: DateRange = {
    start: windows.map((r) => r.start).sort()[0],
    end: windows.map((r) => r.end).sort().at(-1)!,
  };

  // Trend charts: 12 months (and the year before) of the key metrics, totals only.
  const months = trendMonths(range);
  const trendRange = trendFetchRange(months);
  const trendKeys = TREND_KEYS.filter((k) => METRICS[k].source === "combined" || enabled.has(METRICS[k].source));
  // Each social channel's own chart: its overview measures plus its headline tiles.
  const channelKeys = (src: SocialSource) => {
    const o = SOCIAL_OVERVIEW_KEYS[src];
    return [...new Set([o.views, o.interactions, o.followers, o.netNew, ...PLATFORM_TILES[src].keys])];
  };
  const socialTrendKeys = SOCIAL_SOURCES.filter((s) => enabled.has(s)).flatMap(channelKeys);
  const annotationRange: DateRange = { start: [months[0], range.start].sort()[0], end: [trendRange.end, range.end].sort().at(-1)! };

  const enabledSocialEarly = SOCIAL_SOURCES.filter((s) => enabled.has(s));
  const [allData, trendData, rawCommentary, allPosts, allSnapshots, allAnnotations, postCounts] = await Promise.all([
    timer.time("Numbers for this period", getMetricData(client.id, fetchRange)),
    timer.time(
      "Numbers for 12-month charts",
      getMetricData(client.id, trendRange, { keys: metricDependencies([...trendKeys, ...socialTrendKeys]), totalsOnly: true, monthly: true }),
    ),
    timer.time("Commentary", period.month ? getCommentary(client.id, period.month) : Promise.resolve(null)),
    timer.time("Top posts", getTopPosts(client.id, range, 8)),
    timer.time("Audience breakdowns", getAudienceSnapshots(client.id, range)),
    timer.time("Events", getAnnotations(client.id, annotationRange)),
    // Post counts only depend on the range, so they load alongside everything else.
    timer.time("Post counts", enabledSocialEarly.length ? getPostCounts(client.id, range, enabledSocialEarly) : Promise.resolve({})),
  ]);

  // Only the client's turned-on channels appear anywhere in the report,
  // including combined totals, even if older data exists for others.
  const data = onlyEnabledSources(allData, enabled);
  // The PDF is for sending to clients, so it never includes draft commentary.
  const commentary = opts.publishedOnly && rawCommentary?.status !== "published" ? null : rawCommentary;
  const posts = allPosts.filter((p) => enabled.has(p.platform));
  const snapshots = allSnapshots.filter((s) => enabled.has(s.platform));
  const annotations = allAnnotations.filter((a) => a.date >= range.start && a.date <= range.end);

  // A single month never shows a cut-down slice of a platform total; custom
  // ranges do, flagged as estimates.
  const resolver = new MetricResolver(data, { prorate: !period.month });
  const val = (key: string, r: DateRange = range) => resolver.resolve(key, r).value;
  // Combined totals are only compared when the same platforms are in both periods.
  const comparable = (key: string) => {
    const agg = METRICS[key]?.aggregation;
    if (agg?.type !== "derived_sum" || !compareRange) return true;
    return agg.of.every((part) => (val(part) === null) === (val(part, compareRange) === null));
  };
  const mom = (key: string) => (compareRange && comparable(key) ? compare(key, val(key), val(key, compareRange)) : null);
  const adsCmp = (key: string) => (adsRange && adsCompare ? compare(key, val(key, adsRange), val(key, adsCompare)) : null);

  const enabledSocial = SOCIAL_SOURCES.filter((s) => enabled.has(s));

  const social = buildSocial({
    resolver,
    data,
    range,
    compareRange,
    compareLabel: period.compareLabel,
    enabled: enabledSocial,
    narratives: commentary?.platform_narratives ?? {},
    snapshots,
    postCounts,
  });
  const socials = social.platforms.map((p) => p.source);
  const narratives = commentary?.platform_narratives ?? {};
  const notes = commentary?.section_notes ?? {};
  const hasWebsite = enabled.has("ga4") && val("ga4_sessions") !== null;
  // Time on site and online sales only show when GA4 has them (sales: online stores).
  const hasTime = hasWebsite && val("ga4_avg_engagement_time") !== null;
  const hasSales = hasWebsite && (val("ga4_revenue") ?? 0) > 0;
  const websiteTiles = ["ga4_sessions", "ga4_engagement_rate", ...(hasTime ? ["ga4_avg_engagement_time"] : []), "ga4_key_events"];
  const salesTiles = hasSales ? ["ga4_revenue", "ga4_transactions", "ga4_aov", "ga4_purchase_rate"] : [];
  const websiteTable = (by: string, dimension: string, extra: string[], limit: number) => {
    const keys = [by, ...extra.filter((k) => (k !== "ga4_avg_engagement_time" || hasTime) && (k !== "ga4_revenue" || hasSales))];
    const rows = hasWebsite
      ? resolver
          .breakdown(by, dimension, range)
          .slice(0, limit)
          .map(({ bucket, value }) => ({
            name: bucket,
            // No sales from a channel or page is $0, not missing.
            values: [value, ...keys.slice(1).map((k) => resolver.resolve(k, range, { dimension, value: bucket }).value ?? (k === "ga4_revenue" ? 0 : null))],
          }))
      : [];
    return { keys, rows };
  };
  const websiteChannels = websiteTable("ga4_sessions", "channel", ["ga4_engagement_rate", "ga4_avg_engagement_time", "ga4_key_events", "ga4_revenue"], 10);
  const websiteSources = websiteTable("ga4_sessions", "source", ["ga4_users", "ga4_engagement_rate", "ga4_avg_engagement_time", "ga4_key_events", "ga4_revenue"], 12);
  // Top cities, ranked by engaged sessions (visits that stayed, browsed, or acted).
  const websiteCities = websiteTable("ga4_engaged_sessions", "city", ["ga4_sessions", "ga4_engagement_rate", "ga4_avg_engagement_time", "ga4_key_events"], 10);
  const websitePages = websiteTable("ga4_page_views", "landing_page", ["ga4_engagement_rate", "ga4_avg_engagement_time", "ga4_key_events", "ga4_revenue"], 8);
  // Who visited the website (GA4), for the months in this range.
  const websiteAudience = hasWebsite
    ? WEBSITE_AUDIENCE.map((d) => ({
        ...d,
        items: snapshotsOf(snapshots, "ga4", d.type)
          .filter((x) => x.snapshot_date >= range.start)
          .sort((a, b) => (d.type === "age" ? a.bucket.localeCompare(b.bucket) : b.share - a.share)),
      })).filter((d) => d.items.length > 0)
    : [];
  // Online store (Shopify): sales, the shopping funnel, and where store
  // visits and in-store sales came from. Each part shows when its file was uploaded.
  const store = enabled.has("shopify") ? buildStore((key, r) => val(key, r), resolver, range) : null;
  const hasStore = store !== null && (store.salesTiles.length > 0 || store.trafficTiles.length > 0 || store.tables.length > 0);

  // Ad spend against store sales, week by week, for ecom clients.
  const ecom = enabled.has("meta_ads") || enabled.has("google_ads") ? buildEcom(resolver, data, range) : null;

  // Google Search (Search Console): rankings for the search terms people used.
  const hasSearch = enabled.has("search_console") && val("gsc_impressions") !== null;
  const searchTable = (dimension: "query" | "page" | "device" | "country" | "appearance", limit: number) =>
    hasSearch
      ? resolver
          .breakdown("gsc_clicks", dimension, range)
          .slice(0, limit)
          .map(({ bucket, value }) => {
            const f = { dimension, value: bucket };
            return {
              name: bucket,
              clicks: value,
              impressions: resolver.resolve("gsc_impressions", range, f).value,
              ctr: resolver.resolve("gsc_ctr", range, f).value,
              position: resolver.resolve("gsc_position", range, f).value,
            };
          })
      : [];
  const searchQueries = searchTable("query", 15);
  // Search terms ranking in Google's top 3.5 on average: how many, and which (best first).
  const topRankedFor = (r: DateRange) =>
    hasSearch
      ? resolver
          .breakdown("gsc_impressions", "query", r)
          .map(({ bucket, value }) => {
            const f = { dimension: "query", value: bucket };
            return {
              name: bucket,
              impressions: value,
              clicks: resolver.resolve("gsc_clicks", r, f).value,
              position: resolver.resolve("gsc_position", r, f).value,
            };
          })
          .filter((q): q is typeof q & { position: number } => q.position !== null && q.position <= TOP_POSITION)
      : [];
  const topRanked = topRankedFor(range).sort((a, b) => a.position - b.position || (b.clicks ?? 0) - (a.clicks ?? 0));
  // Only compared when the earlier period has Search Console data at all.
  const topRankedBefore = compareRange && hasSearch && val("gsc_impressions", compareRange) !== null ? topRankedFor(compareRange).length : null;
  const searchPages = searchTable("page", 10);
  const searchDevices = searchTable("device", 5);
  const searchCountries = searchTable("country", 5);
  const searchAppearance = searchTable("appearance", 8);
  const hasAds = adsRange !== null && val("ads_spend", adsRange) !== null;
  // Ecom ads are judged on purchases; lead ads on leads.
  const adsEcom = adsRange !== null && val("ads_purchases", adsRange) !== null && !val("ads_leads", adsRange);
  const ads = adsEcom
    ? { result: "ads_purchases", resultLabel: "Purchases", table: ADS_ECOM_TABLE.filter(({ key }) => val(key, adsRange) !== null) }
    : { result: "ads_leads", resultLabel: "Leads Generated", table: ADS_TABLE };
  const hasGoogleAds = enabled.has("google_ads") && (val("gads_spend") !== null || val("gads_clicks") !== null);
  const googleCampaigns = hasGoogleAds
    ? resolver.breakdown("gads_spend", "campaign", range).map(({ bucket, value }) => {
        const f = { dimension: "campaign", value: bucket };
        return {
          name: bucket,
          spend: value,
          clicks: resolver.resolve("gads_clicks", range, f).value,
          conversions: resolver.resolve("gads_conversions", range, f).value,
          cpa: resolver.resolve("gads_cpa", range, f).value,
        };
      })
    : [];
  // Top search terms and keywords, by clicks, when those reports were uploaded.
  const googleTop = (dimension: "search_term" | "keyword") =>
    hasGoogleAds
      ? resolver
          .breakdown("gads_clicks", dimension, range)
          .slice(0, 10)
          .map(({ bucket, value }) => {
            const f = { dimension, value: bucket };
            return {
              name: bucket,
              clicks: value,
              impressions: resolver.resolve("gads_impressions", range, f).value,
              spend: resolver.resolve("gads_spend", range, f).value,
              conversions: resolver.resolve("gads_conversions", range, f).value,
            };
          })
      : [];
  // Auction insights: the account's own row first, then competitors by impression share.
  const auctionRow = (filter?: { dimension: string; value: string }) => AUCTION_KEYS.map((k) => resolver.resolve(k, range, filter).value);
  const competitorNames = hasGoogleAds ? [...new Set(AUCTION_KEYS.flatMap((k) => resolver.breakdown(k, "competitor", range).map((b) => b.bucket)))] : [];
  const googleAuction =
    hasGoogleAds && (auctionRow().some((v) => v !== null) || competitorNames.length)
      ? [
          { name: "You", you: true, values: auctionRow() },
          ...competitorNames
            .map((name) => ({ name, you: false, values: auctionRow({ dimension: "competitor", value: name }) }))
            .sort((a, b) => (b.values[0] ?? 0) - (a.values[0] ?? 0)),
        ]
      : [];
  // Who saw the ads (Google Ads demographics), shown in the Google Ads section.
  const googleDemographics = hasGoogleAds
    ? (["age", "gender"] as const)
        .map((type) => ({
          type,
          title: type === "age" ? "Ad impressions by age" : "Ad impressions by gender",
          items: snapshotsOf(snapshots, "google_ads", type).sort((a, b) => (type === "age" ? a.bucket.localeCompare(b.bucket) : b.share - a.share)),
        }))
        .filter((d) => d.items.length > 0)
    : [];
  const googleSearchTerms = googleTop("search_term");
  const googleKeywords = googleTop("keyword");
  const momKeys = compareRange ? MOM_KEYS.filter((k) => val(k) !== null && val(k, compareRange) !== null) : [];

  const trendResolver = new MetricResolver(onlyEnabledSources(trendData, enabled), { prorate: false });
  // Per channel: 12 months against the same months a year earlier, one series per measure.
  const channelTrends = Object.fromEntries(socials.map((src) => [src, buildTrends(trendResolver, channelKeys(src), months, today)])) as Partial<
    Record<SocialSource, ReturnType<typeof buildTrends>>
  >;
  // All social channels together, when there is more than one.
  const socialGrowth =
    socials.length > 1
      ? buildSocialGrowth(
          trendResolver,
          socials.map((src) => {
            const o = SOCIAL_OVERVIEW_KEYS[src];
            return { source: src, label: SOURCE_LABELS[src], keys: { followers: o.followers, netNew: o.netNew, views: o.views, interactions: o.interactions } };
          }),
          months,
          today,
        )
      : [];
  // Meta Ads by calendar month: spend (first), leads and cost per lead over 12 months.
  const adsTrends = enabled.has("meta_ads") ? buildTrends(trendResolver, ["ads_spend", "ads_leads", "ads_cpl", "ads_purchases", "ads_cost_per_purchase"], months, today) : [];
  const trends = buildTrends(trendResolver, trendKeys, months, today, (k) => {
    const def = METRICS[k];
    return def.source === "combined" ? def.label : `${SOURCE_LABELS[def.source]} ${def.label}`;
  });
  const trendGroups = [
    { id: "combined", label: "Combined", keys: trends.filter((t) => t.source === "combined").map((t) => t.key) },
    ...client.enabled_sources.map((src) => ({ id: src, label: SOURCE_LABELS[src], keys: trends.filter((t) => t.source === src).map((t) => t.key) })),
  ].filter((g) => g.keys.length > 0);
  const chartAnnotations = allAnnotations.map((a) => ({ month: monthOf(a.date), date: a.date, label: `${formatDay(a.date)}: ${a.label}` }));

  const showContent = posts.length > 0 || social.contentTypes.length > 0 || snapshots.some((s) => s.breakdown_type === "format_engagement");
  const showAudience = snapshots.some((s) => (SOCIAL_SOURCES as readonly string[]).includes(s.platform) && DEMOGRAPHICS.some((d) => d.type === s.breakdown_type));
  const showDiscovery = social.discovery.some((d) => d.activity[0] !== NOT_AVAILABLE || d.split[0] !== NOT_AVAILABLE);
  const showVideo = VIDEO_KEYS.some((k) => val(k) !== null);

  const nav = [
    { id: "summary", label: "Summary", show: true },
    // Social media terms only when the client has a social channel turned on.
    { id: "terms", label: "Key terms", show: enabledSocial.length > 0 },
    // Each social channel is its own section; "All social" combines them when there are several.
    { id: "social", label: "All social", show: socials.length > 1 },
    ...socials.map((src) => ({ id: CHANNEL_IDS[src], label: SOURCE_LABELS[src], show: true })),
    { id: "website", label: "Website", show: hasWebsite },
    { id: "store", label: "Store", show: hasStore },
    { id: "google-search", label: "Google Search", show: hasSearch },
    { id: "content", label: "Content", show: showContent },
    { id: "audience", label: "Audience", show: showAudience },
    { id: "discovery", label: "Discovery", show: showDiscovery },
    { id: "video", label: "Video", show: showVideo },
    { id: "ads", label: "Meta Ads", show: hasAds },
    { id: "google-ads", label: "Google Ads", show: hasGoogleAds },
    { id: "ecom-ads", label: "Ads to Sales", show: ecom !== null },
    { id: "mom", label: "Comparison", show: compareRange !== null && (momKeys.length > 0 || social.compareCards.length > 0) },
    { id: "trends", label: "Trends", show: trends.length > 0 },
  ].filter((n) => n.show);

  const compareTitle =
    period.compareMode === "yoy"
      ? "Year-over-Year Comparison"
      : period.compareMode === "previous" && period.month
        ? "Month-over-Month Comparison"
        : "Period Comparison";



  // Combined totals cover social media only, so they appear only when a social
  // channel has numbers, and say so in the label.
  const reachParts = socials
    .filter((s) => s !== "linkedin" && val(SOCIAL_OVERVIEW_KEYS[s].views) !== null)
    .map((s) => `${SOURCE_LABELS[s]} ${METRICS[SOCIAL_OVERVIEW_KEYS[s].views].label}`);
  const interactionParts = socials.filter((s) => val(SOCIAL_OVERVIEW_KEYS[s].interactions) !== null).map((s) => SOURCE_LABELS[s]);
  const heroTiles = [
    ...(reachParts.length ? [{ key: "total_audience_reach", label: "Social Media Reach", caption: `Social only: ${reachParts.join(" + ")}` }] : []),
    ...(interactionParts.length
      ? [{ key: "total_interactions", label: "Social Media Interactions", caption: `Social only: ${interactionParts.join(" + ")} engagement` }]
      : []),
    ...(hasWebsite ? [{ key: "ga4_engagement_rate", caption: "Website visits that engaged", label: "Website Engagement" }] : []),
    ...(hasStore && val("shop_total_sales") !== null ? [{ key: "shop_total_sales", caption: "Shopify store sales", label: "Store Sales" }] : []),
    ...(hasSearch ? [{ key: "gsc_clicks", caption: "Clicks from unpaid Google results", label: "Google Search Clicks" }] : []),
  ].slice(0, 3) as { key: string; caption: string; label?: string }[];

  // The current month against a whole previous month: say so, so lower totals are not read as a drop.
  const partialNote = partialPeriodNote(range, compareRange, { label: period.label, compareLabel: period.compareLabel, month: Boolean(period.month) }, today);
  timer.mark("Calculating the report");
  return {
    timings: timer.steps,
    partialNote,
    client,
    today,
    thisMonth,
    period,
    range,
    compareRange,
    campaigns,
    adsRange,
    ads,
    adsCompare,
    commentary,
    narratives,
    notes,
    resolver,
    val,
    mom,
    adsCmp,
    posts,
    snapshots,
    annotations,
    socials,
    social,
    channelTrends,
    socialGrowth,
    adsTrends,
    hasWebsite,
    websiteTiles,
    salesTiles,
    websiteChannels,
    websitePages,
    websiteSources,
    websiteCities,
    websiteAudience,
    hasStore,
    store,
    ecom,
    hasSearch,
    searchQueries,
    topRanked,
    topRankedBefore,
    searchPages,
    searchDevices,
    searchCountries,
    searchAppearance,
    hasAds,
    hasGoogleAds,
    googleCampaigns,
    googleSearchTerms,
    googleAuction,
    googleDemographics,
    googleKeywords,
    momKeys,
    months,
    trends,
    trendGroups,
    chartAnnotations,
    show: { terms: enabledSocial.length > 0, content: showContent, audience: showAudience, discovery: showDiscovery, video: showVideo },
    nav,
    compareTitle,
    heroTiles,
  };
}

export type Report = Awaited<ReturnType<typeof loadReport>>;
