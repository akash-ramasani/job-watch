"use client";

// TailoredResumeModal — the popup behind "Resume" on a job card.
//
// Reads top to bottom: how well you match → what's missing → the resume
// itself → Download. The fine print (every requirement, what was left out
// and why, how the city was picked) is one click away, not in the way.
import { useState, type ReactNode } from "react";
import { Check, Minus, X } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Spinner } from "@astryxdesign/core/Spinner";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { emphasisRuns } from "../../lib/resumeLatex";
import DownloadMenu from "./DownloadMenu";
import { titleCase } from "../../lib/titleCase";
import type { Resume, ResumeContact } from "../../types";
import type { MatchReport, TailoredResumeState } from "../../types/profile";

export type { MatchReport, TailoredResumeData, TailoredResumeState } from "../../types/profile";

interface Tone {
  /** Text color utility for the score and its word. */
  text: string;
  /** Background utility for the summary panel. */
  bg: string;
  bar: "success" | "warning" | "error" | "neutral";
  word: string;
}

interface TailoredResumeModalProps {
  state: TailoredResumeState | null | undefined;
  /** Contact block used when the resume has no header of its own. */
  contact?: ResumeContact | null;
  onClose: () => void;
  onRetry: () => void;
  onDownloadPdf: () => void;
  onDownloadTex: () => void;
}

const strip = (u: unknown): string => String(u || "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
const dates = (a?: string, b?: string): string => [a, b].filter(Boolean).join(" – ");

function Rich({ text }: { text: unknown }) {
  return emphasisRuns(text).map((r, i) =>
    r.bold ? <strong key={i} className="font-semibold text-primary">{r.text}</strong> : <span key={i}>{r.text}</span>
  );
}

function tone(pct: number | null): Tone {
  if (pct == null) return { text: "text-primary", bar: "neutral", bg: "bg-muted", word: "" };
  if (pct >= 75) return { text: "text-success", bar: "success", bg: "bg-success-muted", word: "Strong match" };
  if (pct >= 50) return { text: "text-warning", bar: "warning", bg: "bg-warning-muted", word: "Partial match" };
  return { text: "text-error", bar: "error", bg: "bg-error-muted", word: "Weak match" };
}

function listPhrase(items: (string | undefined)[], max = 3): string {
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  return shown.join(", ") + (more > 0 ? `, and ${more} more` : "");
}

// ─── The resume, drawn like the paper version ────────────────────────────────
// A small rendering of the printed document (serif, ruled section titles), so
// it keeps plain document elements instead of app components.
function H({ children }: { children: ReactNode }) {
  return <h4 className="mt-4 mb-1 border-b border-border-strong pb-0.5 text-xs uppercase tracking-wide text-primary">{children}</h4>;
}

function ResumePreview({ resume, contact }: { resume: Resume; contact?: ResumeContact | null }) {
  const h: ResumeContact = { ...(contact || {}), ...(resume.header || {}) };
  const groups = resume.skillGroups?.length ? resume.skillGroups : (resume.skills?.length ? [{ label: "Skills", skills: resume.skills }] : []);
  return (
    <div className="font-serif text-xs leading-snug text-primary">
      <p className="text-center text-lg font-bold">{h.name}</p>
      <p className="text-center text-xs text-secondary">
        {[h.location, h.phone, h.email, h.github && strip(h.github), h.linkedin && strip(h.linkedin)].filter(Boolean).join("  |  ")}
      </p>
      {resume.summary && (<><H>Profile</H><p><Rich text={resume.summary} /></p></>)}
      {groups.length > 0 && (
        <>
          <H>Skills</H>
          {groups.map((g, i) => (g?.skills?.length ? <p key={i}><strong className="font-semibold">{g.label}:</strong> {g.skills.join(", ")}</p> : null))}
        </>
      )}
      {resume.roles && resume.roles.length > 0 && (
        <>
          <H>Professional Experience</H>
          {resume.roles.map((r, i) => (
            <div key={i} className="mb-2">
              <div className="flex justify-between gap-3"><p className="font-bold">{r.company}</p><p className="whitespace-nowrap">{dates(r.startDate, r.endDate)}</p></div>
              <div className="flex justify-between gap-3 italic"><p>{r.title}</p><p className="whitespace-nowrap">{r.location}</p></div>
              <ul className="mt-0.5 list-disc pl-5">{(r.bullets || []).map((b, j) => <li key={j}><Rich text={b} /></li>)}</ul>
            </div>
          ))}
        </>
      )}
      {resume.projects && resume.projects.length > 0 && (
        <>
          <H>Selected Projects</H>
          {resume.projects.map((p, i) => (
            <div key={i} className="mb-2">
              <div className="flex justify-between gap-3"><p className="font-bold">{p.name}</p>{p.link && <p className="underline whitespace-nowrap">{strip(p.link)}</p>}</div>
              <ul className="mt-0.5 list-disc pl-5">{(p.bullets || []).map((b, j) => <li key={j}><Rich text={b} /></li>)}</ul>
            </div>
          ))}
        </>
      )}
      {resume.education && resume.education.length > 0 && (
        <>
          <H>Education</H>
          {resume.education.map((e, i) => (
            <div key={i} className="mb-1">
              <div className="flex justify-between gap-3"><p className="font-bold">{e.institution}</p><p className="whitespace-nowrap">{dates(e.startDate, e.endDate)}</p></div>
              <div className="flex justify-between gap-3 italic"><p>{e.degree}</p><p className="whitespace-nowrap">{e.location}</p></div>
            </div>
          ))}
        </>
      )}
      {resume.certifications && resume.certifications.length > 0 && (<><H>Certifications</H><ul className="list-disc pl-5">{resume.certifications.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}
    </div>
  );
}

// ─── Match summary + the details behind it ───────────────────────────────────
function MatchSummary({ report }: { report?: MatchReport | null }) {
  const [open, setOpen] = useState(false);
  const reqs = report?.requirements || [];
  // Count must-haves when the report marks them (same basis as the job card's line).
  const musts = reqs.filter((q) => q.need === "must");
  const basis = musts.length ? musts : reqs;
  const yes = basis.filter((q) => q.covered === "yes").length;
  const partial = basis.filter((q) => q.covered === "partial").length;
  const gaps = [...basis, ...reqs.filter((q) => !basis.includes(q))].filter((q) => q.covered === "no").map((q) => q.requirement);
  const pct = report?.coveragePct ?? null;
  const t = tone(pct);
  const leftOut = [...(report?.removedBullets || []), ...(report?.trimmedBullets || [])];

  return (
    <VStack gap={3} className={`rounded-lg p-4 ${t.bg}`}>
      <HStack gap={3} vAlign="end" wrap="wrap">
        <Text size="3xl" weight="semibold" hasTabularNumbers className={t.text}>{pct == null ? "—" : `${pct}%`}</Text>
        {t.word && <Text weight="semibold" className={t.text}>{t.word}</Text>}
      </HStack>
      <ProgressBar label="Requirements covered" isLabelHidden value={pct || 0} variant={t.bar} />
      <VStack gap={1}>
        {report?.capNote && <Text weight="semibold" className={t.text}>{report.capNote}.</Text>}
        <Text>
          Your resume covers <strong>{yes}</strong>{partial ? <> (and partly <strong>{partial}</strong>)</> : null} of the <strong>{basis.length}</strong> {musts.length ? "must-haves" : "things this job asks for"}.
        </Text>
        {gaps.length > 0 && <Text color="secondary">Not on your resume: {listPhrase(gaps)}.</Text>}
      </VStack>
      <HStack>
        <Button variant="ghost" size="sm" label={open ? "Hide details" : "See details"} onClick={() => setOpen((v) => !v)} />
      </HStack>

      {open && (
        <VStack gap={4}>
          <VStack as="ul" gap={2}>
            {reqs.map((q, i) => (
              <HStack as="li" key={i} gap={2} vAlign="start">
                {q.covered === "yes"
                  ? <Icon icon={Check} size="sm" color="success" label="Covered" />
                  : q.covered === "partial"
                    ? <Icon icon={Minus} size="sm" color="warning" label="Partly covered" />
                    : <Icon icon={X} size="sm" color="error" label="Not covered" />}
                <StackItem size="fill" className="min-w-0">
                  <VStack gap={0.5}>
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <Text>{q.requirement}</Text>
                      {q.need === "nice" && <Token label="Nice to have" size="sm" />}
                    </HStack>
                    {q.evidence && <Text type="supporting" color="secondary">“{q.evidence}”</Text>}
                  </VStack>
                </StackItem>
              </HStack>
            ))}
          </VStack>
          {report?.location && (
            <Text type="supporting" color="secondary">
              <Text type="inherit" weight="semibold">City on this resume:</Text> {report.location.display}
              {report.location.jobLocation ? ` — the job lists "${report.location.jobLocation}"` : ""}
            </Text>
          )}
          {leftOut.length > 0 && (
            <VStack gap={1}>
              <Text type="supporting" weight="semibold">Left out because your resume doesn&apos;t say it ({leftOut.length})</Text>
              <ul className="list-disc pl-5">
                {leftOut.map((b, i) => <li key={i}><Text type="supporting" color="secondary">{b.reason}</Text></li>)}
              </ul>
              <Text type="supporting" color="secondary">If any of these are true, add them to your resume on the Profile page and try again.</Text>
            </VStack>
          )}
          {report?.restoredPoints && report.restoredPoints.length > 0 && (
            <Text type="supporting" color="secondary">
              <Text type="inherit" weight="semibold">Kept in your own words ({report.restoredPoints.length}):</Text> points the rewrite couldn&apos;t keep accurately, so they appear as written on your resume.
            </Text>
          )}
        </VStack>
      )}
    </VStack>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────
export default function TailoredResumeModal({ state, contact, onClose, onRetry, onDownloadPdf, onDownloadTex }: TailoredResumeModalProps) {
  const { isOpen, job, loading, data, error }: Partial<TailoredResumeState> = state || {};
  const needsProfile = /no resume profile|no work experience/i.test(error || "");

  const hasResume = !loading && !error && !!data?.resume;

  return (
    <Dialog
      isOpen={!!isOpen}
      onOpenChange={(open) => { if (!open) onClose(); }}
      width={768}
      maxHeight="90dvh"
      aria-label={`Resume for ${job?.companyName || "this job"}`}
    >
      <Layout
        header={
          <DialogHeader
            title={`Your resume for ${job?.companyName ?? ""}`}
            subtitle={titleCase(job?.title)}
            onOpenChange={(open) => { if (!open) onClose(); }}
          />
        }
        content={
          <LayoutContent>
            {loading ? (
              <VStack hAlign="center" gap={2} className="py-16 text-center">
                <Spinner size="xl" />
                <Text weight="semibold">Tailoring your resume for this job…</Text>
                <Text type="supporting" color="secondary">Takes about 15 seconds. Only things already on your resume are used.</Text>
              </VStack>
            ) : error ? (
              needsProfile ? (
                <EmptyState
                  title="Add your resume first"
                  description="We tailor it to each job, so we need it on your Profile page."
                  actions={<Button variant="primary" href="/profile" label="Go to profile" onClick={onClose} />}
                />
              ) : (
                <Banner
                  status="error"
                  title="Something went wrong"
                  description={error}
                  collapsible={false}
                  endContent={<Button size="sm" label="Try again" onClick={onRetry} />}
                />
              )
            ) : data?.resume ? (
              <VStack gap={5}>
                <MatchSummary report={data.matchReport} />
                <Card padding={5} elevation="low">
                  <ResumePreview resume={data.resume} contact={contact} />
                </Card>
              </VStack>
            ) : null}
          </LayoutContent>
        }
        footer={hasResume ? (
          <LayoutFooter>
            <HStack gap={2} vAlign="center" hAlign="between" wrap="wrap">
              <Button variant="ghost" label="Make a new version" onClick={onRetry} />
              <HStack gap={2} vAlign="center">
                <Button label="Close" onClick={onClose} />
                <DownloadMenu primary up onPdf={onDownloadPdf} onTex={onDownloadTex} />
              </HStack>
            </HStack>
          </LayoutFooter>
        ) : undefined}
      />
    </Dialog>
  );
}
