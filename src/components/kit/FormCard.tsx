"use client";

import type { FormEvent, ReactNode } from "react";
import { SectionCard } from "./SectionCard";

// SectionCard plus the six-column field grid. Two half-width fields sit side
// by side with span="sm:col-span-3", three with "sm:col-span-2".
export function FormCard({
  title,
  description,
  children,
  footer,
  onSubmit,
  className,
  background,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  /** Optional: a read-only card has no footer. */
  footer?: ReactNode;
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  className?: string;
  /** Drawn behind the card's content (see SectionCard). */
  background?: ReactNode;
}) {
  return (
    <SectionCard
      title={title}
      description={description}
      footer={footer}
      className={className}
      background={background}
      bodyClassName="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-6"
      onSubmit={onSubmit ?? ((e) => e.preventDefault())}
    >
      {children}
    </SectionCard>
  );
}
