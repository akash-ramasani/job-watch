"use client";

import React, { useState } from "react";
import { motion, type Variants } from "framer-motion";
import Link from "next/link";
import { ADMIN_UID } from "../lib/constants";
import dynamic from "next/dynamic";

// Leaflet reads `window` when imported, so the map loads in the browser only.
const HeroUSMap = dynamic(() => import("../components/HeroUSMap"), { ssr: false });
import HeroOverlays from "../components/HeroOverlays";
import SpeedCard from "../components/SpeedCard";
import AtWorkTicker from "../components/AtWorkTicker";
import LogoExplorations from "../components/brand/LogoExplorations";
import type { AuthUser, UserMeta } from "../types";
import type { BubblePositions } from "../types/landing";
import DotField from "../components/DotField";

interface Feature {
  icon: React.ReactNode;
  title: string;
  description: string;
  color: string;
  bg: string;
}

interface Testimonial {
  name: string;
  role: string;
  quote: string;
  avatar: string;
}

interface HomeProps {
  user: AuthUser | null;
  userMeta: UserMeta | null;
}

/* ── Feature & testimonial data ────────────────────────────── */

const FEATURES: Feature[] = [
  {
    icon: (
      <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
      </svg>
    ),
    title: "Smart Tracking",
    description: "Automatically sync job listings from Greenhouse, AshbyHQ, Lever, Workable, SmartRecruiters, BambooHR, Workday & Oracle Cloud boards. Never miss a new posting again.",
    color: "text-indigo-600",
    bg: "bg-indigo-50",
  },
  {
    icon: (
      <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
      </svg>
    ),
    title: "Real-Time Alerts",
    description: "Get instant push notifications on desktop & mobile the moment new jobs match your tracked companies.",
    color: "text-amber-600",
    bg: "bg-amber-50",
  },
  {
    icon: (
      <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
      </svg>
    ),
    title: "Powerful Filters",
    description: "Filter and sort by company, title keywords, and location. Find exactly the role you're looking for.",
    color: "text-emerald-600",
    bg: "bg-emerald-50",
  },
];

const TESTIMONIALS: Testimonial[] = [
  {
    name: "Priya Sharma",
    role: "CS Graduate, Stanford",
    quote: "JobWatch completely changed my job search. I saved hours every week by not having to check individual career pages.",
    avatar: "PS",
  },
  {
    name: "Alex Chen",
    role: "SWE Intern, UC Berkeley",
    quote: "The real-time notifications are a game-changer. I was one of the first to apply when Stripe opened new grad positions.",
    avatar: "AC",
  },
  {
    name: "Jordan Williams",
    role: "Data Science, Georgia Tech",
    quote: "Love how clean and fast the interface is. The filtering makes it so easy to find relevant roles across multiple companies.",
    avatar: "JW",
  },
  {
    name: "Emily Rodriguez",
    role: "Frontend Engineer, UT Austin",
    quote: "I used to miss application windows all the time. With JobWatch, I’m always early and way more confident applying.",
    avatar: "ER",
  },
  {
    name: "Rahul Mehta",
    role: "Software Engineer, IIT Bombay",
    quote: "The company tracking feature is insanely useful. I can focus on preparing instead of constantly refreshing job pages.",
    avatar: "RM",
  },
  {
    name: "Samantha Lee",
    role: "Product Manager, NYU",
    quote: "Super intuitive and actually fun to use. It feels like having a personal assistant for job hunting.",
    avatar: "SL",
  },
  {
    name: "Daniel Kim",
    role: "Backend Engineer, UCLA",
    quote: "I landed multiple interviews thanks to how quickly I could apply after getting alerts. Speed really matters.",
    avatar: "DK",
  },
  {
    name: "Aisha Khan",
    role: "AI/ML Student, Carnegie Mellon",
    quote: "Filtering by role and location saved me so much time. I only see what actually matters to me.",
    avatar: "AK",
  },
  {
    name: "Marcus Johnson",
    role: "Computer Engineering, Purdue",
    quote: "Clean design, fast updates, and no clutter. Exactly what I needed during recruiting season.",
    avatar: "MJ",
  },
  {
    name: "Sophia Martinez",
    role: "Software Engineer, University of Washington",
    quote: "I love how reliable the alerts are. I don’t worry about missing opportunities anymore.",
    avatar: "SM",
  },
];

const fadeUp: Variants = {
  hidden: { opacity: 0, y: 20 },
  visible: (i: number = 0) => ({
    opacity: 1,
    y: 0,
    transition: { delay: i * 0.1, duration: 0.5, ease: "easeOut" },
  }),
};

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

      {/* ═══ LOGO EXPLORATIONS ═══ (admin: pick the final mark) */}
      {isAdmin && <LogoExplorations />}

      {/* ═══ FEATURE HIGHLIGHTS ═══ */}
      <div>
        <div className="text-center mb-10">
          <h2 className="text-[10px] font-black uppercase tracking-[0.25em] text-gray-400">
            Why JobWatch?
          </h2>
          <p className="mt-2 text-2xl font-bold text-gray-900">
            Everything you need to land your next role
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          {FEATURES.map((f, i) => (
            <motion.div
              key={f.title}
              custom={i}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: "-40px" }}
              variants={fadeUp}
              className="feature-card"
            >
              <div className={`inline-flex items-center justify-center rounded-xl ${f.bg} p-3 mb-4`}>
                <span className={f.color}>{f.icon}</span>
              </div>
              <h3 className="text-base font-bold text-gray-900">{f.title}</h3>
              <p className="mt-2 text-sm text-gray-500 leading-relaxed">{f.description}</p>
            </motion.div>
          ))}
        </div>
      </div>

      {/* ═══ TESTIMONIALS ═══ */}
      <div>
        <div className="text-center mb-10">
          <h2 className="text-[10px] font-black uppercase tracking-[0.25em] text-gray-400">
            Trusted by students
          </h2>
          <p className="mt-2 text-2xl font-bold text-gray-900">
            What our users say
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-3">
          {TESTIMONIALS.map((t, i) => (
            <motion.div
              key={t.name}
              custom={i}
              initial="hidden"
              whileInView="visible"
              viewport={{ once: true, margin: "-40px" }}
              variants={fadeUp}
              className="testimonial-card"
            >
              <svg className="h-6 w-6 text-indigo-300 mb-3" viewBox="0 0 24 24" fill="currentColor">
                <path d="M11.3 2.1C6 3.2 2 7.7 2 13c0 3 1.3 5 3.5 5 1.8 0 3-1.2 3-3 0-1.7-1.2-3-2.8-3h-.3c.4-2.8 2.6-5.3 5.5-6.3L11.3 2.1zm10 0C16 3.2 12 7.7 12 13c0 3 1.3 5 3.5 5 1.8 0 3-1.2 3-3 0-1.7-1.2-3-2.8-3h-.3c.4-2.8 2.6-5.3 5.5-6.3L21.3 2.1z" />
              </svg>
              <p className="text-sm text-gray-600 leading-relaxed italic">
                &quot;{t.quote}&quot;
              </p>
              <div className="mt-5 flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-100 text-xs font-black text-indigo-600">
                  {t.avatar}
                </div>
                <div>
                  <p className="text-sm font-semibold text-gray-900">{t.name}</p>
                  <p className="text-xs text-gray-400">{t.role}</p>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      </div>
      </div>
    </>
  );
}
