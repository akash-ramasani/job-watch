"use client";

// JobTypesCard — which kinds of jobs get an AI match score for this user.
// Jobs are shared by everyone; each job's type is read from its title, and
// only jobs of the types picked here are scored against this user's resume.
// Defaults come from the resume (settings/scoring.autoJobTypes, written by the
// scorer); a custom pick is saved to settings/preferences.jobTypes.
import { useBootTask } from "../lib/bootGate";
import { CardSkeleton, Skeleton } from "./kit";
import { useEffect, useMemo, useState } from "react";
import { deleteField, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../firebase";
import { useToast } from "./Toast/ToastProvider";
import { JOB_TYPES } from "../lib/jobTypes";
import { track } from "../lib/analytics";
import type { AuthUser } from "../types";
import { ActionButton, SectionCard, ToggleChip } from "./kit";

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

export default function JobTypesCard({ user }: { user: Pick<AuthUser, "uid"> }) {
  const { showToast } = useToast();
  const [auto, setAuto] = useState<string[] | null>(null); // from the resume, null = not known yet
  const [saved, setSaved] = useState<string[] | null>(null); // user's own pick, null = follow the resume
  const [draft, setDraft] = useState<string[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    Promise.all([
      getDoc(doc(db, "users", user.uid, "settings", "scoring")),
      getDoc(doc(db, "users", user.uid, "settings", "preferences")),
    ]).then(([scoring, prefs]) => {
      const a: unknown = scoring.data()?.autoJobTypes;
      const s: unknown = prefs.data()?.jobTypes;
      setAuto(Array.isArray(a) ? a : []);
      setSaved(Array.isArray(s) && s.length ? s : null);
    }).catch(() => setAuto([]));
  }, [user?.uid]);

  const current = saved || auto || [];
  const selected = draft || current;
  const dirty = draft && !sameSet(draft, current);
  const visible = useMemo(
    () => (showAll ? JOB_TYPES : JOB_TYPES.filter((t) => selected.includes(t.id))),
    [showAll, selected]
  );

  const toggle = (id: string) => {
    const base = draft || current;
    setDraft(base.includes(id) ? base.filter((x) => x !== id) : [...base, id]);
  };

  const save = async (next: string[] | null) => {
    setSaving(true);
    try {
      // Matching the resume's default means "follow the resume" — store nothing.
      const followResume = !next || (auto && sameSet(next, auto));
      await setDoc(doc(db, "users", user.uid, "settings", "preferences"), { jobTypes: followResume ? deleteField() : next }, { merge: true });
      setSaved(followResume ? null : next);
      setDraft(null);
      track("job_types_saved", { count: (next || auto || []).length, custom: !followResume });
      showToast("Saved. Scores update over the next few syncs.", "success");
    } catch {
      showToast("Couldn't save job types", "error");
    } finally {
      setSaving(false);
    }
  };

  useBootTask("job types", auto === null);
  // Loading: the card's shape (title, line, a row of job-type chips), not nothing then a card popping in.
  if (auto === null) return (
    <CardSkeleton footer={false}>
      <div className="col-span-full flex flex-wrap gap-2">
        {[28, 36, 24, 32, 40, 28, 36, 24].map((w, i) => <Skeleton key={i} className="h-9" style={{ width: `${w * 4}px` }} />)}
      </div>
    </CardSkeleton>
  );

  const description = current.length === 0
    ? "Add your resume and these fill in from your experience. Until then every job is scored."
    : saved
      ? "Your own pick. Other job types show as not your field and aren't scored."
      : "Picked from your resume. Other job types show as not your field and aren't scored.";

  return (
    <SectionCard
      title="Job types to score"
      description={description}
      action={
        <ActionButton variant="link" onClick={() => setShowAll((v) => !v)} className="whitespace-nowrap">
          {showAll ? "Show selected" : "Edit"}
        </ActionButton>
      }
      footer={(dirty || (showAll && saved)) ? (
        <>
          {saved && auto.length > 0 && (
            <ActionButton variant="ghost" disabled={saving} onClick={() => save(null)} className="mr-auto">
              Match my resume again
            </ActionButton>
          )}
          {dirty && <ActionButton variant="ghost" onClick={() => setDraft(null)}>Cancel</ActionButton>}
          {dirty && (
            <ActionButton disabled={selected.length === 0} loading={saving} loadingLabel="Saving…" onClick={() => save(selected)}>
              Save job types
            </ActionButton>
          )}
        </>
      ) : undefined}
    >
      {visible.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {visible.map((t) => {
            const on = selected.includes(t.id);
            return (
              <ToggleChip
                key={t.id}
                pressed={on}
                disabled={!showAll}
                onClick={() => toggle(t.id)}
              >
                {t.label}
              </ToggleChip>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}
