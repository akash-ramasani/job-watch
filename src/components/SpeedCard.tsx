"use client";

import React, { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Heading } from "@astryxdesign/core/Heading";
import { VStack } from "@astryxdesign/core/Stack";
import { Table, proportional } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import type { FirestoreDate } from "../types";

// The stage clock (functions/lib/stageClock.cjs): minutes from a job being
// published to the application being submitted, by stage, per board.
// Reads users/{uid}/syncState/stageClock.

type BoardId = "all" | "greenhouse" | "ashby" | "workday" | "lever" | "rippling";
type StageId = "seen" | "scored" | "started" | "submitted";

/** Minutes spent in one stage: median and 90th percentile. */
interface StageStat {
  p50: number;
  p90: number;
}

/** One board's timings: a stat per stage, the total, and counts. */
interface BoardStats extends Partial<Record<StageId | "total", StageStat>> {
  /** Applications counted. */
  n?: number;
  /** Applications over 24 hours, left out of the timings. */
  late?: number;
}

type BoardTimings = Partial<Record<BoardId, BoardStats>>;

/** `users/{uid}/syncState/stageClock`. */
export interface StageClockData {
  last7?: BoardTimings;
  /** Keyed by Pacific day ("2026-12-05"). */
  days?: Record<string, BoardTimings>;
  updatedAt?: FirestoreDate;
}

const BOARDS: [BoardId, string][] = [
  ["all", "All boards"],
  ["greenhouse", "Greenhouse"],
  ["ashby", "Ashby"],
  ["workday", "Workday"],
  ["lever", "Lever"],
  ["rippling", "Rippling"],
];
const STAGES: [StageId, string][] = [
  ["seen", "Published to seen"],
  ["scored", "Seen to scored"],
  ["started", "Scored to started"],
  ["submitted", "Started to submitted"],
];
const DAY_MS = 86400000;
const pacificDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });

/** The last 7 Pacific day keys, oldest first. */
function lastSevenDays(nowMs: number): string[] {
  const keys: string[] = [];
  for (let i = 0; keys.length < 7 && i < 10; i++) {
    const k = pacificDay.format(new Date(nowMs - i * DAY_MS));
    if (!keys.includes(k)) keys.push(k);
  }
  return keys.reverse();
}

const known = (s: StageStat | null | undefined): s is StageStat => !!s && Number.isFinite(s.p50);
const shortDay = (key: string): string => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** "6.4 (17)": median, then the 90th percentile; "n/a" when the stage is unknown. */
function StageCell({ stage, slowest }: { stage: StageStat | undefined; slowest?: boolean }) {
  if (!known(stage)) return <Text color="disabled">n/a</Text>;
  const value = (
    <Text hasTabularNumbers color="primary" weight={slowest ? "semibold" : undefined}>
      {stage.p50.toFixed(1)} <Text color="secondary" hasTabularNumbers>({Math.round(stage.p90)})</Text>
    </Text>
  );
  if (!slowest) return value;
  // The slowest stage: a muted accent wash, and a word for screen readers (color is not the only signal).
  return (
    <span className="inline-block rounded-sm bg-accent-muted px-2 py-0.5">
      {value}<span className="sr-only"> (slowest stage)</span>
    </span>
  );
}

/** One bar per day: the median total that day. An empty day keeps its place. */
function DayBars({ days, dayKeys, board }: { days: StageClockData["days"]; dayKeys: string[]; board: BoardId }) {
  const values: (number | null)[] = dayKeys.map((k) => { const t = days?.[k]?.[board]?.total; return known(t) ? t.p50 : null; });
  const max = Math.max(0, ...values.filter((v): v is number => v !== null));
  if (!max) return <Text color="disabled">n/a</Text>;
  return (
    <div className="flex h-7 items-end gap-0.5" role="img" aria-label={`Median total by day: ${dayKeys.map((k, i) => { const v = values[i]; return `${shortDay(k)} ${v === null ? "none" : v.toFixed(1)}`; }).join(", ")}`}>
      {values.map((v, i) => (
        <div key={dayKeys[i]} className="group relative flex h-full w-3 items-end">
          {v === null
            ? <div className="h-px w-full bg-muted" />
            /* The bar's height is the day's share of the week's highest median. */
            : <div className="w-full rounded-t-sm bg-accent opacity-80 group-hover:opacity-100" style={{ height: `${Math.max(8, (v / max) * 100)}%` }} />}
          <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-surface px-2 py-1 shadow-md group-hover:block">
            <Text type="supporting" color="primary" hasTabularNumbers>{shortDay(dayKeys[i])}: {v === null ? "none" : `${v.toFixed(1)} min`}</Text>
          </div>
        </div>
      ))}
    </div>
  );
}

/** A stored date as a Date: a Firestore Timestamp, or anything `new Date` reads. */
function toDate(value: FirestoreDate | undefined): Date | null {
  if (!value) return null;
  if (typeof value === "object" && "toDate" in value) return value.toDate();
  return new Date(value);
}

interface SpeedProps {
  data: StageClockData | null;
  nowMs: number;
}

type SpeedRow = { id: BoardId; label: string; s: BoardStats | undefined };

export function SpeedTable({ data, nowMs }: SpeedProps) {
  const dayKeys = lastSevenDays(nowMs);
  const rows: SpeedRow[] = BOARDS.map(([id, label]) => ({ id, label, s: data?.last7?.[id] })).filter((r) => r.id === "all" || r.s);
  const updated = toDate(data?.updatedAt);
  const late = data?.last7?.all?.late || 0;
  const slowestOf = (s: BoardStats | undefined): StageId | undefined =>
    STAGES.map(([k]) => k).filter((k) => known(s?.[k])).sort((a, b) => (s?.[b]?.p50 ?? 0) - (s?.[a]?.p50 ?? 0))[0];
  return (
    <Card padding={0}>
      <div className="overflow-x-auto">
        <Table<SpeedRow>
          data={rows}
          idKey="id"
          density="balanced"
          hasHover
          columns={[
            { key: "label", header: "Board", width: proportional(1, { minWidth: 120 }), renderCell: (r) => <Text weight="semibold">{r.label}</Text> },
            { key: "n", header: "Applications", align: "end", renderCell: (r) => <Text hasTabularNumbers>{r.s?.n ?? 0}</Text> },
            ...STAGES.map(([k, label]) => ({
              key: k,
              header: label,
              align: "end" as const,
              renderCell: (r: SpeedRow) => <StageCell stage={r.s?.[k]} slowest={k === slowestOf(r.s)} />,
            })),
            { key: "total", header: "Total", align: "end", renderCell: (r) => <StageCell stage={r.s?.total} /> },
            { key: "days", header: "Total by day", renderCell: (r) => <DayBars days={data?.days} dayKeys={dayKeys} board={r.id} /> },
          ]}
        />
      </div>
      <div className="border-t border-border px-4 py-3">
        <Text type="supporting" color="secondary">
          Minutes: median (90th percentile). The slowest stage in each row is marked. Bars: {shortDay(dayKeys[0])} to {shortDay(dayKeys[6])}.
          {late > 0 && ` ${late} over 24 hours left out.`}
          {updated && <> Updated <Timestamp value={updated.getTime()} format="date_time" />.</>}
        </Text>
      </div>
    </Card>
  );
}

export function SpeedSection({ data, nowMs }: SpeedProps) {
  const empty = !data || !data.last7 || !data.last7.all;
  return (
    <VStack gap={4} as="section" aria-labelledby="speed-heading">
      <VStack gap={1}>
        <Heading level={2} id="speed-heading">From published to submitted</Heading>
        <Text type="supporting" color="secondary">Where the minutes went, last 7 days.</Text>
      </VStack>
      {empty
        ? <Card><EmptyState title="No timings yet" description="Timings appear here once applications are submitted." headingLevel={3} isCompact /></Card>
        : <SpeedTable data={data} nowMs={nowMs} />}
    </VStack>
  );
}

/** Shown once the timings exist; with showEmpty, also before that. */
export default function SpeedCard({ uid, showEmpty = false }: { uid: string | null | undefined; showEmpty?: boolean }) {
  const [state, setState] = useState<{ loaded: boolean; data: StageClockData | null }>({ loaded: false, data: null });
  const [nowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(
      doc(db, "users", uid, "syncState", "stageClock"),
      (d) => setState({ loaded: true, data: d.exists() ? (d.data() as StageClockData) : null }),
      () => setState({ loaded: true, data: null }),
    );
  }, [uid]);
  if (!uid || !state.loaded) return null;
  if (!state.data && !showEmpty) return null;
  return <SpeedSection data={state.data} nowMs={nowMs} />;
}
