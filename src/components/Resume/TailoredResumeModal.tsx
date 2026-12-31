"use client";

// TailoredResumeModal — the popup behind "Resume" on a job card.
//
// Reads top to bottom: how well you match → what's missing → the resume
// itself → Download. The fine print (every requirement, what was left out
// and why, how the city was picked) is one click away, not in the way.
import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ChevronDown, Loader2, RotateCw } from "lucide-react";
import { ActionButton, Badge, EmptyState, cardDivideCls, cardDividerCls, cn, eyebrowCls, groupTitleCls } from "../kit";
// (Not part of "../kit": see the note at the top of its index.ts.)
import { Modal } from "../kit/Modal";
import { emphasisRuns } from "../../lib/resumeLatex";
import { compileTexToPdf } from "../../lib/resumeDownloads";
import DownloadMenu from "./DownloadMenu";
import { titleCase } from "../../lib/titleCase";
import type { Resume, ResumeContact } from "../../types";
import type { MatchReport, TailoredResumeState } from "../../types/profile";

export type { MatchReport, TailoredResumeData, TailoredResumeState } from "../../types/profile";

interface Tone {
  /** The bar's shade. */
  bar: string;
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
    r.bold ? <strong key={i} className="font-semibold text-gray-900">{r.text}</strong> : <span key={i}>{r.text}</span>
  );
}

// The same four tiers, words and shades as the score beside each job on the Jobs page (src/views/Jobs.tsx): ink for a
// strong match, lighter greys below it. No colours (the owner, 2026-12-13): it was green, amber and red.
function tone(pct: number | null): Tone {
  if (pct == null) return { bar: "bg-gray-300", word: "" };
  if (pct >= 80) return { bar: "bg-gray-900", word: "Strong match" };
  if (pct >= 60) return { bar: "bg-gray-600", word: "Good match" };
  if (pct >= 40) return { bar: "bg-gray-400", word: "Partial match" };
  return { bar: "bg-gray-300", word: "Weak match" };
}

/** A requirement's mark: covered in ink, partly in grey, missing in a light grey; the symbol says it, not a colour. */
const MARK = {
  yes: { sym: "✓", cls: "text-gray-900", label: "On your resume" },
  partial: { sym: "~", cls: "text-gray-500", label: "Partly on your resume" },
  no: { sym: "✗", cls: "text-gray-400", label: "Not on your resume" },
} as const;

function listPhrase(items: (string | undefined)[], max = 3): string {
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  return shown.join(", ") + (more > 0 ? `, and ${more} more` : "");
}

// ─── The resume, drawn like the paper version ────────────────────────────────
function H({ children }: { children: ReactNode }) {
  return <h4 className="mt-4 mb-1 text-[12px] uppercase tracking-[0.08em] text-gray-800 border-b border-gray-400 pb-0.5">{children}</h4>;
}

function ResumePreview({ resume, contact }: { resume: Resume; contact?: ResumeContact | null }) {
  const h: ResumeContact = { ...(contact || {}), ...(resume.header || {}) };
  const groups = resume.skillGroups?.length ? resume.skillGroups : (resume.skills?.length ? [{ label: "Skills", skills: resume.skills }] : []);
  return (
    <div className="font-serif text-[12px] leading-snug text-gray-800">
      <p className="text-center text-lg font-bold text-gray-900">{h.name}</p>
      <p className="text-center text-[11px] text-gray-600">
        {[h.location, h.phone, h.email, !resume.noGithub && h.github && strip(h.github), h.linkedin && strip(h.linkedin)].filter(Boolean).join("  |  ")}
      </p>
      {resume.summary && (<><H>Profile</H><p><Rich text={resume.summary} /></p></>)}
      {groups.length > 0 && (
        <>
          <H>Skills</H>
          {groups.map((g, i) => (g?.skills?.length ? <p key={i}><strong className="font-semibold text-gray-900">{g.label}:</strong> {g.skills.join(", ")}</p> : null))}
        </>
      )}
      {resume.roles && resume.roles.length > 0 && (
        <>
          <H>Professional Experience</H>
          {resume.roles.map((r, i) => (
            <div key={i} className="mb-2">
              <div className="flex justify-between gap-3"><p className="font-bold text-gray-900">{r.company}</p><p className="whitespace-nowrap">{dates(r.startDate, r.endDate)}</p></div>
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
              <div className="flex justify-between gap-3"><p className="font-bold text-gray-900">{p.name}</p>{p.link && <p className="underline whitespace-nowrap">{strip(p.link)}</p>}</div>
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
              <div className="flex justify-between gap-3"><p className="font-bold text-gray-900">{e.institution}</p><p className="whitespace-nowrap">{dates(e.startDate, e.endDate)}</p></div>
              <div className="flex justify-between gap-3 italic"><p>{e.degree}</p><p className="whitespace-nowrap">{e.location}</p></div>
            </div>
          ))}
        </>
      )}
      {resume.certifications && resume.certifications.length > 0 && (<><H>Certifications</H><ul className="list-disc pl-5">{resume.certifications.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}
    </div>
  );
}

// ─── A resume written as LaTeX (version 5): the PDF itself, typeset by the server ─
function TexPreview({ tex }: { tex: string }) {
  // The result is kept with the LaTeX it is for, so a new resume shows "Typesetting" until its own PDF is ready.
  const [got, setGot] = useState<{ tex: string; url?: string; failed?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    compileTexToPdf(tex).then(
      (bytes) => { if (!alive) return; made = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" })); setGot({ tex, url: made }); },
      (err) => { if (alive) setGot({ tex, failed: String((err as Error)?.message || err) }); },
    );
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [tex]);
  const mine = got?.tex === tex ? got : null;
  if (mine?.failed) return <p className="p-6 text-sm text-gray-500">The preview could not be typeset ({mine.failed}). The download still has the LaTeX.</p>;
  if (!mine?.url) return <p role="status" className="flex items-center gap-2 p-6 text-sm text-gray-500"><Loader2 aria-hidden className="size-4 animate-spin" />Typesetting the PDF…</p>;
  return <iframe title="Resume PDF" src={mine.url} className="h-[80vh] w-full border-0 bg-white" />;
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
  // What the resume prompt reported beside the resume (resumes from version 4).
  const ats = report?.ats || null;
  const notices = ats?.applicationNotices || [];
  const illustrative = report?.illustrativeClaims || [];
  const checks = report?.checks || null;

  return (
    // Plain content at the top of the dialog, not a tinted box of its own (nothing inside a card draws another card):
    // the figure and its word, the bar, three counts, what is missing, and the details one click away.
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div>
          <p className={eyebrowCls}>Match</p>
          <p className="mt-2 flex items-baseline gap-3">
            <span className="text-5xl font-normal tracking-tight tabular-nums text-gray-900">{pct == null ? "—" : `${pct}%`}</span>
            {t.word && <span className="text-sm font-medium text-gray-500">{t.word}</span>}
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
          <div><dt className="text-gray-500">{musts.length ? "Must-haves covered" : "Covered"}</dt><dd className="mt-0.5 font-medium tabular-nums text-gray-900">{yes} of {basis.length}</dd></div>
          <div><dt className="text-gray-500">Partly</dt><dd className="mt-0.5 font-medium tabular-nums text-gray-900">{partial}</dd></div>
          <div><dt className="text-gray-500">Missing</dt><dd className="mt-0.5 font-medium tabular-nums text-gray-900">{gaps.length}</dd></div>
        </dl>
      </div>
      <div className="mt-5 h-1 w-full overflow-hidden rounded-full bg-gray-900/10">
        <div className={cn("h-full origin-left rounded-full", t.bar)} style={{ width: `${pct || 0}%` }} />
      </div>
      {report?.capNote && <p className="mt-4 text-sm font-medium text-gray-900">{report.capNote}.</p>}
      {gaps.length > 0 && (
        <p className={cn(report?.capNote ? "mt-1" : "mt-4", "text-sm text-gray-500")}>
          Not on your resume: <span className="text-gray-900">{listPhrase(gaps)}</span>.
        </p>
      )}
      {(notices.length > 0 || ats?.coverLetterRequired) && (
        <div className="mt-4 text-sm">
          <h4 className={groupTitleCls}>The job description asks</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-900">
            {notices.map((n, i) => <li key={i}>{n}</li>)}
            {ats?.coverLetterRequired && <li>A cover letter is required.</li>}
          </ul>
        </div>
      )}
      <ActionButton
        variant="link"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mt-4"
        trailingIcon={<ChevronDown aria-hidden className={cn("size-4 transition-transform duration-200 ease-out", open && "rotate-180")} />}
      >
        {open ? "Hide details" : "See details"}
      </ActionButton>

      {open && (
        <div className="mt-5 space-y-6 text-sm">
          {/* Every requirement the job lists, one per line under a hairline: the mark, the requirement, the line of
              the resume that covers it. */}
          <ul className={cn("divide-y border-y", cardDivideCls, cardDividerCls)}>
            {reqs.map((q, i) => {
              const m = MARK[q.covered === "yes" ? "yes" : q.covered === "partial" ? "partial" : "no"];
              return (
                <li key={i} className="flex gap-3 py-3">
                  <span aria-hidden title={m.label} className={cn("w-4 shrink-0 text-center font-mono", m.cls)}>{m.sym}</span>
                  <span className="sr-only">{m.label}: </span>
                  <span className="min-w-0 flex-1 text-gray-900">
                    {q.requirement}
                    {q.need === "nice" && <Badge className="ml-2 align-middle">Nice to have</Badge>}
                    {q.evidence && <span className="mt-0.5 block text-xs text-gray-500">“{q.evidence}”</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {ats && (ats.matchPercent != null || ats.justification) && (
            <div>
              <h4 className={groupTitleCls}>ATS match{ats.matchPercent != null ? `: ${ats.matchPercent}%` : ""}</h4>
              {ats.justification && <p className="mt-0.5 text-gray-500">{ats.justification}</p>}
              {(ats.missingKeywords || []).length > 0 && <p className="mt-1 text-gray-500">Missing keywords: <span className="text-gray-900">{listPhrase(ats.missingKeywords || [])}</span>.</p>}
              {(ats.missingSkills || []).length > 0 && <p className="mt-1 text-gray-500">Missing skills: <span className="text-gray-900">{listPhrase(ats.missingSkills || [])}</span>.</p>}
              {(ats.gaps || []).length > 0 && (
                <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-500">{(ats.gaps || []).map((g, i) => <li key={i}>{g}</li>)}</ul>
              )}
            </div>
          )}
          {illustrative.length > 0 && (
            <div>
              <h4 className={groupTitleCls}>Illustrative, check before an interview ({illustrative.length})</h4>
              <p className="mt-0.5 text-gray-500">These lines are on the resume that is sent, with examples your Profile doesn&apos;t give.</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-900">{illustrative.map((c, i) => <li key={i}>{c.replace(/\*\*/g, "")}</li>)}</ul>
            </div>
          )}
          {checks && ((checks.problems || []).length > 0 || (checks.fallback || []).length > 0) && (
            <div>
              <h4 className={groupTitleCls}>{(checks.fallback || []).length > 0 ? "Not sent: your own resume was used" : "Still off after one correction"}</h4>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-500">
                {[...(checks.fallback || []), ...(checks.problems || [])].map((p, i) => <li key={i}>{p}</li>)}
              </ul>
            </div>
          )}
          {report?.reviewDraft && (
            <div>
              <h4 className={groupTitleCls}>Review draft</h4>
              <p className="mt-0.5 whitespace-pre-line text-gray-500">{report.reviewDraft}</p>
            </div>
          )}
          {report?.location && (
            <div>
              <h4 className={groupTitleCls}>City on this resume</h4>
              <p className="mt-0.5 text-gray-500">
                {report.location.display}
                {report.location.jobLocation ? `; the job lists "${report.location.jobLocation}"` : ""}
              </p>
            </div>
          )}
          {leftOut.length > 0 && (
            <div>
              <h4 className={groupTitleCls}>Left out because your resume doesn&apos;t say it ({leftOut.length})</h4>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-gray-500">
                {leftOut.map((b, i) => <li key={i}>{b.reason}</li>)}
              </ul>
              <p className="mt-2 text-gray-500">If any of these are true, add them to your resume on the Profile page and make a new version.</p>
            </div>
          )}
          {report?.restoredPoints && report.restoredPoints.length > 0 && (
            <div>
              <h4 className={groupTitleCls}>Kept in your own words ({report.restoredPoints.length})</h4>
              <p className="mt-0.5 text-gray-500">Points the rewrite couldn&apos;t keep accurately, so they appear as written on your resume.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Modal ───────────────────────────────────────────────────────────────────
export default function TailoredResumeModal({ state, contact, onClose, onRetry, onDownloadPdf, onDownloadTex }: TailoredResumeModalProps) {
  const { isOpen, job, loading, data, error }: Partial<TailoredResumeState> = state || {};
  const needsProfile = /no resume profile|no work experience/i.test(error || "");

  const ready = !loading && !error && !!data?.resume;

  return (
    <Modal
      open={!!isOpen}
      onClose={onClose}
      size="xl"
      title={<span className="block truncate">Your resume for {job?.companyName}</span>}
      description={job?.title ? <span className="block truncate">{titleCase(job.title)}</span> : undefined}
      footer={
        ready ? (
          <>
            <ActionButton variant="ghost" onClick={onRetry} iconMotion="refresh" icon={<RotateCw className="size-4" aria-hidden />} className="-ml-3 mr-auto">
              Make a new version
            </ActionButton>
            <ActionButton variant="secondary" onClick={onClose}>Close</ActionButton>
            <DownloadMenu primary up onPdf={onDownloadPdf} onTex={onDownloadTex} />
          </>
        ) : undefined
      }
    >
      {loading ? (
        <div role="status">
          <EmptyState
            icon={<Loader2 className="animate-spin" />}
            title="Tailoring your resume for this job…"
            description="Takes about 15 seconds. Only things already on your resume are used."
          />
        </div>
      ) : error ? (
        needsProfile ? (
          <EmptyState
            title="Add your resume first"
            description="We tailor it to each job, so we need it on your Profile page."
            action={
              <Link href="/profile" onClick={onClose} data-icon-motion="forward" className="btn-primary">
                Go to Profile <ArrowRight aria-hidden className="motion-icon size-4" />
              </Link>
            }
          />
        ) : (
          <EmptyState
            title="Something went wrong"
            description={error}
            action={<ActionButton onClick={onRetry}>Try again</ActionButton>}
          />
        )
      ) : data?.resume ? (
        <div>
          <MatchSummary report={data.matchReport} />
          {/* The resume itself, drawn as a white sheet of paper under a hairline: it previews the PDF, so it keeps the
              paper's own type (serif, black on white) rather than the site's. */}
          <div className={cn("mt-8 border-t pt-8", cardDividerCls)}>
            <p className={cn(eyebrowCls, "mb-4")}>The resume</p>
            {typeof data.resume.tex === "string" ? (
              <div className="border border-gray-900/10 bg-white">
                <TexPreview tex={data.resume.tex} />
              </div>
            ) : (
              <div className="border border-gray-900/10 bg-white px-6 py-5 sm:px-10 sm:py-8">
                <ResumePreview resume={data.resume} contact={contact} />
              </div>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
