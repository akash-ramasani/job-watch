"use client";

import { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { collection, query, orderBy, limit, onSnapshot } from "firebase/firestore";
import { ADMIN_UID } from "../lib/constants";
import type { AuthUser, FetchRun, FirestoreDate } from "../types";
import { hasToDate, type ChartTooltipProps, type SyncChartPoint } from "../types/admin";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Section } from "@astryxdesign/core/Section";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { Button } from "@astryxdesign/core/Button";

/** The Date of a Firestore Timestamp or a Date; null for anything else. */
function asDate(tsOrDate: FirestoreDate | null | undefined): Date | null {
  return hasToDate(tsOrDate) ? tsOrDate.toDate() : tsOrDate instanceof Date ? tsOrDate : null;
}

function fmtDateTimeFull(tsOrDate: FirestoreDate | null | undefined): string {
  const d = asDate(tsOrDate);
  if (!d || Number.isNaN(d.getTime())) return "N/A";
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }) + " PT";
}

function fmtSince(tsOrDate: FirestoreDate | null | undefined): string {
  const d = asDate(tsOrDate);
  if (!d || Number.isNaN(d.getTime())) return "N/A";
  const diffMs = Date.now() - d.getTime();
  const mins = Math.floor(diffMs / (1000 * 60));
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (mins > 0) return `${mins}m ago`;
  return "just now";
}

function fmtDuration(ms: number): string {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return "N/A";
  if (n < 1000) return `${Math.round(n)}ms`;
  const s = n / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  const m = Math.floor(s / 60);
  const rem = Math.round(s - m * 60);
  return `${m}m ${String(rem).padStart(2, "0")}s`;
}

// Chart colors come from the theme's data tokens, so the chart follows light and dark mode.
const SERIES_COLOR = "var(--color-data-categorical-blue)";
const AXIS_COLOR = "var(--color-data-neutral)";
const GRID_COLOR = "var(--color-border)";

function CustomTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload?.length) return null;
  return (
    // A chart tooltip is drawn by recharts; no component fits it, so a plain box on surface tokens.
    <div className="rounded-md border border-border bg-surface px-3 py-2 shadow-md">
      <VStack gap={0.5}>
        <Text type="supporting">{label}</Text>
        {payload.map((p) => (
          <Text key={String(p.name)} weight="semibold" hasTabularNumbers>
            {p.name}: {p.value}
          </Text>
        ))}
      </VStack>
    </div>
  );
}

function RunRow({ run: r, isOpen, onToggle }: { run: FetchRun; isOpen: boolean; onToggle: (open: boolean) => void }) {
  const isManual = String(r.source || "").toLowerCase().match(/manual|runsyncnow|http/);
  const hasError = r.ok === false || Boolean(r.error);

  const scanned = Number(r.scanned ?? 0);
  const fetched = Number(r.jobsFetched ?? 0);
  const written = Number(r.jobsWritten ?? r.updated ?? 0);
  const keptRecent = Number(r.jobsKeptRecent ?? 0);
  const durationMs = Number(r.durationMs ?? 0);
  const recentCutoffIso = r.recentCutoffIso ? new Date(r.recentCutoffIso) : null;

  return (
    <Collapsible
      isOpen={isOpen}
      onOpenChange={onToggle}
      trigger={
        <HStack gap={3} vAlign="center" wrap="wrap">
          <StatusDot variant={hasError ? "error" : "success"} label={hasError ? "Failed" : "OK"} />
          <VStack gap={0.5}>
            <Text weight="semibold">Ran {fmtSince(r.ranAt)}</Text>
            <Text type="supporting">{fmtDateTimeFull(r.ranAt)}</Text>
          </VStack>
          <HStack gap={2} vAlign="center" wrap="wrap">
            <Token size="sm" label={isManual ? "Manual run" : "Scheduled sync"} />
            <Text color="secondary" hasTabularNumbers>
              {hasError ? "Failed · " : ""}
              {written.toLocaleString()} jobs added
            </Text>
          </HStack>
        </HStack>
      }
    >
      <VStack gap={4} paddingBlock={3}>
        <MetadataList columns="multi">
          <MetadataListItem label="Duration">
            <Text hasTabularNumbers>{fmtDuration(durationMs)}</Text>
          </MetadataListItem>
          <MetadataListItem label="Boards checked">
            <Text hasTabularNumbers>{scanned.toLocaleString()}</Text>
          </MetadataListItem>
          <MetadataListItem label="Postings read">
            <Text hasTabularNumbers>{fetched.toLocaleString()}</Text>
          </MetadataListItem>
          <MetadataListItem label="Kept recent">
            <Text hasTabularNumbers>{keptRecent.toLocaleString()}</Text>
          </MetadataListItem>
          <MetadataListItem label="Ran at">
            <Text hasTabularNumbers>{fmtDateTimeFull(r.ranAt)}</Text>
          </MetadataListItem>
          <MetadataListItem label="Recent cutoff">
            <Text hasTabularNumbers>{recentCutoffIso ? fmtDateTimeFull(recentCutoffIso) : "N/A"}</Text>
          </MetadataListItem>
        </MetadataList>

        {hasError && (
          <Banner
            status="error"
            title="Error"
            description={
              <Text type="code" wordBreak="break-all">
                {r.error || "Failure recorded. Check ingestion function logs for details."}
              </Text>
            }
          />
        )}
      </VStack>
    </Collapsible>
  );
}

export default function FetchHistory({ user }: { user: AuthUser }) {
  const [runs, setRuns] = useState<FetchRun[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    const ref = collection(db, "users", ADMIN_UID, "syncRuns");
    const q = query(ref, orderBy("ranAt", "desc"), limit(60));
    return onSnapshot(
      q,
      (snap) => {
        setRuns(snap.docs.map((d): FetchRun => ({ id: d.id, ...d.data() })));
        setLoadError(null);
        setIsLoaded(true);
      },
      (err) => {
        console.error(err);
        setLoadError("Sync history could not be loaded. Reload the page to try again.");
        setIsLoaded(true);
      }
    );
  }, [user?.uid]);

  /* ── Chart data ──────────────────────────────────────── */
  const chartData = useMemo<SyncChartPoint[]>(() => {
    return [...runs]
      .reverse()
      .flatMap((r) => {
        if (!hasToDate(r.ranAt)) return [];
        const d = r.ranAt.toDate();
        const label = d.toLocaleString("en-US", {
          timeZone: "America/Los_Angeles",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        return [{
          label,
          written: Number(r.jobsWritten ?? r.updated ?? 0),
          scanned: Number(r.scanned ?? 0),
          fetched: Number(r.jobsFetched ?? 0),
        }];
      });
  }, [runs]);

  const totalJobsWritten = useMemo(
    () => chartData.reduce((sum, d) => sum + d.written, 0),
    [chartData]
  );

  return (
    <VStack gap={8} paddingBlock={6}>
      <VStack gap={1}>
        <Heading level={1}>Sync history</Heading>
        <Text color="secondary">Activity log for your background ingestion runs.</Text>
      </VStack>

      {loadError && <Banner status="error" title="Could not load sync history" description={loadError} />}

      {/* ═══ ANALYTICS CHART ═══ */}
      {chartData.length > 1 && (
        <Card>
          <VStack gap={4}>
            <VStack gap={1}>
              <Heading level={2}>Jobs added per sync</Heading>
              <HStack gap={2} vAlign="end">
                <Text type="large" weight="semibold" hasTabularNumbers>
                  {totalJobsWritten.toLocaleString()}
                </Text>
                <Text type="supporting">jobs written in the last {chartData.length} runs</Text>
              </HStack>
            </VStack>
            {/* recharts needs a sized box to measure; the chart is an illustration with its own SVG. */}
            <div className="h-56 w-full" role="img" aria-label={`Jobs written per sync, ${totalJobsWritten.toLocaleString()} in total`}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 5, right: 5, left: -20, bottom: 5 }}>
                  <defs>
                    <linearGradient id="colorJobs" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={SERIES_COLOR} stopOpacity={0.2} />
                      <stop offset="95%" stopColor={SERIES_COLOR} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={GRID_COLOR} vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS_COLOR }} axisLine={false} tickLine={false} minTickGap={24} />
                  <YAxis tick={{ fontSize: 11, fill: AXIS_COLOR }} axisLine={false} tickLine={false} allowDecimals={false} />
                  <Tooltip content={<CustomTooltip />} cursor={{ stroke: GRID_COLOR }} />
                  <Area
                    type="monotone"
                    dataKey="written"
                    stroke={SERIES_COLOR}
                    strokeWidth={2}
                    fill="url(#colorJobs)"
                    name="Jobs written"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </VStack>
        </Card>
      )}

      <Section padding={0}>
        <VStack gap={3}>
          <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
            <Heading level={2}>Activity log</Heading>
            <HStack gap={2} vAlign="center">
              <StatusDot variant="success" label="Live" />
              <Text type="supporting">Updates live</Text>
            </HStack>
          </HStack>
          <Divider />

          {!isLoaded ? (
            <VStack gap={4} paddingBlock={2}>
              {[0, 1, 2, 3, 4].map((i) => (
                <VStack key={i} gap={1.5}>
                  <Skeleton width="40%" height={16} index={i} />
                  <Skeleton width="25%" height={12} index={i} />
                </VStack>
              ))}
            </VStack>
          ) : runs.length === 0 ? (
            !loadError && (
              <EmptyState
                title="No sync runs yet"
                description="Runs appear here as soon as the first sync finishes."
                headingLevel={3}
                actions={<Button label="Go to feeds" href="/feeds" />}
              />
            )
          ) : (
            <VStack gap={0}>
              {runs.map((r, i) => (
                <VStack key={r.id} gap={0}>
                  {i > 0 && <Divider />}
                  <VStack paddingBlock={2}>
                    <RunRow run={r} isOpen={openId === r.id} onToggle={(open) => setOpenId(open ? r.id : null)} />
                  </VStack>
                </VStack>
              ))}
            </VStack>
          )}

          {runs.length > 0 && (
            <>
              <Divider />
              <Text type="supporting" justify="center">Showing the last 60 runs</Text>
            </>
          )}
        </VStack>
      </Section>
    </VStack>
  );
}
