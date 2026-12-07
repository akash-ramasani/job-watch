"use client";

import { useState } from "react";
import { ADMIN_UID } from "../lib/constants";
import dynamic from "next/dynamic";

// Leaflet reads `window` when imported, so the map loads in the browser only.
const HeroUSMap = dynamic(() => import("../components/HeroUSMap"), { ssr: false });
import HeroOverlays from "../components/HeroOverlays";
import SpeedCard from "../components/SpeedCard";
import AtWorkTicker from "../components/AtWorkTicker";
import type { AuthUser, UserMeta } from "../types";
import type { BubblePositions } from "../types/landing";
import DotField from "../components/DotField";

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
      {/* ═══ HERO SECTION ═══ (sibling of page-wrapper so it can extend behind the nav cleanly) */}
      <section className="relative overflow-hidden -mt-[62px] pt-[62px] left-1/2 right-1/2 -ml-[50vw] -mr-[50vw] w-screen min-h-[100svh] sm:min-h-screen flex items-center">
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
