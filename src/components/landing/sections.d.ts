// Types for the landing page's sections (sections.js, the reference's compiled components).
import type { FC } from "react";

type Link = { name: string; href: string; badge?: string };
/** The buttons default to sign-up and "See how it works"; the signed-in dashboard points them at its pages. */
export const HeroSection: FC<{ primaryHref?: string; primaryLabel?: string; secondaryHref?: string; secondaryLabel?: string }>;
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
/** columns: the link columns (heading -> links); tagline: the line under the wordmark. Both default to the landing page's.
 *  still: the wave behind the footer is drawn once and does not move. */
export const FooterSection: FC<{ columns?: Record<string, Link[]>; tagline?: string; still?: boolean }>;
export const AsciiSphere: FC;
