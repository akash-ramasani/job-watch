"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  BarChart3,
  Bell,
  Check,
  History,
  ListPlus,
  Rss,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Filter,
} from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CodeBlock } from "@astryxdesign/core/CodeBlock";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { LogoMark } from "../components/brand/Logo";

// Leaflet reads `window` when imported, so the map loads in the browser only.
const HeroUSMap = dynamic(() => import("../components/HeroUSMap"), { ssr: false });
import { LANDING_STATS } from "../lib/seo/site";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type {
  DemoChartPoint,
  FeaturedCompany,
  LandingFeature,
  LandingPlan,
  LandingStat,
  LandingStep,
} from "../types/landing";

/* ── Data ──────────────────────────────────────────────────── */

const FEATURES: LandingFeature[] = [
  {
    icon: <Rss size={20} aria-hidden="true" />,
    title: "Auto-sync feeds",
    desc: "Connect Greenhouse, AshbyHQ, Lever, Workable, SmartRecruiters, BambooHR, Workday, Oracle Cloud and Eightfold.ai job boards once. JobWatch checks for new postings automatically every minute.",
  },
  {
    icon: <Bell size={20} aria-hidden="true" />,
    title: "Push notifications",
    desc: "Get desktop and mobile alerts the moment a company posts a new role. Be the first to apply.",
  },
  {
    icon: <SlidersHorizontal size={20} aria-hidden="true" />,
    title: "Smart filters",
    desc: "Filter by company, role title, location, and state. Find exactly the opportunity you're looking for.",
  },
  {
    icon: <History size={20} aria-hidden="true" />,
    title: "Sync history",
    desc: "See exactly when each sync ran, how many jobs were found, and if anything failed.",
  },
  {
    icon: <ShieldCheck size={20} aria-hidden="true" />,
    title: "Secure by design",
    desc: "Built on Firebase with per-user data isolation. Your feeds, your jobs, your data, always private.",
  },
  {
    icon: <Smartphone size={20} aria-hidden="true" />,
    title: "Mobile ready",
    desc: "Works on any screen size. Track jobs from your phone, tablet, or desktop.",
  },
];

const PRICING: LandingPlan[] = [
  {
    name: "Free",
    price: "$0",
    period: "forever",
    desc: "For getting started",
    features: [
      "Up to 3 job board feeds",
      "Hourly auto-sync",
      "Basic filters (title, company)",
      "Push notifications",
      "Sync history",
    ],
    cta: "Get started",
    highlight: false,
  },
  {
    name: "Pro",
    price: "$9",
    period: "/month",
    desc: "For serious job seekers",
    features: [
      "Unlimited job board feeds",
      "15-minute sync intervals",
      "Advanced filters and saved searches",
      "Email digest notifications",
      "CSV export",
      "Priority support",
    ],
    cta: "Coming soon",
    highlight: true,
  },
  {
    name: "Team",
    price: "$29",
    period: "/month",
    desc: "For career centers and groups",
    features: [
      "Everything in Pro",
      "Up to 10 team members",
      "Shared feed library",
      "Admin dashboard",
      "API access",
      "Custom integrations",
    ],
    cta: "Coming soon",
    highlight: false,
  },
];

/** The "From signup to first alert" strip. */
const QUICK_STEPS: LandingStep[] = [
  {
    step: "1",
    title: "Add companies",
    desc: "Paste career page URLs or choose from 4,700+ tracked companies.",
    icon: <ListPlus size={20} aria-hidden="true" />,
  },
  {
    step: "2",
    title: "Set role filters",
    desc: "Keywords, locations, remote, seniority, salary, or department.",
    icon: <Filter size={20} aria-hidden="true" />,
  },
  {
    step: "3",
    title: "Get instant alerts",
    desc: "Push notifications on desktop and mobile.",
    icon: <Bell size={20} aria-hidden="true" />,
  },
];

/** The "Three steps to stay ahead" section. */
const DETAILED_STEPS: LandingStep[] = [
  {
    step: "01",
    title: "Add your feeds",
    desc: "Paste a Greenhouse, AshbyHQ, Lever, Workable, SmartRecruiters, BambooHR, Workday, Oracle Cloud or Eightfold.ai job board URL and we'll start watching it immediately.",
  },
  {
    step: "02",
    title: "We monitor 24/7",
    desc: "Our backend checks for new postings every minute and sends you a push notification right away.",
  },
  {
    step: "03",
    title: "Apply first",
    desc: "Filter, sort, and click through to apply, before the role even hits LinkedIn.",
  },
];

// The stats row; the figures live with the other facts crawlers read (lib/seo/site).
const STATS: readonly LandingStat[] = LANDING_STATS;

/** "Job Postings Monitored" -> "Job postings monitored" (labels come Title Case from lib/seo/site). */
function sentenceCase(label: string): string {
  return label.charAt(0) + label.slice(1).toLowerCase();
}

/** A sample sync run, shown in the "Under the hood" section. */
const SYNC_LOG = [
  "$ job-watch sync --all",
  "[10:42:01] Starting global sync cycle...",
  "> Syncing Greenhouse API (340 companies)...",
  "  ok  Extracted 1,240 new positions",
  "> Syncing AshbyHQ API (215 companies)...",
  "  ok  Extracted 892 new positions",
  "> Syncing Microsoft Careers...",
  "  ok  Smart pagination complete (stopped at cutoff)",
  "  ok  Extracted 42 new roles",
  "> Syncing PayPal Careers...",
  "  ok  Eightfold API sync successful",
  "  ok  Extracted 19 new roles",
  "> Syncing NVIDIA Careers...",
  "  ok  Smart pagination complete",
  "  ok  Extracted 31 new roles",
  "[10:42:04] Normalizing schemas...",
  "[10:42:05] Applying text-embedding semantics...",
  "15 roles matched active user alerts",
  "> Dispatching FCM push notifications...",
  "  ok  15 notifications sent",
].join("\n");

const FEATURED_COMPANIES: FeaturedCompany[] = [
  { name: "Morgan Stanley", domain: "morganstanley.com" },
  { name: "BNY Mellon", domain: "bnymellon.com" },
  { name: "Netflix", domain: "netflix.com" },
  { name: "NVIDIA", domain: "nvidia.com" },
  { name: "Google DeepMind", domain: "deepmind.com" },
  { name: "Anthropic", domain: "anthropic.com" },
  { name: "xAI", domain: "x.ai" },
  { name: "Airbnb", domain: "airbnb.com" },
  { name: "Stripe", domain: "stripe.com" },
  { name: "Dropbox", domain: "dropbox.com" },
  { name: "Figma", domain: "figma.com" },
  { name: "Asana", domain: "asana.com" },
  { name: "Coinbase", domain: "coinbase.com" },
  { name: "Robinhood", domain: "robinhood.com" },
  { name: "Databricks", domain: "databricks.com" },
  { name: "Cloudflare", domain: "cloudflare.com" },
  { name: "Airtable", domain: "airtable.com" },
  { name: "Lyft", domain: "lyft.com" },
  { name: "DoorDash", domain: "doordash.com" },
  { name: "Pinterest", domain: "pinterest.com" },
  { name: "Roblox", domain: "roblox.com" },
  { name: "Epic Games", domain: "epicgames.com" },
  { name: "Nintendo", domain: "nintendo.com" },
  { name: "GoDaddy", domain: "godaddy.com" },
  { name: "Elastic", domain: "elastic.co" },
  { name: "HubSpot", domain: "hubspot.com" },
  { name: "MongoDB", domain: "mongodb.com" },
  { name: "Qualtrics", domain: "qualtrics.com" },
  { name: "Datadog", domain: "datadoghq.com" },
  { name: "Celonis", domain: "celonis.com" },
  { name: "Fastly", domain: "fastly.com" },
  { name: "Checkr", domain: "checkr.com" },
  { name: "PagerDuty", domain: "pagerduty.com" },
  { name: "Intercom", domain: "intercom.com" },
  { name: "Affirm", domain: "affirm.com" },
  { name: "Roku", domain: "roku.com" },
  { name: "Netlify", domain: "netlify.com" },
  { name: "Docker", domain: "docker.com" },
  { name: "CoreWeave", domain: "coreweave.com" },
  { name: "Neuralink", domain: "neuralink.com" },
  { name: "Notion", domain: "notion.so" },
  { name: "Ramp", domain: "ramp.com" },
  { name: "Brex", domain: "brex.com" },
  { name: "Zapier", domain: "zapier.com" },
  { name: "ElevenLabs", domain: "elevenlabs.io" },
  { name: "Cohere", domain: "cohere.com" },
  { name: "Harvey", domain: "harvey.ai" },
  { name: "Fivetran", domain: "fivetran.com" },
  { name: "Klaviyo", domain: "klaviyo.com" },
  { name: "Verkada", domain: "verkada.com" },
  { name: "Rubrik", domain: "rubrik.com" },
  { name: "Samsara", domain: "samsara.com" },
  { name: "Snowflake", domain: "snowflake.com" },
  { name: "Supabase", domain: "supabase.com" },
  { name: "Replit", domain: "replit.com" },
  { name: "Cursor", domain: "cursor.com" },
  { name: "Perplexity", domain: "perplexity.ai" },
];

const LOGO_DEV_KEY = process.env.NEXT_PUBLIC_LOGO_DEV_KEY;

// The company marquee: two rows, each holding half of the companies.
const COMPANY_ROW_1 = FEATURED_COMPANIES.slice(0, Math.ceil(FEATURED_COMPANIES.length / 2));
const COMPANY_ROW_2 = FEATURED_COMPANIES.slice(Math.ceil(FEATURED_COMPANIES.length / 2));

const DEMO_CHART_DATA: DemoChartPoint[] = [
  { label: "Mon 08:00", written: 12 },
  { label: "Mon 14:00", written: 28 },
  { label: "Tue 08:00", written: 8 },
  { label: "Tue 14:00", written: 42 },
  { label: "Wed 08:00", written: 15 },
  { label: "Wed 14:00", written: 35 },
  { label: "Thu 08:00", written: 22 },
  { label: "Thu 14:00", written: 51 },
  { label: "Fri 08:00", written: 18 },
  { label: "Fri 14:00", written: 44 },
  { label: "Sat 08:00", written: 9 },
  { label: "Sat 14:00", written: 31 },
];

/** What Recharts passes to a custom tooltip (it fills these in when it clones the element). */
interface DemoTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ value?: number | string }>;
  label?: string | number;
}

function DemoTooltip({ active, payload, label }: DemoTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 shadow-md">
      <VStack gap={0.5}>
        <Text type="supporting" color="secondary">{label}</Text>
        <Text type="supporting" color="primary" weight="semibold" hasTabularNumbers>Jobs: {payload[0].value}</Text>
      </VStack>
    </div>
  );
}

/** Section frame: the page's width and side padding. */
const CONTAINER = "mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8";

/** A section's heading and optional intro line. */
function SectionHeader({ id, title, intro, isCentered = true }: { id: string; title: string; intro?: string; isCentered?: boolean }) {
  const justify = isCentered ? "center" : "start";
  return (
    <VStack gap={2} align={isCentered ? "center" : "start"} maxWidth={640} className={isCentered ? "mx-auto" : undefined}>
      <Heading level={2} id={id} justify={justify} textWrap="balance">{title}</Heading>
      {intro && <Text type="large" color="secondary" justify={justify} as="p" display="block">{intro}</Text>}
    </VStack>
  );
}

/** One row of the company logo marquee. The row is rendered twice so the scroll loops; the copy is hidden from screen readers. */
function CompanyRow({ companies, showLogos, isReversed = false }: { companies: FeaturedCompany[]; showLogos: boolean; isReversed?: boolean }) {
  return (
    <ul
      className="flex min-w-max gap-4 px-4 animate-marquee"
      // The second row scrolls the other way (same keyframes, reversed).
      style={isReversed ? { animationDirection: "reverse" } : undefined}
    >
      {[...companies, ...companies].map((company, i) => (
        <li
          key={`${company.domain}-${isReversed ? "row2" : "row1"}-${i}`}
          aria-hidden={i >= companies.length ? true : undefined}
          className="flex h-16 w-48 items-center gap-3 rounded-lg border border-border bg-surface px-4 sm:w-56"
        >
          {/* Decorative: the company name is next to the logo. */}
          <img
            src={showLogos ? `https://img.logo.dev/${company.domain}?token=${LOGO_DEV_KEY}&size=128` : undefined}
            alt=""
            width={28}
            height={28}
            className="h-7 w-7 object-contain grayscale"
            loading="lazy"
          />
          <Text weight="medium" color="secondary" maxLines={1}>{company.name}</Text>
        </li>
      ))}
    </ul>
  );
}

/* ── Component ─────────────────────────────────────────────── */

export default function LandingPage() {
  // The company logos (about 57 images from logo.dev) are requested only when
  // the strip comes near the screen, not on every page load.
  const logoStripRef = useRef<HTMLDivElement>(null);
  const [showLogos, setShowLogos] = useState(false);
  useEffect(() => {
    const el = logoStripRef.current;
    if (!el || typeof IntersectionObserver === "undefined") { setShowLogos(true); return; } // old browsers: load at once
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setShowLogos(true); io.disconnect(); }
    }, { rootMargin: "300px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div className="bg-body">

      {/* ═══ PUBLIC NAVBAR ═══ */}
      <header className="sticky top-0 z-50 w-full border-b border-border bg-surface">
        <nav aria-label="Main" className={CONTAINER}>
          <div className="flex h-16 items-center justify-between gap-4">
            <Link href="/" color="primary" label="JobWatch home">
              <HStack gap={2} align="center">
                <LogoMark size={28} aria-hidden="true" />
                <Text weight="semibold" size="lg">JobWatch</Text>
              </HStack>
            </Link>

            <div className="hidden items-center gap-6 sm:flex">
              <Link href="#features" color="secondary">Features</Link>
              <Link href="#pricing" color="secondary">Pricing</Link>
              <Link href="#how-it-works" color="secondary">How it works</Link>
            </div>

            <HStack gap={2} align="center">
              <Button label="Sign in" variant="ghost" href="/login" />
              <Button label="Get started" variant="primary" href="/signup" />
            </HStack>
          </div>
        </nav>
      </header>

      <main>
      {/* ═══ HERO ═══ */}
      <section aria-labelledby="hero-heading" className="relative flex min-h-svh items-center overflow-hidden">
        {/* Full-bleed US map backdrop, faded so the headline and buttons stay readable over it */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-0 opacity-30">
          <HeroUSMap />
        </div>

        {/* Product illustrations over the map (sample data, decorative) */}
        <div aria-hidden="true" className="absolute left-8 top-24 z-20 hidden w-72 2xl:block">
          <Card elevation="low">
            <VStack gap={1}>
              <HStack gap={2} align="center">
                <StatusDot variant="success" label="New" />
                <Text type="supporting" color="secondary" weight="medium">New job detected</Text>
              </HStack>
              <Text weight="semibold">Software Engineer, Infrastructure</Text>
              <Text type="supporting" color="secondary">Netflix · Remote</Text>
              <Text type="supporting" color="secondary" hasTabularNumbers>Posted 42 seconds ago</Text>
            </VStack>
          </Card>
        </div>
        <div aria-hidden="true" className="absolute right-8 top-40 z-20 hidden w-60 2xl:block">
          <Card elevation="low">
            <VStack gap={1}>
              <HStack gap={2} align="center">
                <StatusDot variant="accent" label="Sent" />
                <Text type="supporting" color="secondary" weight="medium">Alert sent</Text>
              </HStack>
              <Text weight="semibold">Senior ML Engineer</Text>
              <Text type="supporting" color="secondary">Stripe · New York · Desktop and mobile</Text>
              <Text type="supporting" color="secondary" hasTabularNumbers>Delivery time: 18 sec</Text>
            </VStack>
          </Card>
        </div>

        <div className={`relative z-10 py-12 sm:py-16 ${CONTAINER}`}>
          <VStack gap={6} align="center" maxWidth={768} className="mx-auto">
            <Text type="supporting" color="secondary" weight="medium" justify="center">
              <span className="sm:hidden">Tracking 4,700+ career pages</span>
              <span className="hidden sm:inline">Tracking Greenhouse, Ashby, Lever, Workday, Eightfold and 4,700+ career pages</span>
            </Text>

            <VStack gap={3} align="center">
              <Heading level={1} id="hero-heading" type="display-2" justify="center" textWrap="balance">
                Never miss a job opportunity again
              </Heading>
              <Text type="large" color="accent" weight="medium" justify="center">
                Apply before the LinkedIn crowd finds it.
              </Text>
              <Text type="large" color="secondary" justify="center" as="p" display="block">
                Track Greenhouse, Ashby, Lever, Workday, Eightfold, and company career pages automatically. Get notified within minutes when new roles match your search.
              </Text>
            </VStack>

            <div className="flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
              <Button label="Track my first company free" variant="primary" size="lg" href="/signup" />
              <Button label="See how it works" variant="secondary" size="lg" href="#how-it-works" />
            </div>

            <Text type="supporting" color="secondary" justify="center">
              No credit card required · Set up in under 2 minutes · Desktop and mobile push alerts
            </Text>

            {/* Stats */}
            <dl className="mt-2 grid w-full grid-cols-2 gap-6 sm:grid-cols-4">
              {STATS.map((s) => (
                <div key={s.label} className="flex flex-col items-center gap-1 text-center">
                  <dt className="order-2"><Text type="supporting" color="secondary">{sentenceCase(s.label)}</Text></dt>
                  <dd className="order-1"><Text size="2xl" weight="semibold" hasTabularNumbers>{s.value}</Text></dd>
                </div>
              ))}
            </dl>
          </VStack>
        </div>
      </section>

      {/* ═══ HOW IT WORKS (3-step strip) ═══ */}
      <section id="how-it-works" aria-labelledby="how-it-works-heading" className="border-y border-border bg-surface py-20">
        <div className={CONTAINER}>
          <VStack gap={10}>
            <SectionHeader id="how-it-works-heading" title="From signup to first alert in under 2 minutes" />

            <ol className="grid grid-cols-1 gap-8 md:grid-cols-3">
              {QUICK_STEPS.map((s) => (
                <li key={s.step}>
                  <VStack gap={2} align="center">
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent-muted text-accent">
                      {s.icon}
                    </span>
                    <Text type="supporting" color="secondary" hasTabularNumbers>Step {s.step}</Text>
                    <Heading level={3} justify="center">{s.title}</Heading>
                    <Text color="secondary" justify="center" as="p" display="block">{s.desc}</Text>
                  </VStack>
                </li>
              ))}
            </ol>

            <Text type="supporting" color="secondary" justify="center" as="p" display="block">
              The best roles often get hundreds of applicants before they appear on job boards.
            </Text>
          </VStack>
        </div>
      </section>

      {/* ═══ TRACKED COMPANIES (marquee) ═══ */}
      <section aria-labelledby="companies-heading" className="overflow-hidden py-20">
        <div className={CONTAINER}>
          <div className="mb-10 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <Heading level={2} id="companies-heading">Your pipeline, automated</Heading>
            <Text color="secondary" as="p" display="block">
              Currently monitoring {FEATURED_COMPANIES.length}+ industry leaders for new opportunities every minute.
            </Text>
          </div>
        </div>

        <VStack gap={4}>
          <div ref={logoStripRef} className="group relative flex w-full overflow-hidden">
            <CompanyRow companies={COMPANY_ROW_1} showLogos={showLogos} />
          </div>
          <div className="group relative flex w-full overflow-hidden">
            <CompanyRow companies={COMPANY_ROW_2} showLogos={showLogos} isReversed />
          </div>
        </VStack>
      </section>

      {/* ═══ FEATURES ═══ */}
      <section id="features" aria-labelledby="features-heading" className="border-t border-border py-20">
        <div className={CONTAINER}>
          <VStack gap={10}>
            <SectionHeader
              id="features-heading"
              title="Everything you need to land your dream role"
              intro="From automatic job syncing to instant notifications, JobWatch handles the tedious parts so you can focus on what matters."
            />

            <Grid columns={{ minWidth: 280, max: 3 }} gap={6}>
              {FEATURES.map((f) => (
                <Card key={f.title} padding={6}>
                  <VStack gap={3}>
                    <span className="flex h-10 w-10 items-center justify-center rounded-md bg-accent-muted text-accent">
                      {f.icon}
                    </span>
                    <Heading level={3}>{f.title}</Heading>
                    <Text color="secondary" as="p" display="block">{f.desc}</Text>
                  </VStack>
                </Card>
              ))}
            </Grid>
          </VStack>
        </div>
      </section>

      {/* ═══ THREE STEPS ═══ */}
      <section aria-labelledby="steps-heading" className="border-t border-border bg-surface py-20">
        <div className={CONTAINER}>
          <VStack gap={10}>
            <SectionHeader id="steps-heading" title="Three steps to stay ahead" />

            <ol className="grid grid-cols-1 gap-10 sm:grid-cols-3">
              {DETAILED_STEPS.map((item) => (
                <li key={item.step}>
                  <VStack gap={2}>
                    <Text size="2xl" weight="semibold" color="accent" hasTabularNumbers>{item.step}</Text>
                    <Heading level={3}>{item.title}</Heading>
                    <Text color="secondary" as="p" display="block">{item.desc}</Text>
                  </VStack>
                </li>
              ))}
            </ol>
          </VStack>
        </div>
      </section>

      {/* ═══ UNDER THE HOOD (sample sync log) ═══ */}
      <section aria-labelledby="under-the-hood-heading" className="border-t border-border py-20">
        <div className={CONTAINER}>
          <VStack gap={10}>
            <SectionHeader
              id="under-the-hood-heading"
              title="Scraping at the speed of code"
              intro="Our automated crawlers sync with ATS APIs every minute, normalizing job schemas so you get clean, instantly filterable data."
            />
            <div className="mx-auto w-full max-w-4xl">
              <CodeBlock
                code={SYNC_LOG}
                language="plaintext"
                title="job-watch · node sync.js"
                hasLanguageLabel={false}
                hasCopyButton={false}
                width="100%"
                size="sm"
              />
            </div>
          </VStack>
        </div>
      </section>

      {/* ═══ SAMPLE CHART ═══ */}
      <section aria-labelledby="analytics-heading" className="border-t border-border bg-surface py-20">
        <div className={CONTAINER}>
          <VStack gap={10}>
            <SectionHeader
              id="analytics-heading"
              title="Watch your pipeline grow"
              intro="Every sync adds new jobs to your dashboard. Here's what a typical week looks like."
            />

            <div className="mx-auto w-full max-w-3xl">
              <Card padding={6}>
                <VStack gap={4}>
                  <HStack gap={4} justify="between" align="start">
                    <VStack gap={1}>
                      <Heading level={3}>Jobs added per sync</Heading>
                      <HStack gap={2} align="center">
                        <Text size="2xl" weight="semibold" hasTabularNumbers>315</Text>
                        <Text type="supporting" color="secondary">new jobs this week</Text>
                      </HStack>
                    </VStack>
                    <span className="text-accent"><BarChart3 size={20} aria-hidden="true" /></span>
                  </HStack>
                  <div role="img" aria-label="Sample week: jobs added per sync, twice a day from Monday to Saturday, between 8 and 51 jobs per sync.">
                    <ResponsiveContainer width="100%" height={240}>
                      <AreaChart data={DEMO_CHART_DATA} margin={{ top: 5, right: 5, left: -20, bottom: 5 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--color-text-secondary)" }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: "var(--color-text-secondary)" }} axisLine={false} tickLine={false} allowDecimals={false} />
                        <Tooltip content={<DemoTooltip />} cursor={{ stroke: "var(--color-border-emphasized)" }} />
                        <Area
                          type="monotone"
                          dataKey="written"
                          stroke="var(--color-accent)"
                          strokeWidth={2}
                          fill="var(--color-accent)"
                          fillOpacity={0.12}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </VStack>
              </Card>
            </div>
          </VStack>
        </div>
      </section>

      {/* ═══ PRICING ═══ */}
      <section id="pricing" aria-labelledby="pricing-heading" className="border-t border-border py-20">
        <div className={CONTAINER}>
          <VStack gap={10}>
            <SectionHeader id="pricing-heading" title="Start free, scale when ready" intro="No credit card required. Upgrade or cancel anytime." />

            <div className="mx-auto w-full max-w-5xl">
              <Grid columns={{ minWidth: 260, max: 3 }} gap={6}>
                {PRICING.map((plan) => (
                  <Card key={plan.name} padding={6} elevation={plan.highlight ? "low" : "none"}>
                    <VStack gap={6} height="100%">
                      <VStack gap={1}>
                        <Heading level={3}>{plan.name}</Heading>
                        <Text color="secondary">{plan.desc}</Text>
                      </VStack>
                      <HStack gap={1} align="end">
                        <Text size="3xl" weight="semibold" hasTabularNumbers>{plan.price}</Text>
                        <Text color="secondary">{plan.period}</Text>
                      </HStack>
                      <ul className="flex flex-1 flex-col gap-3">
                        {plan.features.map((f) => (
                          <li key={f} className="flex items-center gap-2">
                            <Check size={16} aria-hidden="true" className="shrink-0 text-accent" />
                            <Text color="secondary">{f}</Text>
                          </li>
                        ))}
                      </ul>
                      {plan.name === "Free" ? (
                        <Button label={plan.cta} variant="primary" href="/signup" width="100%" />
                      ) : (
                        <Button label={plan.cta} variant="secondary" isDisabled width="100%" />
                      )}
                    </VStack>
                  </Card>
                ))}
              </Grid>
            </div>
          </VStack>
        </div>
      </section>

      {/* ═══ CTA ═══ */}
      <section aria-labelledby="cta-heading" className="border-t border-border bg-surface py-20">
        <div className={CONTAINER}>
          <VStack gap={6} align="center">
            <SectionHeader
              id="cta-heading"
              title="Ready to get ahead in your job search?"
              intro="Start tracking opportunities with JobWatch. It's free to start."
            />
            <div className="flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
              <Button label="Create free account" variant="primary" size="lg" href="/signup" />
              <Button label="Sign in" variant="secondary" size="lg" href="/login" />
            </div>
          </VStack>
        </div>
      </section>
      </main>

      {/* ═══ FOOTER ═══ */}
      <footer className="border-t border-border">
        <div className={CONTAINER}>
          <div className="grid grid-cols-1 gap-8 py-10 sm:grid-cols-3">
            <VStack gap={3}>
              <HStack gap={2} align="center">
                <LogoMark size={24} aria-hidden="true" />
                <Text weight="semibold">JobWatch</Text>
              </HStack>
              <Text type="supporting" color="secondary" as="p" display="block">
                Your job tracking dashboard. Never miss an opportunity again.
              </Text>
            </VStack>

            <nav aria-labelledby="footer-product-heading">
              <VStack gap={3}>
                <Text as="h2" id="footer-product-heading" weight="semibold">Product</Text>
                <ul className="flex flex-col gap-2">
                  <li><Link href="#features" color="secondary">Features</Link></li>
                  <li><Link href="#pricing" color="secondary">Pricing</Link></li>
                  <li><Link href="#how-it-works" color="secondary">How it works</Link></li>
                </ul>
              </VStack>
            </nav>

            <VStack gap={3}>
              <Text as="h2" weight="semibold">Resources</Text>
              <ul className="flex flex-col gap-2">
                <li><Link href="https://boards-api.greenhouse.io" isExternalLink color="secondary">Greenhouse API</Link></li>
                <li><Link href="https://developers.ashbyhq.com" isExternalLink color="secondary">AshbyHQ docs</Link></li>
                <li><Link href="https://eightfold.ai" isExternalLink color="secondary">Eightfold.ai</Link></li>
                <li><Link href="https://firebase.google.com" isExternalLink color="secondary">Firebase</Link></li>
              </ul>
            </VStack>
          </div>

          <div className="flex flex-col items-center justify-between gap-3 border-t border-border py-6 sm:flex-row">
            <Text type="supporting" color="secondary">
              &copy; {new Date().getFullYear()} JobWatch. All rights reserved.
            </Text>
            <HStack gap={3} align="center">
              <Text type="supporting" color="secondary">Built with React + Firebase</Text>
              <StatusDot variant="success" label="All systems operational" tooltip="All systems operational" />
            </HStack>
          </div>
        </div>
      </footer>
    </div>
  );
}
