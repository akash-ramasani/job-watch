"use client";

// SavedAnswersCard — the one place JobWatch's answers come from (Profile page).
//
// users/{uid}.applicantFacts: a few
// grouped questions only the person can answer. Every AI step reads them
// (functions/lib/apply/applicantNotes.cjs): written answers, dropdown picks,
// the field rescue, the review before Submit.
//
// One source of truth (2026-11-09): answers learned from pages
// (users/{uid}.savedAnswers) and the per-wording waiting list
// (users/{uid}.missingAnswers) piled up as duplicates, and a learned phone put
// "5109356846+1" in every phone box. Forms no longer use them; the button
// below deletes what is left of them.
import { useEffect, useState } from "react";
import { doc, onSnapshot, updateDoc, deleteField, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";
import type { ApplicantAnswersDoc, Notify } from "../types/profile";
import { ActionButton, FormField, SectionCard, SubmitButton, Textarea, cardDividerCls, cn, groupDescriptionCls, groupTitleCls } from "./kit";

type ApplicantFacts = Record<string, string>;

interface ApplicantQuestion {
  key: string;
  title: string;
  hint: string;
}

interface SavedAnswersCardProps {
  uid: string;
  notify?: Notify;
}

// Prefilled once; what you write here is saved with your account.
const DEFAULT_FACTS: ApplicantFacts = {
  status: "On initial F-1 OPT since 2026 (not yet on STEM OPT); eligible for the STEM OPT extension, so authorized to work in the U.S. through August 2029. I will need H-1B sponsorship to keep working after that.",
};

// Same list as functions/lib/apply/applicantNotes.cjs. Only what Personal
// Information, Application Defaults and the resume have no box for.
const APPLICANT_QUESTIONS: ApplicantQuestion[] = [
  { key: "status", title: "Visa timeline", hint: "What the Yes/No answers can't say: your visa and its dates, for example on initial F-1 OPT since 2026, not yet on STEM OPT, eligible for the STEM extension through August 2029." },
  { key: "logistics", title: "Where and when you can work", hint: "Cities you would move to, office days a week, travel, evenings, weekends, early or late hours." },
  { key: "career", title: "Your career story", hint: "Why you are looking now, and the honest reason for any short job, gap or layoff." },
  { key: "ties", title: "Connections and past history", hint: "Relatives or friends at companies you apply to (or \"none\"), companies you applied to before, side work, non-compete or other agreements." },
  { key: "stories", title: "Your best work, in your words", hint: "Two or three things you are proudest of: what you built, your part, the result. Used for \"proudest accomplishment\" and \"a time you…\" questions." },
  { key: "motivation", title: "What you want next", hint: "The problems, products and teams that excite you and why. Used for \"Why this company?\"." },
  { key: "other", title: "Anything else forms ask you", hint: "Languages, how you heard about jobs, or any answer you always want given." },
];

export default function SavedAnswersCard({ uid, notify }: SavedAnswersCardProps) {
  const [facts, setFacts] = useState<ApplicantFacts | null>(null);
  const [old, setOld] = useState({ saved: 0, missing: 0 });
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    if (!uid) return undefined;
    return onSnapshot(doc(db, "users", uid), (snap) => {
      const d: ApplicantAnswersDoc = snap.data() || {};
      setFacts((f) => (f === null ? { ...DEFAULT_FACTS, ...(d.applicantFacts || {}) } : f));
      setOld({ saved: Object.keys(d.savedAnswers || {}).length, missing: Object.keys(d.missingAnswers || {}).length });
    });
  }, [uid]);

  async function save() {
    setSaving(true);
    try {
      const clean = Object.fromEntries(APPLICANT_QUESTIONS.map((q) => [q.key, String(facts?.[q.key] || "").trim()]));
      // Older keys this list no longer asks (the "About you" note, start date and pay) are dropped.
      await updateDoc(doc(db, "users", uid), { applicantFacts: clean, answerContext: deleteField(), answersUpdatedAt: serverTimestamp() });
      notify?.("Saved. Every application answers from these from now on, and jobs that waited on you are retried.", "success");
    } catch (e) {
      notify?.(`Could not save: ${(e as Error).message}`, "error");
    } finally {
      setSaving(false);
    }
  }

  async function clearOld() {
    setClearing(true);
    try {
      await updateDoc(doc(db, "users", uid), { savedAnswers: deleteField(), missingAnswers: deleteField() });
      notify?.("Old saved and waiting questions deleted.", "success");
    } catch (e) {
      notify?.(`Could not delete: ${(e as Error).message}`, "error");
    } finally {
      setClearing(false);
    }
  }

  const answered = APPLICANT_QUESTIONS.filter((q) => String(facts?.[q.key] || "").trim()).length;

  return (
    <SectionCard
      title="Your answers for applications"
      description="The one place JobWatch answers application questions from, with your details above and your resume. Only what the sections above have no box for: the AI reads these for written answers and anything a form asks that has no fixed answer."
      action={<span className="text-sm/6 tabular-nums text-gray-500">{answered} of {APPLICANT_QUESTIONS.length} answered</span>}
      onSubmit={(e) => { e.preventDefault(); save(); }}
      footer={<SubmitButton loading={saving} disabled={facts === null} label="Save answers" />}
      bodyClassName="max-w-2xl"
    >
      <div className="space-y-8">
        {APPLICANT_QUESTIONS.map((q) => (
          <FormField key={q.key} id={`fact-${q.key}`} label={q.title} hint={q.hint}>
            <Textarea
              id={`fact-${q.key}`} rows={2} minHeight="min-h-0" autoGrow
              value={facts?.[q.key] ?? ""} onChange={(e) => setFacts((f) => ({ ...(f || {}), [q.key]: e.target.value }))}
            />
          </FormField>
        ))}
      </div>

      {old.saved + old.missing > 0 && (
        <div className={cn("mt-8 flex flex-col gap-4 border-t pt-8 sm:flex-row sm:items-center sm:justify-between", cardDividerCls)}>
          <div className="min-w-0">
            <h3 className={groupTitleCls}>Old saved and waiting questions</h3>
            <p className={groupDescriptionCls}>
              {old.saved} answers learned from forms and {old.missing} waiting questions, one per wording, with many duplicates. Forms no longer use them; your answers above replace them.
            </p>
          </div>
          <ActionButton variant="dangerOutline" className="shrink-0" loading={clearing} loadingLabel="Deleting…" onClick={clearOld}>
            Delete all {old.saved + old.missing}
          </ActionButton>
        </div>
      )}
    </SectionCard>
  );
}
