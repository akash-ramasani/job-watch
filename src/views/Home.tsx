"use client";

import React, { useEffect, useState } from "react";
import { collection, query, orderBy, getDocs } from "firebase/firestore";
import { Bell, Rss, SlidersHorizontal } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { Link } from "@astryxdesign/core/Link";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { VStack } from "@astryxdesign/core/Stack";
import { Table, proportional } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { db } from "../firebase";
import { ADMIN_UID } from "../lib/constants";
import dynamic from "next/dynamic";

// Leaflet reads `window` when imported, so the map loads in the browser only.
const HeroUSMap = dynamic(() => import("../components/HeroUSMap"), { ssr: false });
import HeroOverlays from "../components/HeroOverlays";
import SpeedCard from "../components/SpeedCard";
import type { AuthUser, FirestoreDate, UserMeta } from "../types";
import type { BubblePositions } from "../types/landing";

interface Feature {
  icon: React.ReactNode;
  title: string;
  description: string;
}

/** `interestedUsers/{id}`: someone who asked about JobWatch on the landing page. */
interface InterestedUser {
  id: string;
  name?: string;
  email?: string;
  submittedAt?: FirestoreDate;
}

interface HomeProps {
  user: AuthUser | null;
  userMeta: UserMeta | null;
}

/* ── Feature data ──────────────────────────────────────────── */

const FEATURES: Feature[] = [
  {
    icon: <Rss size={20} aria-hidden="true" />,
    title: "Smart tracking",
    description: "Automatically sync job listings from Greenhouse, AshbyHQ, Lever, Workable, SmartRecruiters, BambooHR, Workday and Oracle Cloud boards. Never miss a new posting again.",
  },
  {
    icon: <Bell size={20} aria-hidden="true" />,
    title: "Real-time alerts",
    description: "Get push notifications on desktop and mobile the moment new jobs match your tracked companies.",
  },
  {
    icon: <SlidersHorizontal size={20} aria-hidden="true" />,
    title: "Powerful filters",
    description: "Filter and sort by company, title keywords, and location. Find exactly the role you're looking for.",
  },
];

/** A stored date in epoch milliseconds, for Timestamp. */
function toMillis(timestamp: FirestoreDate | undefined): number | null {
  if (!timestamp) return null;
  const date = typeof timestamp === "object" && "toDate" in timestamp ? timestamp.toDate() : new Date(timestamp);
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : null;
}

/* ── Component ─────────────────────────────────────────────── */

export default function Home({ user, userMeta }: HomeProps) {
  const isAdmin = user?.uid === ADMIN_UID;

  const [interestedUsers, setInterestedUsers] = useState<InterestedUser[]>([]);
  const [loadingInterested, setLoadingInterested] = useState(true);
  const [interestedError, setInterestedError] = useState(false);
  const [bubblePositions, setBubblePositions] = useState<BubblePositions>({});

  useEffect(() => {
    if (!isAdmin) return;

    async function fetchInterestedUsers() {
      try {
        const q = query(collection(db, "interestedUsers"), orderBy("submittedAt", "desc"));
        const snapshot = await getDocs(q);
        const users = snapshot.docs.map((doc): InterestedUser => ({
          id: doc.id,
          ...doc.data(),
        }));
        setInterestedUsers(users);
        setInterestedError(false);
      } catch (err) {
        console.error("Failed to fetch interested users:", err);
        setInterestedError(true);
      } finally {
        setLoadingInterested(false);
      }
    }
    fetchInterestedUsers();
  }, [isAdmin]);

  return (
    <>
      {/* ═══ HERO: full-bleed live map of open jobs by city, with its overlays ═══ */}
      <section
        aria-label="Open jobs by city"
        className="relative left-1/2 flex min-h-svh w-screen -translate-x-1/2 items-center overflow-hidden"
      >
        <Heading level={1} className="sr-only">Dashboard</Heading>
        <div className="absolute inset-0 z-0">
          <HeroUSMap realtime interactive onBubblePositions={setBubblePositions} />
        </div>

        {/* Overlays: onboarding prompt, map legend, live counter strip */}
        <HeroOverlays user={user} userMeta={userMeta} bubblePositions={bubblePositions} />
      </section>

      <VStack gap={10} paddingBlock={8}>
        {/* ═══ SPEED: minutes from published to submitted, by stage and board ═══ */}
        <SpeedCard uid={user?.uid} showEmpty={isAdmin} />

        {/* ═══ ADMIN: people who asked about JobWatch ═══ */}
        {isAdmin && (
          <VStack gap={4} as="section" aria-labelledby="interested-heading">
            <VStack gap={1}>
              <Heading level={2} id="interested-heading">People who expressed interest in JobWatch</Heading>
              <Text type="supporting" color="secondary">Reach out to welcome them.</Text>
            </VStack>

            {interestedError ? (
              <Banner status="error" title="Could not load the interest list" description="Reload the page to try again." />
            ) : (
              <Card padding={0}>
                {loadingInterested ? (
                  <VStack gap={3} padding={4} aria-busy="true" aria-label="Loading">
                    {[0, 1, 2].map((i) => <Skeleton key={i} height={20} index={i} />)}
                  </VStack>
                ) : (
                  <div className="overflow-x-auto">
                    <Table<InterestedUser & Record<string, unknown>>
                      data={interestedUsers as (InterestedUser & Record<string, unknown>)[]}
                      idKey="id"
                      hasHover
                      emptyState={<EmptyState title="No interests captured yet" description="People who ask about JobWatch on the landing page show up here." headingLevel={3} isCompact />}
                      columns={[
                        { key: "name", header: "Name", width: proportional(1, { minWidth: 140 }), renderCell: (e) => <Text weight="semibold">{e.name || "N/A"}</Text> },
                        { key: "email", header: "Email", width: proportional(1, { minWidth: 200 }), renderCell: (e) => (e.email ? <Link href={`mailto:${e.email}`}>{e.email}</Link> : <Text color="secondary">N/A</Text>) },
                        {
                          key: "submittedAt",
                          header: "Submitted",
                          width: proportional(1, { minWidth: 160 }),
                          renderCell: (e) => {
                            const ms = toMillis(e.submittedAt);
                            return ms === null ? <Text color="secondary">N/A</Text> : <Timestamp value={ms} format="date_time" />;
                          },
                        },
                      ]}
                    />
                  </div>
                )}
              </Card>
            )}
          </VStack>
        )}

        {/* ═══ FEATURE HIGHLIGHTS ═══ */}
        <VStack gap={6} as="section" aria-labelledby="features-heading">
          <Heading level={2} id="features-heading">Everything you need to land your next role</Heading>
          <Grid columns={{ minWidth: 240, max: 3 }} gap={6}>
            {FEATURES.map((f) => (
              <VStack key={f.title} gap={2}>
                <span className="text-accent">{f.icon}</span>
                <Heading level={3}>{f.title}</Heading>
                <Text color="secondary">{f.description}</Text>
              </VStack>
            ))}
          </Grid>
        </VStack>
      </VStack>
    </>
  );
}
