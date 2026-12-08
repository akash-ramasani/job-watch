"use client";

import { useState } from "react";
import { ADMIN_UID } from "../lib/constants";
import dynamic from "next/dynamic";
import { BootHold } from "../components/auth/guards";

// Leaflet reads `window` when imported, so the map loads in the browser only.
// Until its code is in, the boot splash waits for it too (BootHold).
const HeroUSMap = dynamic(() => import("../components/HeroUSMap"), { ssr: false, loading: () => <BootHold name="map code" /> });
import HeroOverlays from "../components/HeroOverlays";
import SpeedCard from "../components/SpeedCard";
import AtWorkTicker from "../components/AtWorkTicker";
import type { AuthUser, UserMeta } from "../types";
import type { BubblePositions } from "../types/landing";
import DotField from "../components/DotField";
import { HeroSection } from "../components/landing/optimus";

interface HomeProps {
  user: AuthUser | null;
  userMeta: UserMeta | null;
}

/* ── Component ─────────────────────────────────────────────── */

export default function Home({ user, userMeta }: HomeProps) {
  const isAdmin = user?.uid === ADMIN_UID;

  const [bubblePositions, setBubblePositions] = useState<BubblePositions>({});

  return (
    <>
      {/* ═══ HERO ═══ the landing page's (its globe, rotating word, numbers), full width and under the header as
          there; its buttons go to this person's jobs and applications. */}
      <div className="relative left-1/2 right-1/2 -ml-[50vw] -mr-[50vw] -mt-20 w-screen bg-background text-foreground">
        <HeroSection primaryHref="/jobs" primaryLabel="See your jobs" secondaryHref="/applications" secondaryLabel="Your applications" />
      </div>

      {/* ═══ MAP ═══ the live US map with its overlays, as it was, under the hero. */}
      <section className="relative overflow-hidden left-1/2 right-1/2 -ml-[50vw] -mr-[50vw] w-screen min-h-[100svh] sm:min-h-screen flex items-center">
        <DotField />

        {/* Full-bleed real-time animated US map backdrop */}
        <div className="absolute inset-0 z-0 opacity-90">
          <HeroUSMap realtime interactive onBubblePositions={setBubblePositions} />
        </div>

        {/* All floating overlays: greeting, stats, live ticker, next-up, alert health, FAB, legend, counter */}
        <HeroOverlays user={user} userMeta={userMeta} bubblePositions={bubblePositions} />
      </section>

      {/* Pinned to the bottom of the window until this spot scrolls into view (after ramp.com). */}
      <AtWorkTicker user={user} userMeta={userMeta} />

      <div className="page-wrapper !space-y-16">

      {/* ═══ SPEED: minutes from published to submitted, by stage and board ═══ */}
      <SpeedCard uid={user?.uid} showEmpty={isAdmin} />

      </div>
    </>
  );
}
