"use client";

// JobTypesCard — which kinds of jobs get an AI match score for this user.
// Jobs are shared by everyone; each job's type is read from its title, and
// only jobs of the types picked here are scored against this user's resume.
// Defaults come from the resume (settings/scoring.autoJobTypes, written by the
// scorer); a custom pick is saved to settings/preferences.jobTypes.
import { useEffect, useMemo, useState } from "react";
import { deleteField, doc, getDoc, setDoc } from "firebase/firestore";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { MultiSelector } from "@astryxdesign/core/MultiSelector";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { db } from "../firebase";
import { useToast } from "./Toast/ToastProvider";
import { JOB_TYPES } from "../lib/jobTypes";
import { track } from "../lib/analytics";
import type { AuthUser } from "../types";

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
  // The picked types in list order: read-only Tokens, removable while editing.
  const selectedTypes = useMemo(() => JOB_TYPES.filter((t) => selected.includes(t.id)), [selected]);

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

  if (auto === null) return null;

  return (
    <VStack gap={3}>
      <HStack gap={4} vAlign="start" hAlign="between">
        <StackItem size="fill" className="min-w-0">
          <VStack gap={0.5}>
            <Text weight="semibold">Job types to score</Text>
            <Text type="supporting" color="secondary">
              {current.length === 0
                ? "Add your resume and these fill in from your experience. Until then every job is scored."
                : saved
                  ? "Your own pick. Other job types show as not your field and aren't scored."
                  : "Picked from your resume. Other job types show as not your field and aren't scored."}
            </Text>
          </VStack>
        </StackItem>
        <Button variant="ghost" size="sm" label={showAll ? "Show selected" : "Edit"} onClick={() => setShowAll((v) => !v)} />
      </HStack>

      {showAll ? (
        <MultiSelector
          label="Job types to score"
          isLabelHidden
          options={JOB_TYPES.map((t) => ({ value: t.id, label: t.label }))}
          value={selected}
          onChange={(next) => setDraft(next)}
          triggerDisplay="count"
          formatValue={(items) => `${items.length} of ${JOB_TYPES.length} job types`}
          hasSearch
          placeholder="Pick job types"
          width="100%"
        />
      ) : null}

      {selectedTypes.length > 0 && (
        <HStack gap={2} wrap="wrap">
          {selectedTypes.map((t) => (
            <Token
              key={t.id}
              label={t.label}
              size="sm"
              onRemove={showAll ? () => toggle(t.id) : undefined}
            />
          ))}
        </HStack>
      )}

      {(dirty || (showAll && saved)) && (
        <HStack gap={2} vAlign="center" wrap="wrap">
          {dirty && (
            <Button variant="primary" size="sm" label="Save" isLoading={saving} isDisabled={selected.length === 0} onClick={() => save(selected)} />
          )}
          {dirty && <Button variant="ghost" size="sm" label="Cancel" onClick={() => setDraft(null)} />}
          {saved && auto.length > 0 && (
            <StackItem className="ml-auto">
              <Button variant="ghost" size="sm" label="Match my resume again" isDisabled={saving} onClick={() => save(null)} />
            </StackItem>
          )}
        </HStack>
      )}
    </VStack>
  );
}
