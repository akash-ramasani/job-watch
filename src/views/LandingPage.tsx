"use client";

import { useEffect } from "react";

import SiteHeader, { HeaderButton } from "../components/header/SiteHeader";
import {
  HeroSection,
  FeaturesSection,
  HowItWorksSection,
  InfrastructureSection,
  MetricsSection,
  IntegrationsSection,
  SecuritySection,
  DevelopersSection,
  TestimonialsSection,
  // PricingSection, // pricing is hidden for now (2026-12-29): see the three places marked "pricing" below
  CtaSection,
  FooterSection,
} from "../components/landing/sections";

// The landing page: v0-optimus-delta.vercel.app's page, section for section (components/landing/sections.js), with
// JobWatch's copy; its navigation is the site header (header/SiteHeader), which is the same component.
//
// It has no splash screen (it had one until 2026-12-09): the cover was part of the server's HTML and stayed for two
// seconds after the page's JavaScript had loaded, so the page a visitor waited for was already there, hidden: 2.7s
// to the first sight of it on a fast computer, over 10s on a slow phone.
export default function LandingPage() {
  // Every load starts at the top (a reload mid-page would put it back mid-page).
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (!window.location.hash) window.scrollTo(0, 0);
    return () => { if ("scrollRestoration" in history) history.scrollRestoration = "auto"; };
  }, []);

  return (
    <main className="noise-overlay relative min-h-screen overflow-x-hidden bg-background text-foreground">
      <SiteHeader
        flush
        links={[
          { href: "#features", label: "Features" },
          { href: "#how-it-works", label: "How it works" },
          { href: "#integrations", label: "Companies" },
          // { href: "#pricing", label: "Pricing" }, // pricing is hidden for now
        ]}
        actions={
          <>
            <HeaderButton href="/login">Sign in</HeaderButton>
            <HeaderButton href="/signup" variant="pill">Get started</HeaderButton>
          </>
        }
        menuButtons={[
          { label: "Sign in", href: "/login", variant: "outline" },
          { label: "Get started", href: "/signup", variant: "solid" },
        ]}
      />
      <HeroSection />
      <FeaturesSection />
      <HowItWorksSection />
      <InfrastructureSection />
      <MetricsSection />
      <IntegrationsSection />
      <SecuritySection />
      <DevelopersSection />
      <TestimonialsSection />
      {/* Pricing is hidden for now (the owner, 2026-12-29). To bring it back: this line, the import and the header
          link above, the two links marked "pricing hidden for now" in components/landing/sections.js (the
          Developers section's "See pricing" and the footer's "Pricing"), and the Pricing paragraphs in
          public/index.md, public/llms.txt and public/llms-full.txt (git show of the commit that hid them). */}
      {/* <PricingSection /> */}
      <CtaSection />
      <FooterSection />
    </main>
  );
}
