"use client";

import { useEffect } from "react";

import RampHeader, { HeaderButton } from "../components/header/RampHeader";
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
  PricingSection,
  CtaSection,
  FooterSection,
} from "../components/landing/optimus";
import Splash from "../components/landing/Splash";

// The landing page: v0-optimus-delta.vercel.app's page, section for section (components/landing/optimus.js), with
// JobWatch's copy; its navigation is the site header (header/RampHeader), which is the same component.
export default function LandingPage() {
  // Every load starts at the top, even after the splash has been shown (a reload mid-page put it back mid-page).
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (!window.location.hash) window.scrollTo(0, 0);
    return () => { if ("scrollRestoration" in history) history.scrollRestoration = "auto"; };
  }, []);

  return (
    <main className="noise-overlay relative min-h-screen overflow-x-hidden bg-background text-foreground">
      <Splash />
      <RampHeader
        flush
        links={[
          { href: "#features", label: "Features" },
          { href: "#how-it-works", label: "How it works" },
          { href: "#integrations", label: "Companies" },
          { href: "#pricing", label: "Pricing" },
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
      <PricingSection />
      <CtaSection />
      <FooterSection />
    </main>
  );
}
