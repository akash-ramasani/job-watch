// Types for the landing page's sections (optimus.js, the reference's compiled components).
import type { FC } from "react";

type Link = { name: string; href: string; badge?: string };
export const HeroSection: FC;
export const FeaturesSection: FC;
export const HowItWorksSection: FC;
export const InfrastructureSection: FC;
export const MetricsSection: FC;
export const IntegrationsSection: FC;
export const SecuritySection: FC;
export const DevelopersSection: FC;
export const TestimonialsSection: FC;
export const PricingSection: FC;
export const CtaSection: FC;
/** columns: the link columns (heading -> links); tagline: the line under the wordmark. Both default to the landing page's. */
export const FooterSection: FC<{ columns?: Record<string, Link[]>; tagline?: string }>;
export const AsciiSphere: FC;
