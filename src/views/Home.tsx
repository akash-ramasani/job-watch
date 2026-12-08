"use client";

import { useState, useSyncExternalStore } from "react";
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

// The map is for wide screens: below 768px it is not shown, and its code (Leaflet) is not even loaded.
const WIDE = "(min-width: 768px)";
const subscribeWide = (fn: () => void) => { const mq = window.matchMedia(WIDE); mq.addEventListener("change", fn); return () => mq.removeEventListener("change", fn); };
const readWide = () => window.matchMedia(WIDE).matches;

interface HomeProps {
  user: AuthUser | null;
  userMeta: UserMeta | null;
}

/* ── Component ─────────────────────────────────────────────── */

export default function Home({ user, userMeta }: HomeProps) {
  const isAdmin = user?.uid === ADMIN_UID;

  const [bubblePositions, setBubblePositions] = useState<BubblePositions>({});
  const wide = useSyncExternalStore(subscribeWide, readWide, () => false);

  return (
    <>
      {/* ═══ HERO ═══ the landing page's (its globe, rotating word, numbers), full width and under the header as
          there; its buttons go to this person's jobs and applications. */}
      <div className="relative left-1/2 right-1/2 -ml-[50vw] -mr-[50vw] -mt-20 w-screen bg-background text-foreground">
        <HeroSection primaryHref="/jobs" primaryLabel="See your jobs" secondaryHref="/applications" secondaryLabel="Your applications" />
      </div>

      {/* ═══ MAP ═══ the live US map with its overlays, under the hero, in the site's look: a section heading as the
          landing page's, a flat ink map on the page colour. Wide screens only. */}
      {wide && (
      <section className="relative left-1/2 right-1/2 -ml-[50vw] -mr-[50vw] w-screen border-t border-foreground/10 bg-background text-foreground">
        {/* The heading above the map, as the landing page's sections open (not over the map). */}
        <div className="mx-auto max-w-[1400px] px-6 pt-24 lg:px-12 lg:pt-32">
          <span className="mb-6 inline-flex items-center gap-3 font-mono text-sm text-muted-foreground"><span className="h-px w-8 bg-foreground/30" />Live map</span>
          <h2 className="font-display text-4xl tracking-tight lg:text-6xl">Where the roles are.<br /><span className="text-muted-foreground">Updated as they post.</span></h2>
        </div>
        <div className="relative h-[82vh] min-h-[560px] overflow-hidden">
          <DotField />

          {/* Full-bleed real-time animated US map backdrop */}
          <div className="absolute inset-0 z-0 opacity-90">
            <HeroUSMap realtime interactive onBubblePositions={setBubblePositions} />
          </div>

          {/* All floating overlays: greeting, stats, live ticker, next-up, alert health, FAB, legend, counter */}
          <HeroOverlays user={user} userMeta={userMeta} bubblePositions={bubblePositions} />
        </div>
      </section>
      )}

      {/* Pinned to the bottom of the window until this spot scrolls into view (after ramp.com). */}
      <AtWorkTicker user={user} userMeta={userMeta} />

      <div className="page-wrapper !space-y-16">

      {/* ═══ SPEED: minutes from published to submitted, by stage and board ═══ */}
      <SpeedCard uid={user?.uid} showEmpty={isAdmin} />

      </div>
    </>
  );
}
