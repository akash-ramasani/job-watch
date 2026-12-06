"use client";

import { useEffect, useMemo, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { Plus } from "lucide-react";
import { HStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Link } from "@astryxdesign/core/Link";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { useDataCache } from "../contexts/DataCacheContext";
import { db } from "../firebase";
import { ADMIN_UID } from "../lib/constants";
import { isRelatedJob, useJobTypes, needsSponsorship } from "../lib/jobRelevance";
import type { AuthUser, JobScoreEntry, UserMeta } from "../types";
import type { BubblePositions, RecentJob, RecentJobsDoc } from "../types/landing";

/** The map legend: bubble size by jobs in a city. Sizes follow radiusFor in HeroUSMap. */
const LEGEND: { label: string; size: string }[] = [
  { label: "25+", size: "h-1.5 w-1.5" },
  { label: "50+", size: "h-2 w-2" },
  { label: "100+", size: "h-2.5 w-2.5" },
  { label: "200+", size: "h-3 w-3" },
];

/* ── Hero overlays: the quiet surfaces over the dashboard map ── */

export interface HeroOverlaysProps {
  user?: AuthUser | null;
  userMeta?: UserMeta | null;
  /** Screen positions of the map's bubbles (from HeroUSMap), keyed by "City|ST". */
  bubblePositions?: BubblePositions;
}

export default function HeroOverlays({ user, userMeta }: HeroOverlaysProps) {
  /* ── Live job feed (most recent 20 related to this user) ── */
  // Reads the shared recentJobs list (one document, newest first) and keeps
  // only jobs related to this user, like the Jobs page does.
  const [allRecent, setAllRecent] = useState<RecentJob[]>([]);
  const [myScores, setMyScores] = useState<Record<string, JobScoreEntry>>({});
  const jobTypes = useJobTypes(user?.uid);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, "users", ADMIN_UID, "aggregations", "recentJobs"),
      (snap) => {
        const jobs = (snap.data() as RecentJobsDoc | undefined)?.jobs;
        setAllRecent(Array.isArray(jobs) ? jobs : []);
      },
      (err) => console.warn("HeroOverlays: recent jobs subscription failed", err),
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(
      doc(db, "users", user.uid, "aggregations", "myJobScores"),
      (snap) => setMyScores((snap.data() as { scores?: Record<string, JobScoreEntry> } | undefined)?.scores || {}),
      () => setMyScores({}),
    );
  }, [user?.uid]);

  // Live totals for the counter strip: companies with open roles and open
  // postings, from the shared rollups every signed-in user can read.
  const { getCompanyStats, getMapClusters } = useDataCache();
  const [live, setLive] = useState<{ loaded: boolean; failed: boolean; companies: number; jobs: number }>({ loaded: false, failed: false, companies: 0, jobs: 0 });
  useEffect(() => {
    let cancelled = false;
    // Through the shared cache: the Jobs page and the map ask for the same two
    // documents, so one read serves them all.
    Promise.all([getCompanyStats(), getMapClusters()]).then(([companies, clusters]) => {
      if (cancelled) return;
      setLive({
        loaded: true,
        failed: false,
        companies: Number(companies?.totalCompanies) || 0,
        jobs: Number(clusters?.totalJobs) || 0,
      });
    }).catch((err) => {
      console.warn("HeroOverlays: live totals failed", err);
      if (!cancelled) setLive((prev) => ({ ...prev, loaded: true, failed: true }));
    });
    return () => { cancelled = true; };
  }, [getCompanyStats, getMapClusters]);

  const recentJobs = useMemo(
    () => (jobTypes === null ? [] : allRecent.filter((j) => isRelatedJob(j, myScores[j.id], jobTypes, { needsSponsorship: needsSponsorship(userMeta) })).slice(0, 20)),
    [allRecent, myScores, jobTypes, userMeta]
  );

  const isEmpty = recentJobs.length === 0;

  // Quiet surfaces over the map: the theme's surface, a hairline border, a low shadow.
  const surface = "pointer-events-auto rounded-full border border-border bg-surface shadow-sm";

  return (
    <div className="hero-overlays pointer-events-none absolute inset-0 z-20">
      <div className="relative mx-auto flex h-full w-full max-w-7xl flex-col gap-4 px-4 pb-14 pt-6 sm:px-6 lg:px-8">
        <div className="flex-1" />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
          {/* Onboarding prompt while the user has no related jobs yet */}
          <div className="order-2 flex w-full flex-col items-start gap-2 sm:order-1 sm:max-w-xs">
            {isEmpty && (
              <div className={`${surface} px-3 py-1.5`}>
                <HStack gap={1.5} align="center">
                  <Plus size={16} aria-hidden="true" className="text-accent" />
                  <Link href="/feeds" type="supporting" weight="semibold">Add your first company in 30 seconds</Link>
                </HStack>
              </div>
            )}
          </div>

          {/* Map legend */}
          <div className="order-1 hidden justify-end sm:order-2 sm:flex">
            <div className={`${surface} px-3 py-1.5`} role="group" aria-label="Map legend: open jobs per city">
              <HStack gap={3} align="center">
                <Text type="supporting" color="secondary">Jobs per city</Text>
                {LEGEND.map((l) => (
                  <HStack key={l.label} gap={1} align="center">
                    <span aria-hidden="true" className={`${l.size} rounded-full bg-accent`} />
                    <Text type="supporting" color="secondary" hasTabularNumbers>{l.label}</Text>
                  </HStack>
                ))}
              </HStack>
            </div>
          </div>
        </div>

        {/* Live counter strip */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center px-4">
          <div className="max-w-full rounded-full border border-border bg-surface px-3 py-1 shadow-sm" aria-live="polite">
            {!live.loaded ? (
              <Skeleton width={260} height={16} radius="rounded" />
            ) : live.failed ? (
              <Text type="supporting" color="secondary">Live totals are unavailable right now</Text>
            ) : (
              <HStack gap={1.5} align="center" wrap="wrap" justify="center">
                <StatusDot variant="success" label="Monitoring" />
                <Text type="supporting" color="secondary">
                  Right now monitoring{" "}
                  <Text type="supporting" color="primary" weight="semibold" hasTabularNumbers>{live.companies.toLocaleString()}</Text>
                  {" "}companies with open roles ·{" "}
                  <Text type="supporting" color="primary" weight="semibold" hasTabularNumbers>{live.jobs.toLocaleString()}</Text>
                  {" "}open postings
                </Text>
              </HStack>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
