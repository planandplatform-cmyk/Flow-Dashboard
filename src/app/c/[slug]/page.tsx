import type { Metadata } from "next";
import { ChannelTrendChart, SocialGrowthChart } from "@/components/channel-charts";
import Link from "next/link";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { InfoTip, MetricLabel } from "@/components/info-tip";
import { BigDelta, KpiTile } from "@/components/kpi";
import { PdfMenu } from "@/components/pdf-menu";
import { PeriodPicker } from "@/components/period-picker";
import { PortalHeader } from "@/components/portal-header";
import { BarList, CompetitorTable, PlatformChip } from "@/components/social";
import { ReportSkeleton } from "@/components/skeleton";
import { Card, DataTable, Prose, Section, ShareBars } from "@/components/section";
import { TrendCharts } from "@/components/trend-charts";
import { getClientBySlug, getViewer, isFfm } from "@/lib/data/portal";
import { createTimer } from "@/lib/timing";
import { addMonths, daysBetween, formatDay, formatMonth, formatRange, monthsBetween } from "@/lib/dates";
import { METRICS, SOCIAL_OVERVIEW_KEYS } from "@/lib/metrics/config";
import { formatMetric } from "@/lib/metrics/format";
import { GLOSSARY } from "@/lib/metrics/glossary";
import { SOCIAL_SOURCES, SOURCE_LABELS, type DataSource } from "@/lib/metrics/types";
import { AUCTION_KEYS, CHANNEL_IDS, TOP_POSITION, AUCTION_LABELS, DEMOGRAPHICS, GOOGLE_ADS_TABLE, FORMAT_LABELS, loadReport, snapshotsOf, VIDEO_KEYS, videoLabel, WEBSITE_COLUMNS, STORE_COLUMNS, FUNNEL_LABELS, ECOM_LABELS } from "@/lib/report/load";
import { describeRange, periodQuery } from "@/lib/report/period";

export const metadata: Metadata = { title: "Performance Report" };

export default function ClientReportPage(props: PageProps<"/c/[slug]">) {
  return (
    <Suspense fallback={<ReportSkeleton />}>
      <ClientReport {...props} />
    </Suspense>
  );
}

async function ClientReport(props: PageProps<"/c/[slug]">) {
  const [{ slug }, search] = await Promise.all([props.params, props.searchParams]);

  const timer = createTimer();
  const viewer = await timer.time("Sign-in check", getViewer());
  if (!viewer) redirect("/login");
  // RLS returns nothing for clients the viewer cannot access, so this 404s.
  const client = await timer.time("Client", getClientBySlug(slug));
  if (!client) notFound();

  // "Today" decides the preset ranges, so the report always renders per request.
  await connection();
  const report = await loadReport(client, search, { timer });
  const totalMs = timer.total();
  const showTiming = search.timing === "1" && isFfm(viewer.role);
  const {
    today,
    thisMonth,
    period,
    range,
    compareRange,
    campaigns,
    adsRange,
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
    ads,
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
    nav,
    compareTitle,
    heroTiles,
  } = report;
  const { content: showContent, audience: showAudience, discovery: showDiscovery, video: showVideo } = report.show;

  let n = 0;
  const next = () => ++n;


  const pickerMonths = monthsBetween(addMonths(thisMonth, -35), thisMonth)
    .reverse()
    .map((m) => [m, formatMonth(m)] as [string, string]);

  return (
    <>
      <PortalHeader client={client} viewer={viewer} />

      <main className="mx-auto max-w-6xl space-y-16 px-4 pb-24 pt-8 sm:px-6">
        {showTiming && (
          <div className="rounded-xl border border-line bg-surface p-4 font-mono text-xs text-fg-secondary">
            <p className="mb-2 font-sans text-sm font-semibold text-fg">Load time: {totalMs.toLocaleString("en-US")} ms (server)</p>
            <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
              {report.timings.map((t, i) => (
                <li key={i} className="flex justify-between gap-3">
                  <span>{t.label}</span>
                  <span className={t.ms > 1000 ? "text-negative" : t.ms > 300 ? "text-fg" : ""}>{t.ms.toLocaleString("en-US")} ms</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 font-sans text-fg-muted">Only Flow Forward Media staff see this. Steps in the middle run at the same time, so they overlap.</p>
          </div>
        )}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-fg-muted">Reporting period</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{period.label}</h1>
            <p className="mt-1 text-sm text-fg-secondary">
              {period.label === describeRange(range) ? "" : `${describeRange(range)} · `}
              {period.compareLabel ? `Compared with ${period.compareLabel}` : "No comparison"}
            </p>
            {report.partialNote && (
              <p className="mt-3 max-w-2xl rounded-lg border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-fg-secondary" role="note">
                <span className="font-semibold text-fg">{period.month ? "Month in progress. " : "Still in progress. "}</span>
                {report.partialNote}
              </p>
            )}
          </div>
          <div className="flex items-stretch gap-2">
            <PeriodPicker
              preset={period.preset}
              range={range}
              label={period.label}
              rangeLabel={describeRange(range)}
              compareMode={period.compareMode}
              compareRange={compareRange}
              compareLabel={period.compareLabel}
              months={pickerMonths}
              prevMonth={period.month ? addMonths(period.month, -1) : null}
              nextMonth={period.month && period.month < thisMonth ? addMonths(period.month, 1) : null}
            />
            <PdfMenu
              href={`/c/${client.slug}/pdf?${periodQuery({ preset: period.preset, range, compareMode: period.compareMode, compareRange })}`}
              note={commentary?.status === "draft" ? "Draft commentary is left out of the PDF until it is published." : null}
            />
          </div>
        </div>

        <nav
          aria-label="Report sections"
          className="sticky top-16 z-30 -mx-4 -my-10 border-b border-line bg-page/90 px-4 backdrop-blur sm:mx-0 sm:px-0"
        >
          <ul className="-mb-px flex gap-1 overflow-x-auto py-2 text-sm [scrollbar-width:none]">
            {nav.map((n) => (
              <li key={n.id} className="shrink-0">
                <a href={`#${n.id}`} className="block rounded-md px-3 py-1.5 text-fg-secondary transition hover:bg-raised hover:text-fg">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {period.notice && (
          <p className="rounded-lg border border-line bg-raised p-3 text-sm text-fg-secondary" role="status">
            {period.notice}
          </p>
        )}

        {commentary?.status === "draft" && isFfm(viewer.role) && (
          <p className="rounded-lg border border-line-focus bg-teal-950 p-3 text-sm text-teal-100">
            This month&apos;s commentary is a draft. Clients will not see it until it is published.
          </p>
        )}

        {/* 1. Executive summary */}
        <Section id="summary" number={next()} title="Executive Summary">
          <div className="relative overflow-hidden rounded-2xl border border-line-focus bg-gradient-to-br from-teal-900 via-teal-950 to-page p-6 sm:p-10">
            <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-teal/10 blur-3xl" />
            <h3 className="relative text-2xl font-semibold leading-tight tracking-tight sm:text-4xl">
              {commentary?.headline ?? `${client.name} performance for ${describeRange(range)}`}
            </h3>
            <div className="relative mt-6 max-w-3xl text-sm leading-relaxed text-teal-100 sm:text-base">
              {commentary?.summary ? (
                <Prose text={commentary.summary} />
              ) : period.month ? (
                <p>Flow Forward Media&apos;s summary for this month is on its way.</p>
              ) : (
                <p>Flow Forward Media writes a summary for each calendar month. Choose a single month to read it.</p>
              )}
            </div>
          </div>
          {heroTiles.length > 0 && (
            <div className={`mt-6 grid grid-cols-1 gap-4 ${heroTiles.length === 3 ? "sm:grid-cols-3" : heroTiles.length === 2 ? "sm:grid-cols-2" : ""}`}>
              {heroTiles.map((t) => (
                <KpiTile key={t.key} size="lg" metricKey={t.key} label={t.label} value={val(t.key)} comparison={mom(t.key)} caption={t.caption} />
              ))}
            </div>
          )}
          {annotations.length > 0 && (
            <ul className="mt-6 space-y-2">
              {annotations.map((a) => (
                <li key={a.date + a.label} className="flex gap-3 text-sm">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal" aria-hidden />
                  <span>
                    <span className="font-medium text-fg">{formatDay(a.date)}:</span>{" "}
                    <span className="text-fg-secondary">{a.label}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {/* 2. Key terms (social clients only) */}
        {report.show.terms && (
          <Section id="terms" number={next()} title="Understanding Key Social Media Terms">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {GLOSSARY.map((g) => (
                <Card key={g.id} className="p-4">
                  <p className="font-semibold text-teal">{g.term}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-fg-secondary">{g.definition}</p>
                </Card>
              ))}
            </div>
          </Section>
        )}

        {/* 3. All social channels together (only when there are several) */}
        {socials.length > 1 && (
          <Section
            id="social"
            number={next()}
            title="All Social Channels"
            intro="Each platform keeps its own metric names and the dates it supplied. Only measures with the same name are combined."
          >
            <DataTable
              caption="Social media performance by platform"
              columns={[
                { label: "Platform" },
                { label: "Source period" },
                { label: <MetricLabel metricKey="total_followers" label="Ending Audience" /> },
                { label: <MetricLabel metricKey="total_net_new_followers" label="Net New Followers" /> },
                { label: <MetricLabel metricKey="total_audience_reach" label="Visibility" /> },
                { label: <MetricLabel metricKey="total_interactions" label="Engagement" /> },
                { label: "Posts Published" },
              ]}
              rows={social.overview.map((o) => [
                <span key={o.source} className="font-medium text-fg">{o.label}</span>,
                o.period,
                o.audience,
                o.netNew,
                o.visibility,
                o.engagement,
                o.posts,
              ])}
              footer={
                social.combined
                  ? ["Combined", social.combined.note, "", "", social.combined.views, social.combined.interactions, ""]
                  : undefined
              }
            />
            {socialGrowth.length > 0 && (
              <div className="mt-6">
                <SocialGrowthChart metrics={socialGrowth} colors={Object.fromEntries(social.platforms.map((p) => [p.source, p.color]))} />
              </div>
            )}
            {social.visibilityBars.length > 1 && (
              <Card className="mt-6 p-5">
                <h3 className="mb-4 text-sm font-medium uppercase tracking-wider text-fg-secondary">Supplied visibility measures by platform</h3>
                <BarList bars={social.visibilityBars} />
                {social.visibilityNote && <p className="mt-4 text-xs text-fg-muted">{social.visibilityNote}</p>}
              </Card>
            )}
          </Section>
        )}

        {/* 4. One section per social channel */}
        {social.platforms.map((p) => (
          <Section key={p.source} id={CHANNEL_IDS[p.source]} number={next()} title={`${p.label} Performance`}>
            <Card className="border-l-4 border-l-teal p-5 sm:p-6">
              <PlatformChip source={p.source} label={p.label} />
              <h3 className="mt-3 text-xl font-semibold tracking-tight sm:text-2xl">{p.headline}</h3>
              {p.body && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-fg-secondary sm:text-base">{p.body}</p>}
              {p.sourcePeriod && <p className="mt-2 text-xs text-fg-muted">Platform totals for {p.sourcePeriod}, as supplied.</p>}
              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {p.tiles.map((t) => (
                  <KpiTile key={t.key} metricKey={t.key} value={t.numeric} comparison={t.comparison} caption={t.caption ?? undefined} />
                ))}
              </div>
              {p.missingNote && <p className="mt-4 text-xs text-fg-muted">{p.missingNote}</p>}
            </Card>
            {(channelTrends[p.source]?.length ?? 0) > 0 && (
              <div className="mt-6">
                <ChannelTrendChart series={channelTrends[p.source]!} color={p.color} channel={p.label} />
              </div>
            )}
            {p.source === "linkedin" && social.competitors && (
              <div className="mt-8">
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <h3 className="text-lg font-semibold">Competitor comparison</h3>
                  <span className="text-xs text-fg-muted">As shown by LinkedIn for {social.competitors.period}</span>
                </div>
                <CompetitorTable table={social.competitors} />
              </div>
            )}
          </Section>
        ))}

        {/* Website */}
        {hasWebsite && (
          <Section id="website" number={next()} title="Website Performance" intro={narratives.ga4?.body}>
            <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${websiteTiles.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
              {websiteTiles.map((k) => (
                <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
              ))}
            </div>
            {salesTiles.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Online sales</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {salesTiles.map((k) => (
                    <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
                  ))}
                </div>
              </div>
            )}
            {/* Side by side while the tables are narrow; stacked once time and sales columns are added. */}
            <div className={`mt-6 grid grid-cols-1 gap-6 ${websiteChannels.keys.length > 4 ? "" : "lg:grid-cols-2"}`}>
              {(
                [
                  ["Sessions by channel", "Channel", websiteChannels],
                  ["Views by page", "Page", websitePages],
                ] as const
              ).map(([title, first, table]) => (
                <div key={title}>
                  <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">{title}</h3>
                  <DataTable
                    caption={title}
                    columns={[
                      { label: first },
                      ...table.keys.map((k) => ({ label: <MetricLabel metricKey={k} label={WEBSITE_COLUMNS[k]} />, align: "right" as const })),
                    ]}
                    rows={table.rows.map((row) => [
                      first === "Page" ? (
                        <span key={row.name} className="font-mono text-xs sm:text-sm">
                          {row.name}
                        </span>
                      ) : (
                        row.name
                      ),
                      ...row.values.map((v, i) => formatMetric(table.keys[i], v)),
                    ])}
                  />
                </div>
              ))}
            </div>
            {websiteCities.rows.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Top cities by engaged sessions</h3>
                <DataTable
                  caption="Top cities by engaged sessions"
                  columns={[
                    { label: "City" },
                    ...websiteCities.keys.map((k) => ({ label: <MetricLabel metricKey={k} label={WEBSITE_COLUMNS[k]} />, align: "right" as const })),
                  ]}
                  rows={websiteCities.rows.map((row, i) => [`${i + 1}. ${row.name}`, ...row.values.map((v, j) => formatMetric(websiteCities.keys[j], v))])}
                />
              </div>
            )}
            {websiteSources.rows.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Sessions by source</h3>
                <DataTable
                  caption="Website sessions by source"
                  columns={[
                    { label: "Source" },
                    ...websiteSources.keys.map((k) => ({ label: <MetricLabel metricKey={k} label={WEBSITE_COLUMNS[k]} />, align: "right" as const })),
                  ]}
                  rows={websiteSources.rows.map((row) => [row.name, ...row.values.map((v, i) => formatMetric(websiteSources.keys[i], v))])}
                />
                <p className="mt-2 text-xs text-fg-muted">The exact site or campaign each visit came from, as Google Analytics records it.</p>
              </div>
            )}
            {websiteAudience.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Who visited</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {websiteAudience.map((d) => (
                    <Card key={d.type} className="p-5">
                      <h4 className="mb-4 text-sm font-medium uppercase tracking-wider text-fg-secondary">{d.title}</h4>
                      <ShareBars items={d.items.slice(0, 10)} />
                    </Card>
                  ))}
                </div>
                <p className="mt-2 text-xs text-fg-muted">Share of website visitors whose details Google Analytics knows.</p>
              </div>
            )}
          </Section>
        )}

        {/* Online store (Shopify) */}
        {hasStore && store && (
          <Section id="store" number={next()} title="Online Store" intro={narratives.shopify?.body}>
            {store.salesTiles.length > 0 && (
              <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${store.salesTiles.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
                {store.salesTiles.map((k) => (
                  <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
                ))}
              </div>
            )}
            {store.trafficTiles.length > 0 && (
              <div className={store.salesTiles.length > 0 ? "mt-6" : ""}>
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Store visits</h3>
                <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${store.trafficTiles.length === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
                  {store.trafficTiles.map((k) => (
                    <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
                  ))}
                </div>
              </div>
            )}
            {store.stockTiles.length > 0 && (
              <div className={store.salesTiles.length + store.trafficTiles.length > 0 ? "mt-6" : ""}>
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Inventory</h3>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {store.stockTiles.map((k) => (
                    <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
                  ))}
                </div>
              </div>
            )}
            {store.funnel.length > 1 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Shopping funnel</h3>
                <Card className="space-y-3 p-5">
                  {store.funnel.map((step) => (
                    <div key={step.key}>
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="text-fg">{FUNNEL_LABELS[step.key]}</span>
                        <span className="tabular-nums text-fg-secondary">
                          {formatMetric(step.key, step.value)} <span className="text-fg-muted">({formatMetric("shop_cart_rate", step.share)} of visits)</span>
                        </span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-raised">
                        <div className="h-2 rounded-full bg-teal" style={{ width: `${Math.max(1, Math.min(100, step.share * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </Card>
              </div>
            )}
            {store.tables.map((table) => (
              <div key={table.id} className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">{table.title}</h3>
                <DataTable
                  caption={table.title}
                  columns={[
                    { label: table.first },
                    ...table.keys.map((k) => ({ label: <MetricLabel metricKey={k} label={STORE_COLUMNS[k]} />, align: "right" as const })),
                  ]}
                  rows={table.rows.map((row, i) => [
                    table.first === "Landing page" ? (
                      <span key={row.name} className="break-all font-mono text-xs sm:text-sm">
                        {row.name}
                      </span>
                    ) : table.first === "City" || table.first === "Country" ? (
                      `${i + 1}. ${row.name}`
                    ) : (
                      row.name
                    ),
                    ...row.values.map((v, j) => formatMetric(table.keys[j], v)),
                  ])}
                />
                {table.note && <p className="mt-2 text-xs text-fg-muted">{table.note}</p>}
              </div>
            ))}
          </Section>
        )}

        {/* Google Search */}
        {hasSearch && (
          <Section id="google-search" number={next()} title="Google Search Rankings" intro={narratives.search_console?.body}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {["gsc_clicks", "gsc_impressions", "gsc_position", "gsc_ctr"].map((k) => (
                <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
              ))}
            </div>
            {/* Search terms in Google's top positions */}
            <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
              <Card className="p-5">
                <p className="text-xs font-medium uppercase tracking-wider text-fg-secondary">Search terms in the top {TOP_POSITION}</p>
                <p className="mt-3 text-4xl font-semibold tabular-nums text-teal">{topRanked.length.toLocaleString("en-US")}</p>
                <p className="mt-2 text-sm text-fg-secondary">Search terms where the site averages position 1 to {TOP_POSITION} on Google.</p>
                {topRankedBefore !== null && period.compareLabel && (
                  <p
                    className={`mt-3 text-sm ${topRanked.length > topRankedBefore ? "text-positive" : topRanked.length < topRankedBefore ? "text-negative" : "text-fg-secondary"}`}
                  >
                    {topRanked.length === topRankedBefore
                      ? `Same as ${period.compareLabel}`
                      : `${topRanked.length > topRankedBefore ? "+" : ""}${topRanked.length - topRankedBefore} vs ${topRankedBefore} in ${period.compareLabel}`}
                  </p>
                )}
              </Card>
              <div className="lg:col-span-2">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Top-ranked search terms (position 1 to {TOP_POSITION})</h3>
                {topRanked.length > 0 ? (
                  <DataTable
                    caption={`Search terms ranking 1 to ${TOP_POSITION}`}
                    columns={[
                      { label: "#" },
                      { label: "Search term" },
                      { label: <MetricLabel metricKey="gsc_position" label="Avg. Position" />, align: "right" },
                      { label: <MetricLabel metricKey="gsc_clicks" label="Clicks" />, align: "right" },
                      { label: <MetricLabel metricKey="gsc_impressions" label="Impressions" />, align: "right" },
                    ]}
                    rows={topRanked.slice(0, 15).map((q, i) => [
                      String(i + 1),
                      <span key={q.name} className="text-fg">
                        {q.name}
                      </span>,
                      formatMetric("gsc_position", q.position),
                      formatMetric("gsc_clicks", q.clicks),
                      formatMetric("gsc_impressions", q.impressions),
                    ])}
                  />
                ) : (
                  <p className="rounded-xl border border-line bg-surface p-5 text-sm text-fg-secondary">No search terms averaged a top {TOP_POSITION} position in this period.</p>
                )}
                {topRanked.length > 15 && <p className="mt-2 text-xs text-fg-muted">Showing the best 15 of {topRanked.length}.</p>}
              </div>
            </div>
            {(
              [
                ["Top search terms", "Search term", searchQueries],
                ["Top pages from Google", "Page", searchPages],
                ["Clicks by device", "Device", searchDevices],
                ["Top countries", "Country", searchCountries],
                ["Search appearance", "Result type", searchAppearance],
              ] as const
            )
              .filter(([, , rows]) => rows.length > 0)
              .map(([title, first, rows]) => (
                <div key={title} className="mt-6">
                  <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">{title}</h3>
                  <DataTable
                    caption={title}
                    columns={[
                      { label: first },
                      { label: <MetricLabel metricKey="gsc_clicks" label="Clicks" />, align: "right" },
                      { label: <MetricLabel metricKey="gsc_impressions" label="Impressions" />, align: "right" },
                      { label: <MetricLabel metricKey="gsc_ctr" label="Click Rate" />, align: "right" },
                      { label: <MetricLabel metricKey="gsc_position" label="Avg. Position" />, align: "right" },
                    ]}
                    rows={rows.map((r) => [
                      <span key={r.name} className={first === "Page" ? "font-mono text-xs sm:text-sm" : "text-fg"}>
                        {r.name}
                      </span>,
                      formatMetric("gsc_clicks", r.clicks),
                      formatMetric("gsc_impressions", r.impressions),
                      formatMetric("gsc_ctr", r.ctr),
                      formatMetric("gsc_position", r.position),
                    ])}
                  />
                </div>
              ))}
          </Section>
        )}

        {/* 5. Content */}
        {showContent && (
          <Section id="content" number={next()} title="Content and Engagement Analysis" intro={notes.content}>
            {posts.length > 0 && (
              <DataTable
                caption="Top posts by views"
                columns={[
                  { label: "Rank" },
                  { label: "Platform" },
                  { label: "Published" },
                  { label: "Format" },
                  { label: "Post" },
                  { label: "Views", align: "right" },
                ]}
                rows={posts.map((p, i) => [
                  String(i + 1),
                  SOURCE_LABELS[p.platform],
                  p.published_at ? formatDay(p.published_at.slice(0, 10)) : "Not available",
                  FORMAT_LABELS[p.format] ?? p.format,
                  p.permalink ? (
                    <a key={p.external_id} href={p.permalink} target="_blank" rel="noreferrer" className="text-fg hover:text-teal">
                      {p.summary}
                    </a>
                  ) : (
                    <span key={p.external_id} className="text-fg">{p.summary}</span>
                  ),
                  formatMetric("ig_views", p.views),
                ])}
              />
            )}
            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              {social.contentTypes.map((c) => (
                <Card key={c.title} className="p-5">
                  <h3 className="mb-4 text-sm font-medium uppercase tracking-wider text-fg-secondary">{c.title}</h3>
                  <BarList bars={c.bars} />
                  {c.note && <p className="mt-4 text-xs text-fg-muted">{c.note}</p>}
                </Card>
              ))}
              {SOCIAL_SOURCES.filter((s) => snapshotsOf(snapshots, s, "format_engagement").length > 0).map((s) => (
                <Card key={s} className="p-5">
                  <h3 className="mb-4 text-sm font-medium uppercase tracking-wider text-fg-secondary">{SOURCE_LABELS[s]} engagement by format</h3>
                  <ShareBars items={snapshotsOf(snapshots, s, "format_engagement")} />
                </Card>
              ))}
            </div>
          </Section>
        )}

        {/* 6. Demographics */}
        {showAudience && (
          <Section id="audience" number={next()} title="Audience Growth and Demographics" intro={notes.demographics}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {SOCIAL_SOURCES.flatMap((s) =>
                DEMOGRAPHICS.filter((d) => snapshotsOf(snapshots, s, d.type).length > 0).map((d) => (
                  <Card key={`${s}-${d.type}`} className="p-5">
                    <h3 className="mb-4 text-sm font-medium uppercase tracking-wider text-fg-secondary">
                      {SOURCE_LABELS[s]} audience by {d.title}
                    </h3>
                    <ShareBars
                      items={snapshotsOf(snapshots, s, d.type)
                        .sort((a, b) => (d.sortByBucket ? a.bucket.localeCompare(b.bucket) : b.share - a.share))
                        .slice(0, 10)}
                    />
                  </Card>
                )),
              )}
            </div>
            <p className="mt-4 text-xs text-fg-muted">Each platform&apos;s audience is shown separately. Platforms define and date these breakdowns differently, so they are not combined.</p>
          </Section>
        )}

        {/* 7. Discovery */}
        {showDiscovery && (
          <Section id="discovery" number={next()} title="Visibility, Discovery, and Profile Activity" intro={notes.discovery}>
            <DataTable
              caption="Discovery and profile activity by platform"
              columns={[{ label: "Platform" }, { label: "Profile or page activity" }, { label: "Discovery or audience split" }, { label: "Source period" }]}
              rows={social.discovery.map((d) => [
                <span key={d.source} className="font-medium text-fg">{d.label}</span>,
                <span key={`${d.source}-a`} className="block space-y-0.5">{d.activity.map((x) => <span key={x} className="block">{x}</span>)}</span>,
                <span key={`${d.source}-s`} className="block space-y-0.5">{d.split.map((x) => <span key={x} className="block">{x}</span>)}</span>,
                d.period,
              ])}
            />
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {SOCIAL_SOURCES.flatMap((s) =>
                (["discovery_surface", "follower_status"] as const)
                  .filter((t) => snapshotsOf(snapshots, s, t).length > 0)
                  .map((t) => (
                    <Card key={`${s}-${t}`} className="p-5">
                      <h3 className="mb-4 flex items-center text-sm font-medium uppercase tracking-wider text-fg-secondary">
                        {SOURCE_LABELS[s]} {t === "discovery_surface" ? "views by where people found you" : "views from followers vs non-followers"}
                        {t === "follower_status" && (
                          <InfoTip label="Non-followers" text="People who saw your content without following you. A high share means your content is reaching new people." />
                        )}
                      </h3>
                      <ShareBars items={snapshotsOf(snapshots, s, t)} />
                    </Card>
                  )),
              )}
            </div>
          </Section>
        )}

        {/* 8. Video */}
        {showVideo && (
          <Section id="video" number={next()} title="Video and Short-Form Content Performance" intro={notes.video}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {VIDEO_KEYS.filter((k) => val(k) !== null).map((k) => (
                <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} label={videoLabel(k)} />
              ))}
            </div>
          </Section>
        )}

        {/* 9. Meta ads */}
        {hasAds && adsRange && (
          <Section id="ads" number={next()} title="Meta Ad Performance">
            <div className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-teal-950 to-surface p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-widest text-teal">
                Meta Ads · {formatRange(adsRange)}
              </p>
              <h3 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
                {narratives.meta_ads?.headline ?? `${formatMetric(ads.result, val(ads.result, adsRange))} ${ads.result === "ads_leads" ? "Leads Generated" : "Purchases"}`}
              </h3>
              {narratives.meta_ads?.body && <p className="mt-3 max-w-3xl text-sm leading-relaxed text-fg-secondary sm:text-base">{narratives.meta_ads.body}</p>}
              {campaigns.length > 0 && (
                <p className="mt-3 text-xs text-fg-muted">
                  {campaigns.length === 1 ? "Campaign" : "Campaigns"}: {campaigns.map((c) => c.name).join(", ")}
                </p>
              )}
            </div>
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <KpiTile
                metricKey={ads.result}
                label={ads.resultLabel}
                value={val(ads.result, adsRange)}
                comparison={adsCmp(ads.result)}
                caption={formatRange(adsRange)}
              />
              <KpiTile
                metricKey="ads_reach"
                label="Total Reach"
                value={val("ads_reach", adsRange)}
                estimated={resolver.resolve("ads_reach", adsRange).estimated}
                comparison={adsCmp("ads_reach")}
                caption="Different people reached"
              />
              <KpiTile
                metricKey="ads_spend"
                value={val("ads_spend", adsRange)}
                comparison={adsCmp("ads_spend")}
                caption={`${daysBetween(adsRange)} days of activity`}
              />
            </div>
            {/* Spend in the selected calendar month, and month by month. */}
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <KpiTile
                metricKey="ads_spend"
                label={`Spend in ${period.label}`}
                value={val("ads_spend")}
                comparison={mom("ads_spend")}
                caption={period.month ? "Calendar month" : "Selected dates"}
              />
              <KpiTile metricKey={ads.result} label={`${ads.result === "ads_leads" ? "Leads" : "Purchases"} in ${period.label}`} value={val(ads.result)} comparison={mom(ads.result)} caption={period.month ? "Calendar month" : "Selected dates"} />
            </div>
            {adsTrends.length > 0 && (
              <div className="mt-6">
                <ChannelTrendChart series={adsTrends} color="var(--color-teal)" channel="Meta Ads" />
              </div>
            )}
            <div className="mt-6">
              <DataTable
                caption="Meta ad metrics explained"
                columns={[{ label: "Metric" }, { label: "Value", align: "right" }, { label: "What it means" }]}
                rows={ads.table.map(({ key, meaning }) => [
                  <MetricLabel key={key} metricKey={key} />,
                  <span key={`${key}-v`} className="font-semibold text-teal">{formatMetric(key, val(key, adsRange))}</span>,
                  meaning,
                ])}
              />
            </div>
          </Section>
        )}

        {/* Google Ads */}
        {hasGoogleAds && (
          <Section id="google-ads" number={next()} title="Google Ads Performance">
            <div className="relative overflow-hidden rounded-2xl border border-line bg-gradient-to-br from-teal-950 to-surface p-6 sm:p-8">
              <p className="text-xs font-semibold uppercase tracking-widest text-teal">Google Ads (paid) · {describeRange(range)}</p>
              <h3 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
                {narratives.google_ads?.headline ??
                  (val("gads_conversions") !== null
                    ? `${formatMetric("gads_conversions", val("gads_conversions"))} Conversions from ${formatMetric("gads_clicks", val("gads_clicks"))} Clicks`
                    : `${formatMetric("gads_clicks", val("gads_clicks"))} Clicks`)}
              </h3>
              {narratives.google_ads?.body && <p className="mt-3 max-w-3xl text-sm leading-relaxed text-fg-secondary sm:text-base">{narratives.google_ads.body}</p>}
            </div>
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
              {["gads_conversions", "gads_spend", "gads_cpa"].map((k) => (
                <KpiTile key={k} metricKey={k} value={val(k)} comparison={mom(k)} />
              ))}
            </div>
            <div className="mt-6">
              <DataTable
                caption="Google Ads metrics explained"
                columns={[{ label: "Metric" }, { label: "Value", align: "right" }, { label: "What it means" }]}
                rows={GOOGLE_ADS_TABLE.filter(({ key }) => val(key) !== null).map(({ key, meaning }) => [
                  <MetricLabel key={key} metricKey={key} />,
                  <span key={`${key}-v`} className="font-semibold text-teal">{formatMetric(key, val(key))}</span>,
                  meaning,
                ])}
              />
            </div>
            {googleCampaigns.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">By campaign</h3>
                <DataTable
                  caption="Google Ads by campaign"
                  columns={[
                    { label: "Campaign" },
                    { label: <MetricLabel metricKey="gads_spend" />, align: "right" },
                    { label: <MetricLabel metricKey="gads_clicks" />, align: "right" },
                    { label: <MetricLabel metricKey="gads_conversions" />, align: "right" },
                    { label: <MetricLabel metricKey="gads_cpa" />, align: "right" },
                  ]}
                  rows={googleCampaigns.map((c) => [
                    <span key={c.name} className="text-fg">{c.name}</span>,
                    formatMetric("gads_spend", c.spend),
                    formatMetric("gads_clicks", c.clicks),
                    formatMetric("gads_conversions", c.conversions),
                    formatMetric("gads_cpa", c.cpa),
                  ])}
                />
              </div>
            )}
            {(
              [
                ["Top search terms", googleSearchTerms],
                ["Top keywords", googleKeywords],
              ] as const
            )
              .filter(([, rows]) => rows.length > 0)
              .map(([title, rows]) => (
                <div key={title} className="mt-6">
                  <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">{title} by clicks</h3>
                  <DataTable
                    caption={`Google Ads ${title.toLowerCase()}`}
                    columns={[
                      { label: title === "Top search terms" ? "Search term" : "Keyword" },
                      { label: <MetricLabel metricKey="gads_clicks" />, align: "right" },
                      { label: <MetricLabel metricKey="gads_impressions" />, align: "right" },
                      { label: <MetricLabel metricKey="gads_spend" />, align: "right" },
                      { label: <MetricLabel metricKey="gads_conversions" />, align: "right" },
                    ]}
                    rows={rows.map((t) => [
                      <span key={t.name} className="text-fg">{t.name}</span>,
                      formatMetric("gads_clicks", t.clicks),
                      formatMetric("gads_impressions", t.impressions),
                      formatMetric("gads_spend", t.spend),
                      formatMetric("gads_conversions", t.conversions),
                    ])}
                  />
                </div>
              ))}
            {googleAuction.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Auction insights</h3>
                <DataTable
                  caption="Google Ads auction insights"
                  columns={[
                    { label: "Advertiser" },
                    ...AUCTION_KEYS.map((k) => ({ label: <MetricLabel metricKey={k} label={AUCTION_LABELS[k]} />, align: "right" as const })),
                  ]}
                  rows={googleAuction.map((r) => [
                    <span key={r.name} className={r.you ? "font-semibold text-teal" : "text-fg"}>
                      {r.you ? "You" : r.name}
                    </span>,
                    ...r.values.map((v, i) => (v === null ? (i === 0 && !r.you ? "Under 10%" : "--") : formatMetric(AUCTION_KEYS[i], v))),
                  ])}
                />
                <p className="mt-2 text-xs text-fg-muted">How your ads showed and ranked against other advertisers in the same searches.</p>
              </div>
            )}
            {googleDemographics.length > 0 && (
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {googleDemographics.map((d) => (
                  <Card key={d.type} className="p-5">
                    <h3 className="mb-4 text-sm font-medium uppercase tracking-wider text-fg-secondary">{d.title}</h3>
                    <ShareBars items={d.items} />
                  </Card>
                ))}
              </div>
            )}
          </Section>
        )}

        {/* Ad spend against store sales, week by week */}
        {ecom && (
          <Section id="ecom-ads" number={next()} title="Ads to Sales" intro={`Ad spend next to store sales for each week from ${ecom.span}.`}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {ecom.tiles.map((k) => (
                <KpiTile
                  key={k}
                  metricKey={k}
                  label={ECOM_LABELS[k] === "NCAC" ? "New Customer Cost (NCAC)" : undefined}
                  value={ecom.totals[k]}
                  caption={k === "ecom_ncac" && ecom.target !== null ? `Target ${formatMetric("ecom_ncac", ecom.target)}` : undefined}
                />
              ))}
            </div>
            {ecom.target !== null && ecom.totals.ecom_ncac !== null && (
              <p className={`mt-3 text-sm ${ecom.totals.ecom_ncac <= ecom.target ? "text-positive" : "text-negative"}`}>
                {ecom.totals.ecom_ncac <= ecom.target
                  ? `Each new customer cost ${formatMetric("ecom_ncac", ecom.totals.ecom_ncac)}, within the ${formatMetric("ecom_ncac", ecom.target)} target.`
                  : `Each new customer cost ${formatMetric("ecom_ncac", ecom.totals.ecom_ncac)}, above the ${formatMetric("ecom_ncac", ecom.target)} target.`}
              </p>
            )}
            <div className="mt-6">
              <h3 className="mb-3 text-sm font-medium uppercase tracking-wider text-fg-secondary">Week by week</h3>
              <DataTable
                caption="Ad spend and store sales by week"
                columns={[{ label: "Week" }, ...ecom.keys.map((k) => ({ label: <MetricLabel metricKey={k} label={ECOM_LABELS[k]} />, align: "right" as const }))]}
                rows={[
                  ...ecom.rows.map((row) => [row.label, ...row.values.map((v, i) => formatMetric(ecom.keys[i], v))]),
                  [
                    <span key="total" className="font-semibold text-fg">
                      Total
                    </span>,
                    ...ecom.total.map((v, i) => (
                      <span key={i} className="font-semibold text-fg">
                        {formatMetric(ecom.keys[i], v)}
                      </span>
                    )),
                  ],
                ]}
              />
              <p className="mt-2 text-xs text-fg-muted">
                Blended ROAS counts every store sale against all ad spend, not only sales an ad platform claims. NCAC is ad spend for each new customer.
              </p>
            </div>
          </Section>
        )}

        {/* 10. Month over month */}
        {(momKeys.length > 0 || social.compareCards.length > 0) && compareRange && (
          <Section id="mom" number={next()} title={compareTitle} intro={`${period.label} compared with ${period.compareLabel}.`}>
            {social.compareCards.length > 0 && (
              <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {social.compareCards.map((c) => (
                  <Card key={c.source} className="p-5">
                    <PlatformChip source={c.source} label={c.label} />
                    <div className="mt-3">
                      {c.headline ? <BigDelta comparison={c.headline.comparison} /> : <p className="text-2xl font-semibold text-fg-muted">No comparison</p>}
                    </div>
                    <dl className="mt-3 space-y-1.5 text-sm">
                      {c.lines.map((l) => (
                        <div key={l.label}>
                          <dt className="inline font-semibold text-fg">{l.label}: </dt>
                          <dd
                            className={`inline ${
                              l.comparison?.sentiment === "positive" ? "text-positive" : l.comparison?.sentiment === "negative" ? "text-negative" : "text-fg-secondary"
                            }`}
                          >
                            {l.text}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </Card>
                ))}
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {momKeys.map((k) => {
                const c = mom(k)!;
                const def = METRICS[k];
                const prefix = def.source === "combined" ? "" : `${SOURCE_LABELS[def.source as DataSource]} `;
                return (
                  <Card key={k} className="relative overflow-hidden p-5">
                    <div
                      aria-hidden
                      className={`absolute inset-x-0 top-0 h-1 ${
                        c.sentiment === "positive" ? "bg-positive" : c.sentiment === "negative" ? "bg-negative" : "bg-line"
                      }`}
                    />
                    <MetricLabel metricKey={k} label={`${prefix}${def.label}`} className="block text-xs font-medium uppercase tracking-wider text-fg-secondary" />
                    <div className="mt-3">
                      <BigDelta comparison={c} />
                    </div>
                    <p className="mt-3 text-sm tabular-nums text-fg-secondary">
                      {formatMetric(k, c.previous)} <span className="text-fg-muted">→</span>{" "}
                      <span className="font-semibold text-fg">{formatMetric(k, c.current)}</span>
                    </p>
                  </Card>
                );
              })}
            </div>
            {social.limitations.length > 0 && (
              <Card className="mt-6 border-line-focus p-5">
                <h3 className="text-sm font-semibold text-teal">Comparison limitations</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-fg-secondary">
                  {social.limitations.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </Card>
            )}
          </Section>
        )}

        {/* Trends */}
        {trends.length > 0 && (
          <Section
            id="trends"
            number={next()}
            title="Monthly Trends"
            intro={`Month by month, ${formatMonth(months[0])} to ${formatMonth(months.at(-1)!)}. Hover or tap a chart for exact numbers.`}
          >
            <TrendCharts series={trends} annotations={chartAnnotations} groups={trendGroups} />
          </Section>
        )}

        {/* 11. Conclusion */}
        {commentary?.conclusion && (
          <Section id="conclusion" number={next()} title="Conclusion">
            <Card className="p-6 text-sm leading-relaxed text-fg-secondary sm:p-8 sm:text-base">
              <Prose text={commentary.conclusion} />
            </Card>
          </Section>
        )}

        {social.sourceNotes.length > 0 && (
          <section aria-labelledby="sources-title" className="text-sm">
            <h2 id="sources-title" className="text-sm font-semibold uppercase tracking-wider text-fg-secondary">Source and methodology notes</h2>
            <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-surface">
              {social.sourceNotes.map((n) => (
                <li key={n.label} className="flex gap-3 px-4 py-3">
                  <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal" />
                  <span className="text-fg-secondary">
                    <span className="font-semibold text-fg">{n.label}: </span>
                    {n.text}
                  </span>
                </li>
              ))}
              <li className="flex gap-3 px-4 py-3">
                <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-teal" />
                <span className="text-fg-secondary">
                  <span className="font-semibold text-fg">Calculation policy: </span>
                  No estimates are shown as fact. Only measures with the same name are combined, and rates are calculated from their parts. Anything a platform did not supply is marked Not available.
                </span>
              </li>
            </ul>
          </section>
        )}

        <footer className="border-t border-line pt-6 text-center text-xs text-fg-muted">
          Produced by Flow Forward Media
        </footer>
      </main>
    </>
  );
}
