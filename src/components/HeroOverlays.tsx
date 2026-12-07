"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { ADMIN_UID } from "../lib/constants";
import { isRelatedJob, useJobTypes, needsSponsorship } from "../lib/jobRelevance";
import type { AuthUser, FirestoreDate, JobScoreEntry, UserMeta } from "../types";
import type { BubblePosition, BubblePositions, CompanyStatsDoc, MapClustersDoc, RecentJob, RecentJobsDoc } from "../types/landing";

/* ── Utility helpers ──────────────────────────────────────── */

function timeOfDayClass(hour: number): string {
  // Returns a subtle backdrop gradient tint based on hour of day
  if (hour >= 5 && hour < 11) return "hero-tint-morning";
  if (hour >= 11 && hour < 17) return "hero-tint-day";
  if (hour >= 17 && hour < 21) return "hero-tint-sunset";
  return "hero-tint-night";
}

/* ── Hero Overlays — all floating glass cards over the map ── */

export interface HeroOverlaysProps {
  user?: AuthUser | null;
  userMeta?: UserMeta | null;
  /** Screen positions of the map's bubbles (from HeroUSMap), keyed by "City|ST". */
  bubblePositions?: BubblePositions;
}

// Stable default, so the memo that reads the positions is not reset on every render.
export default function HeroOverlays({ user, userMeta }: HeroOverlaysProps) {

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const hour = now.getHours();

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

  const recentJobs = useMemo(
    () => (jobTypes === null ? [] : allRecent.filter((j) => isRelatedJob(j, myScores[j.id], jobTypes, { needsSponsorship: needsSponsorship(userMeta) })).slice(0, 20)),
    [allRecent, myScores, jobTypes, userMeta]
  );

  // Pulse when a new related job arrives: the newest job's id changes.
  const flashKey = recentJobs[0]?.id || "none";

  const isEmpty = recentJobs.length === 0;

  return (
    <div className={`hero-overlays pointer-events-none absolute inset-0 z-20 ${timeOfDayClass(hour)}`}>
      {/* Flash on new job */}
      <AnimatePresence>
        <motion.div
          key={flashKey}
          initial={{ opacity: 0.35 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 1.2 }}
          className="absolute inset-0 bg-emerald-200/30 pointer-events-none"
        />
      </AnimatePresence>

      <div className="relative h-full w-full mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-20 pb-16 sm:pb-14 flex flex-col gap-4">

        {/* ── MIDDLE FLEX SPACE (kept for vertical layout) ───── */}
        <div className="flex-1" />

        {/* ── BOTTOM ROW ───────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
          {/* LEFT cluster: onboarding pill when the user has nothing yet */}
          <div className="flex flex-col items-start gap-2 w-full sm:max-w-[300px] order-2 sm:order-1">
            {isEmpty && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: 0.3 }}
                className="pointer-events-auto rounded-full bg-white/80 backdrop-blur-xl border border-indigo-100 shadow-lg px-4 py-2 text-xs font-bold text-indigo-700 flex items-center gap-2"
              >
                <span>👋</span>
                <Link href="/feeds" className="hover:text-indigo-900">
                  Add your first company in 30 seconds →
                </Link>
              </motion.div>
            )}
          </div>

          {/* Right cluster: map legend */}
          <div className="flex items-center sm:items-end justify-end gap-3 order-1 sm:order-2">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.4 }}
              className="hidden sm:flex pointer-events-auto rounded-full bg-white/70 backdrop-blur-xl border border-white/60 shadow-md px-3 py-1.5 text-[10px] font-semibold text-gray-600 items-center gap-3"
            >
              <span className="flex items-center gap-1">
                <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" /> 25+
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-indigo-500" /> 50+
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" /> 100+
              </span>
              <span className="flex items-center gap-1">
                <span className="h-3 w-3 rounded-full bg-indigo-500" /> 200+
              </span>
            </motion.div>
          </div>
        </div>

      </div>

      <style>{`
        @keyframes hero-wave {
          0%, 60%, 100% { transform: rotate(0deg); }
          10% { transform: rotate(14deg); }
          20% { transform: rotate(-8deg); }
          30% { transform: rotate(14deg); }
          40% { transform: rotate(-4deg); }
          50% { transform: rotate(10deg); }
        }
        .animate-wave { animation: hero-wave 2.4s ease-in-out infinite; display: inline-block; }

        /* Time-of-day tint overlays applied to the hero-overlays root */
        .hero-tint-morning::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(254,243,199,0.20) 0%, transparent 60%);
        }
        .hero-tint-day::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(219,234,254,0.18) 0%, transparent 60%);
        }
        .hero-tint-sunset::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(254,215,170,0.22) 0%, transparent 60%);
        }
        .hero-tint-night::before {
          content: ""; position: absolute; inset: 0; pointer-events: none;
          background: linear-gradient(180deg, rgba(199,210,254,0.18) 0%, transparent 60%);
        }

        @media (prefers-reduced-motion: reduce) {
          .animate-wave { animation: none; }
        }
      `}</style>
    </div>
  );
}
