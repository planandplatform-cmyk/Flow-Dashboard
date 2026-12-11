/**
 * Screenshot ingestion: what Claude should look for on each platform's
 * analytics screens, the shape of its answer, and how a reviewed answer
 * becomes the same batch every other upload produces.
 *
 * Pure module (no API calls), so the rules are unit tested. The Claude call
 * lives in screenshot-reader.ts.
 */
import { z } from "zod";
import { canBeNegative, METRICS } from "@/lib/metrics/config";
import { SOURCE_LABELS, type DataSource } from "@/lib/metrics/types";
import { BatchBuilder } from "./batch";
import { num, parseDate } from "./cells";
import type { BreakdownType, ParseResult, Period } from "./types";

export const SCREENSHOT_PLATFORMS = ["ga4", "meta_facebook", "meta_instagram", "meta_ads", "google_ads", "linkedin", "tiktok", "shopify"] as const;
export type ScreenshotPlatform = (typeof SCREENSHOT_PLATFORMS)[number];

/** Files per batch. Claude reads up to 20 images at full detail, and PDFs up to about 100 pages. */
export const MAX_SCREENSHOTS = 20;
/** Per file. Files go straight from the browser to Storage, so the app server's request limit does not apply. */
export const MAX_FILE_BYTES = 25_000_000;
// Demo mode (no Supabase) sends files through the server, which caps requests at ~4.5 MB.
export const MAX_SCREENSHOT_BYTES = 3_500_000;
export const MAX_SCREENSHOTS_TOTAL_BYTES = 4_000_000;
export const SCREENSHOT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"] as const;

/**
 * Metrics Claude may report per platform, with the labels each platform
 * shows on screen. LinkedIn shows interactions as separate counts, so those
 * come back as components and are added up here (never by the model).
 */
const LABELS: Record<ScreenshotPlatform, Record<string, string[]>> = {
  ga4: {
    ga4_sessions: ["Sessions"],
    ga4_engaged_sessions: ["Engaged sessions"],
    ga4_key_events: ["Key events", "Conversions (older reports)"],
    ga4_users: ["Total users", "Users", "Active users (only if total users is not shown)"],
    ga4_page_views: ["Views", "Page views", "Screen page views"],
  },
  meta_facebook: {
    fb_views: ["Views", "Impressions (older screens)"],
    fb_reach: ["Reach", "Viewers", "Accounts reached"],
    fb_interactions: ["Content interactions", "Interactions", "Engagements", "Post engagements"],
    fb_reactions: ["Reactions"],
    fb_page_visits: ["Facebook visits", "Page visits", "Visits"],
    fb_net_new_followers: ["Net follows", "Follows minus unfollows", "Follows (only if no net figure is shown)"],
    fb_followers: ["Followers", "Total followers", "Page followers"],
    fb_reels_views: ["Reels views", "Reels plays", "Reels total views"],
    fb_3s_views: ["3-second views"],
    fb_1min_views: ["1-minute views"],
    fb_watch_time: ["Watch time (report in minutes: 4h 58m is 298)"],
    fb_reels_interactions: ["Reels interactions", "Reels engagement"],
  },
  meta_instagram: {
    ig_views: ["Views", "Impressions (older screens)"],
    ig_reach: ["Accounts reached", "Reach"],
    ig_interactions: ["Interactions", "Content interactions", "Accounts engaged is NOT this"],
    ig_profile_visits: ["Profile visits", "Profile activity: visits"],
    ig_net_new_followers: ["Net followers", "Follows minus unfollows", "Follows (only if no net figure is shown)"],
    ig_followers: ["Followers", "Total followers"],
    ig_viewers: ["Viewers"],
    ig_reels_views: ["Reels views", "Views from Reels", "Reels under Views by content type"],
    ig_post_views: ["Post views", "Views from posts", "Posts under Views by content type"],
    ig_story_views: ["Stories under Views by content type", "Story views"],
    ig_live_views: ["Live videos under Views by content type"],
    ig_reels_interactions: ["Reels interactions", "Reels under Interactions by content type"],
    ig_post_interactions: ["Posts under Interactions by content type"],
    ig_story_interactions: ["Stories under Interactions by content type"],
    ig_live_interactions: ["Live videos under Interactions by content type"],
    ig_bio_link_taps: ["Bio link taps", "External link taps"],
    ig_address_taps: ["Business address taps"],
  },
  meta_ads: {
    ads_spend: ["Amount spent"],
    ads_reach: ["Reach"],
    ads_impressions: ["Impressions"],
    ads_clicks: ["Link clicks", "Clicks (all) if no link clicks are shown"],
    ads_leads: ["Leads", "Results (only when the result type is leads)"],
  },
  google_ads: {
    gads_spend: ["Cost", "Spend"],
    gads_impressions: ["Impr.", "Impressions"],
    gads_clicks: ["Clicks"],
    gads_conversions: ["Conversions", "Conv."],
    gads_conversion_value: ["Conv. value", "Conversion value"],
  },
  linkedin: {
    li_impressions: ["Impressions"],
    li_followers: ["Total followers", "Followers"],
    li_net_new_followers: ["New followers"],
    li_page_views: ["Page views", "Total page views"],
    li_reactions: ["Reactions"],
    li_comments: ["Comments"],
    li_reposts: ["Reposts", "Shares"],
    li_clicks: ["Clicks"],
    li_unique_visitors: ["Unique visitors"],
    li_button_clicks: ["Custom button clicks"],
  },
  tiktok: {
    tt_views: ["Post views", "Video views", "Views"],
    tt_profile_views: ["Profile views"],
    tt_likes: ["Likes"],
    tt_comments: ["Comments"],
    tt_shares: ["Shares"],
    tt_followers: ["Total followers", "Followers"],
    tt_net_new_followers: ["Net followers", "Follower growth (net)", "New followers (only if no net figure is shown)"],
  },
  shopify: {
    shop_total_sales: ["Total sales"],
    shop_gross_sales: ["Gross sales"],
    shop_discounts: ["Discounts (report as a positive number: -$1,042 is 1042)"],
    shop_net_sales: ["Net sales"],
    shop_shipping: ["Shipping charges", "Shipping"],
    shop_taxes: ["Taxes"],
    shop_orders: ["Orders", "Total orders"],
    shop_sessions: ["Sessions", "Online store sessions"],
    shop_visitors: ["Online store visitors", "Visitors"],
    shop_cart_sessions: ["Sessions with cart additions", "Added to cart (the session count, not the percent)"],
    shop_checkout_sessions: ["Sessions that reached checkout", "Reached checkout (the session count, not the percent)"],
    shop_completed_checkouts: ["Sessions that completed checkout", "Completed checkout (the session count, not the percent)"],
    shop_new_customers: ["First-time customers", "New customers"],
    shop_customers: ["Customers", "Total customers"],
    shop_returning_customers: ["Returning customers (the count, not the rate)"],
  },
};

/**
 * Platforms that show interactions as separate counts: the parts are read on
 * their own and added up here (never by the model).
 */
const COMPONENTS: Partial<Record<ScreenshotPlatform, { total: string; parts: string[] }>> = {
  linkedin: { total: "li_interactions", parts: ["li_reactions", "li_comments", "li_reposts", "li_clicks"] },
  tiktok: { total: "tt_interactions", parts: ["tt_likes", "tt_comments", "tt_shares"] },
};
const COMPONENT_KEYS = new Set(Object.values(COMPONENTS).flatMap((c) => c.parts));

/**
 * Breakdown cards with amounts or counts per row (Shopify's "Total sales by
 * referrer", "Sessions by social referrer"...), and their names on screen.
 */
export const TABLE_DIMENSIONS = {
  marketing_channel: "Marketing channel",
  referrer: "Referrer",
  social_referrer: "Social referrer",
  channel: "Sales channel",
  pos_location: "POS location",
  landing_page: "Landing page",
  device: "Device",
  city: "City",
  country: "Country",
  product: "Product",
} as const;
export type TableDimension = keyof typeof TABLE_DIMENSIONS;
const TABLE_PLATFORMS = new Set<string>(["shopify"]);

export const SCREENSHOT_BREAKDOWNS: BreakdownType[] = [
  "age", "gender", "country", "city", "language", "discovery_surface", "follower_status",
  "follower_status_engagement", "format_engagement", "format_views", "job_function", "seniority", "industry", "company_size",
];
const PERIOD_BREAKDOWNS = new Set<BreakdownType>(["discovery_surface", "follower_status", "follower_status_engagement", "format_engagement", "format_views"]);

/** LinkedIn competitor tables and the metric each is stored as. */
export const COMPETITOR_METRICS = ["followers", "new_followers", "posts", "engagements"] as const;
export type CompetitorMetric = (typeof COMPETITOR_METRICS)[number];
export const COMPETITOR_LABELS: Record<CompetitorMetric, string> = {
  followers: "Total followers",
  new_followers: "New followers",
  posts: "Posts",
  engagements: "Engagements",
};

export interface CompetitorRow {
  company: string;
  own: boolean;
  metric: CompetitorMetric;
  value: number;
  /** Percent as shown (6.3 for +6.3%), or null. */
  change: number | null;
}

export function metricKeysFor(platform: ScreenshotPlatform): string[] {
  return Object.keys(LABELS[platform]);
}

export function labelFor(key: string): string {
  if (COMPONENT_KEYS.has(key)) return key.replace(/^(li|tt)_/, "").replace(/^\w/, (c) => c.toUpperCase());
  return METRICS[key]?.label ?? key;
}

/** Plain-text guide for the prompt: one line per metric. */
export function metricGuide(platform: ScreenshotPlatform): string {
  return Object.entries(LABELS[platform])
    .map(([key, labels]) => `- ${key}: ${labels.join(" / ")}${METRICS[key] ? ` (${METRICS[key].definition})` : ""}`)
    .join("\n");
}

// ---------------------------------------------------------------------------
// The model's answer
// ---------------------------------------------------------------------------

export function extractionSchema(platform: ScreenshotPlatform) {
  const keys = metricKeysFor(platform) as [string, ...string[]];
  return z.object({
    is_analytics_screenshot: z.boolean().describe("False if no screenshot or PDF page is an analytics report for this platform."),
    platform_seen: z.enum(["google_analytics", "facebook", "instagram", "meta_ads", "google_ads", "linkedin", "tiktok", "shopify", "other", "unclear"]),
    date_range: z
      .object({
        start: z.string().describe("YYYY-MM-DD"),
        end: z.string().describe("YYYY-MM-DD"),
        label: z.string().describe("The date text exactly as shown, e.g. 'Jul 1 - Jul 31, 2026' or 'Last 28 days'"),
      })
      .nullable()
      .describe("Null when no concrete dates are visible."),
    metrics: z.array(
      z.object({
        key: z.enum(keys),
        value: z.number().describe("The number shown, fully written out (21.2K becomes 21200)."),
        value_text: z.string().describe("The number exactly as printed on screen, e.g. '21,239' or '21.2K' or '$719.19'"),
        label_seen: z.string().describe("The label printed next to the number"),
        image_index: z.number().describe("1-based position of the screenshot or PDF it came from"),
        confidence: z.enum(["high", "medium", "low"]),
      }),
    ),
    table_rows: z
      .array(
        z.object({
          key: z.enum(keys),
          dimension: z.enum(Object.keys(TABLE_DIMENSIONS) as [TableDimension, ...TableDimension[]]),
          bucket: z.string().describe("Row label exactly as shown, e.g. 'Direct · None · Dallas', 'instagram', 'Meta Ads'"),
          value: z.number().describe("This period's number for the row, fully written out. Ignore the comparison value shown under or beside it."),
          value_text: z.string(),
          image_index: z.number(),
          confidence: z.enum(["high", "medium", "low"]),
        }),
      )
      .describe(
        "Shopify only: every row of breakdown cards that show amounts or counts (Performance by marketing channel and Total sales by referrer as shop_total_sales; Sessions by referrer and Sessions by social referrer as shop_sessions; Total sales by POS location as shop_total_sales with pos_location). Empty for other platforms.",
      ),
    breakdowns: z.array(
      z.object({
        type: z.enum(SCREENSHOT_BREAKDOWNS as [BreakdownType, ...BreakdownType[]]),
        bucket: z.string().describe("Category label as shown, e.g. '25-34', 'Women', 'United States', 'Reels'"),
        percent: z.number().describe("Share in percent, 0 to 100, as shown"),
        image_index: z.number(),
        confidence: z.enum(["high", "medium", "low"]),
      }),
    ),
    competitors: z
      .array(
        z.object({
          company: z.string().describe("Company name exactly as shown"),
          is_your_page: z.boolean().describe("True for the row labeled 'Your Page'"),
          metric: z.enum(COMPETITOR_METRICS),
          value: z.number(),
          value_text: z.string(),
          change_percent: z.number().nullable().describe("The percent change shown under the value, e.g. 6.3 or -100; null if none shown"),
          image_index: z.number(),
          confidence: z.enum(["high", "medium", "low"]),
        }),
      )
      .describe(
        "LinkedIn Competitors analytics only (Total followers, New followers, Total post metrics, Total engagement metrics tables). Empty for anything else.",
      ),
    campaign_name: z.string().nullable().describe("Meta Ads only: the campaign name when the screen shows a single campaign."),
    notes: z.array(z.string()).describe("Anything a reviewer should know: unreadable areas, partial screens, comparison periods ignored."),
  });
}

export type Extraction = z.infer<ReturnType<typeof extractionSchema>>;

// ---------------------------------------------------------------------------
// Reviewed values -> batch
// ---------------------------------------------------------------------------

/** What the reviewer confirms on screen; also what the commit action receives. */
export interface ReviewedScreenshotData {
  platform: ScreenshotPlatform;
  period: Period;
  campaignName: string | null;
  /** With dimension and bucket, a row of a breakdown table (sessions by channel...). */
  metrics: { key: string; value: number; dimension?: string; bucket?: string }[];
  breakdowns: { type: BreakdownType; bucket: string; percent: number }[];
  competitors?: CompetitorRow[];
}

export interface CompetitorReviewItem extends CompetitorRow {
  valueText: string;
  imageIndex: number;
  confidence: "high" | "medium" | "low";
}

export interface ReviewItem {
  key: string;
  label: string;
  value: number;
  valueText: string;
  labelSeen: string;
  imageIndex: number;
  confidence: "high" | "medium" | "low";
  note: string | null;
}

export interface TableReviewItem {
  key: string;
  dimension: TableDimension;
  bucket: string;
  value: number;
  valueText: string;
  imageIndex: number;
  confidence: "high" | "medium" | "low";
}

export interface BreakdownReviewItem {
  type: BreakdownType;
  bucket: string;
  percent: number;
  imageIndex: number;
  confidence: "high" | "medium" | "low";
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validate reviewed values and build the batch. Used by the preview (on the
 * model's reading) and again on save (on what the reviewer confirmed), so
 * nothing reaches the database without passing the same rules.
 */
export function buildScreenshotResult(data: ReviewedScreenshotData): ParseResult {
  const b = new BatchBuilder();
  const parser = { id: "screenshot", label: "Screenshot read by AI" };
  const { platform, period } = data;

  if (!SCREENSHOT_PLATFORMS.includes(platform)) {
    b.error("Choose Google Analytics, Facebook, Instagram, Meta Ads, Google Ads or LinkedIn.");
    return b.finalize(parser);
  }
  if (!ISO.test(period.start) || !ISO.test(period.end) || period.end < period.start) {
    b.error("Enter the date range the numbers cover (start and end date).");
    return b.finalize(parser);
  }

  const allowed = new Set(metricKeysFor(platform));
  const values = new Map<string, number>();
  for (const m of data.metrics.filter((x) => x.dimension)) {
    const bucket = (m.bucket ?? "").trim().slice(0, 200);
    if (!allowed.has(m.key) || !(METRICS[m.key]?.dimensions ?? []).includes(m.dimension!) || !bucket) {
      b.error(`${labelFor(m.key)} by ${m.dimension}: check the row "${bucket || "(blank)"}".`);
      continue;
    }
    if (!Number.isFinite(m.value) || m.value < 0) {
      b.error(`${labelFor(m.key)} for ${bucket}: enter a number.`);
      continue;
    }
    b.period(platform, m.key, period.start, period.end, m.value, m.dimension!, bucket);
    b.rowsRead++;
  }
  for (const m of data.metrics.filter((x) => !x.dimension)) {
    if (!allowed.has(m.key)) {
      b.error(`"${m.key}" is not a ${platform} metric.`);
      continue;
    }
    if (!Number.isFinite(m.value)) {
      b.error(`${labelFor(m.key)}: enter a number.`);
      continue;
    }
    if (m.value < 0 && !canBeNegative(m.key)) {
      b.error(`${labelFor(m.key)} cannot be negative.`);
      continue;
    }
    if (values.has(m.key) && values.get(m.key) !== m.value) {
      b.error(`${labelFor(m.key)} appears twice with different values. Keep only one.`);
      continue;
    }
    values.set(m.key, m.value);
  }

  // Interactions = the separate counts added up (LinkedIn: clicks, reactions,
  // comments, reposts; TikTok: likes, comments, shares).
  const parts = COMPONENTS[platform];
  if (parts) {
    const found = parts.parts.filter((k) => values.has(k));
    for (const k of found) values.delete(k);
    if (found.length) {
      const sum = found.reduce((s, k) => s + (data.metrics.find((m) => m.key === k)?.value ?? 0), 0);
      values.set(parts.total, sum);
      if (found.length < parts.parts.length) {
        const missing = parts.parts.filter((k) => !found.includes(k)).map(labelFor);
        b.warn(`${SOURCE_LABELS[platform]} interactions only include what was on screen; missing: ${missing.join(", ")}.`);
      }
    }
  }

  const source: DataSource = platform;
  let campaignId: string | null = null;
  if (platform === "meta_ads" && values.size) {
    const name = data.campaignName?.trim() || "Meta Ads (from screenshot)";
    campaignId = `name:${slug(name)}`;
    b.campaign({ source: "meta_ads", external_campaign_id: campaignId, name, objective: null, status: null, start_date: period.start, end_date: period.end });
  }

  for (const [key, value] of values) {
    const def = METRICS[key];
    // Follower counts are a reading on the last day; everything else is a total for the range.
    if (def.aggregation.type === "last") b.daily(source, key, period.end, value);
    else {
      b.period(source, key, period.start, period.end, value);
      if (campaignId) b.period(source, key, period.start, period.end, value, "campaign", campaignId);
    }
    b.rowsRead++;
  }

  for (const c of data.competitors ?? []) {
    const company = c.company.trim().slice(0, 120);
    if (platform !== "linkedin") {
      b.error("Competitor comparisons can only be saved for LinkedIn.");
      break;
    }
    if (!company || !COMPETITOR_METRICS.includes(c.metric) || !Number.isFinite(c.value) || c.value < 0) {
      b.error(`${company || "A competitor row"}: check the company name and value.`);
      continue;
    }
    const key = `li_comp_${c.metric}`;
    const dim = c.own ? "own_page" : "competitor";
    b.period(source, key, period.start, period.end, c.value, dim, company);
    if (c.change !== null && Number.isFinite(c.change)) b.period(source, `${key}_change`, period.start, period.end, c.change / 100, dim, company);
    b.rowsRead++;
  }

  if (data.breakdowns.length) {
    if (platform === "meta_ads") {
      b.warn("Audience breakdowns from ad screenshots are not stored; enter organic audience data on Facebook or Instagram.");
    } else {
      const seen = new Set<string>();
      for (const br of data.breakdowns) {
        const bucket = br.bucket.trim();
        const k = `${br.type}|${bucket.toLowerCase()}`;
        if (!bucket || seen.has(k)) continue;
        seen.add(k);
        if (!(br.percent >= 0 && br.percent <= 100)) {
          b.error(`${bucket}: the percentage must be between 0 and 100.`);
          continue;
        }
        b.snapshot({
          platform: source,
          snapshot_date: period.end,
          period_start: PERIOD_BREAKDOWNS.has(br.type) ? period.start : null,
          breakdown_type: br.type,
          bucket,
          share: br.percent / 100,
        });
        b.rowsRead++;
      }
    }
  }

  return b.finalize(parser);
}

/**
 * Turn the model's reading into review items plus warnings. The value shown
 * on screen is re-parsed independently; abbreviated numbers (21.2K) are
 * flagged because the exact figure is not visible.
 */
export function reviewExtraction(
  extraction: Extraction,
  platform: ScreenshotPlatform,
  entered: Period | undefined,
): {
  period: Period | null;
  items: ReviewItem[];
  breakdowns: BreakdownReviewItem[];
  tableRows: TableReviewItem[];
  competitors: CompetitorReviewItem[];
  campaignName: string | null;
  warnings: string[];
  errors: string[];
} {
  const warnings: string[] = [];
  const errors: string[] = [];

  if (!extraction.is_analytics_screenshot) {
    errors.push("These do not look like analytics reports for the chosen platform.");
  }
  const expected = { ga4: "google_analytics", meta_facebook: "facebook", meta_instagram: "instagram", meta_ads: "meta_ads", google_ads: "google_ads", linkedin: "linkedin", tiktok: "tiktok", shopify: "shopify" }[platform];
  if (extraction.platform_seen !== expected && extraction.platform_seen !== "unclear") {
    warnings.push(`These look like ${extraction.platform_seen.replace("_", " ")}, not the platform you chose. Check before saving.`);
  }

  let period: Period | null = null;
  const seen = extraction.date_range;
  const seenStart = parseDate(seen?.start);
  const seenEnd = parseDate(seen?.end);
  if (seenStart && seenEnd && seenEnd >= seenStart) {
    period = { start: seenStart, end: seenEnd };
    if (entered && (entered.start !== seenStart || entered.end !== seenEnd)) {
      warnings.push(`The files show "${seen!.label}"; that range was used instead of the dates you entered.`);
    }
  } else if (entered) {
    period = entered;
    if (seen?.label) warnings.push(`The files show "${seen.label}" without exact dates; using the dates you entered.`);
  } else {
    errors.push(
      seen?.label
        ? `The files show "${seen.label}" but not exact dates. Enter the start and end date and read them again, or set the dates below.`
        : "No dates are visible in the files. Enter the start and end date below.",
    );
  }

  // Shopify prints discounts as negative amounts; they are stored as positive.
  const metrics = extraction.metrics.map((m) => (m.key === "shop_discounts" ? { ...m, value: Math.abs(m.value) } : m));
  const items: ReviewItem[] = metrics.map((m) => {
    // Durations ("4h 58m") are converted to minutes by the model; the K/M and
    // on-screen checks below are for counts only.
    const isDuration = METRICS[m.key]?.format === "duration";
    const abbreviated = !isDuration && /\d\s*[km]\b/i.test(m.value_text);
    const read = abbreviated || isDuration ? null : num(m.value_text);
    const shown = read !== null && m.key === "shop_discounts" ? Math.abs(read) : read;
    let value = m.value;
    let note: string | null = null;
    if (abbreviated) note = `Shown rounded as ${m.value_text}. Use the exact number from the platform if you have it.`;
    else if (shown !== null && Math.abs(shown - m.value) > Math.max(0.01, Math.abs(shown) * 0.001)) {
      value = shown;
      note = `Read as ${m.value}, but the screen shows ${m.value_text}; using ${shown}.`;
    }
    return {
      key: m.key,
      label: labelFor(m.key),
      value,
      valueText: m.value_text,
      labelSeen: m.label_seen,
      imageIndex: m.image_index,
      confidence: abbreviated && m.confidence === "high" ? "medium" : m.confidence,
      note,
    };
  });

  const low = items.filter((i) => i.confidence === "low").map((i) => i.label);
  if (low.length) warnings.push(`Low confidence readings: ${low.join(", ")}. Check them against the original.`);
  if (items.some((i) => /rounded/.test(i.note ?? ""))) warnings.push("Some numbers are rounded on screen (K or M). Replace them with exact figures where you can.");
  for (const n of extraction.notes) warnings.push(n);

  return {
    period,
    items,
    breakdowns: extraction.breakdowns.map((b) => ({ type: b.type, bucket: b.bucket, percent: b.percent, imageIndex: b.image_index, confidence: b.confidence })),
    tableRows: (TABLE_PLATFORMS.has(platform) ? extraction.table_rows ?? [] : [])
      .filter((t) => (METRICS[t.key]?.dimensions ?? []).includes(t.dimension) && t.bucket.trim())
      .map((t) => {
        // Prefer the number printed on screen when the model's figure disagrees.
        const shown = /\d\s*[km]\b/i.test(t.value_text) ? null : num(t.value_text);
        return {
          key: t.key,
          dimension: t.dimension,
          bucket: t.bucket.trim(),
          value: shown ?? t.value,
          valueText: t.value_text,
          imageIndex: t.image_index,
          confidence: t.confidence,
        };
      }),
    competitors: (platform === "linkedin" ? extraction.competitors : []).map((c) => ({
      company: c.company,
      own: c.is_your_page,
      metric: c.metric,
      value: c.value,
      change: c.change_percent,
      valueText: c.value_text,
      imageIndex: c.image_index,
      confidence: c.confidence,
    })),
    campaignName: extraction.campaign_name,
    warnings,
    errors,
  };
}
