"use client";

// CompanyListCard — a list of company names kept in settings/preferences, added several at once and removed one by
// one. Behind the Profile page's "Companies to skip" (SkipCompaniesCard) and "Companies to auto-apply to"
// (AutoApplyCompaniesCard). Names are matched as typed: "CVS" covers "CVS Health" (lib/companyExclude).
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { arrayRemove, arrayUnion, doc, increment, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../firestore";
import { useToast } from "./Toast/ToastProvider";
import { track } from "../lib/analytics";
import type { AuthUser, Preferences } from "../types";
import { ActionButton, RemovableChip, SectionCard, TextInput } from "./kit";

/** The two lists a person keeps (`users/{uid}/settings/preferences`). */
export type CompanyListField = "excludedCompanies" | "autoApplyOnlyCompanies";

interface CompanyListCardProps {
  user: Pick<AuthUser, "uid">;
  /** The field of settings/preferences that holds this list. */
  field: CompanyListField;
  title: string;
  description: ReactNode;
  /** Names the input and the list for screen readers: "Companies to skip". */
  label: string;
  /** What the chip's remove button says: "Stop skipping Costco". */
  removeLabel: (name: string) => string;
  /** The toast after an add: "Costco, CVS: never applied to…". */
  added: (names: string[]) => string;
  /** The analytics event for an add. */
  event: string;
  /** A line under the chips, given both lists as they are now (what an empty list means, names on both lists). */
  note?: (lists: Record<CompanyListField, string[]>) => ReactNode;
}

const namesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export default function CompanyListCard({ user, field, title, description, label, removeLabel, added, event, note }: CompanyListCardProps) {
  const { showToast } = useToast();
  const [lists, setLists] = useState<Record<CompanyListField, string[]>>({ excludedCompanies: [], autoApplyOnlyCompanies: [] });
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const list = lists[field];

  useEffect(() => {
    if (!user?.uid) return;
    return onSnapshot(doc(db, "users", user.uid, "settings", "preferences"), (s) => {
      const p = (s.data() || {}) as Partial<Preferences>;
      setLists({ excludedCompanies: namesOf(p.excludedCompanies), autoApplyOnlyCompanies: namesOf(p.autoApplyOnlyCompanies) });
    }, () => {});
  }, [user?.uid]);

  const ref = () => doc(db, "users", user.uid, "settings", "preferences");
  // The extension keeps the queue it last fetched for up to 15 minutes; moving the apply signal has it fetch the
  // queue again at once, so a company added to or taken off a list is not applied to (or waited on) meanwhile.
  const refreshQueue = () => setDoc(doc(db, "users", user.uid, "syncState", "applySignal"), { at: serverTimestamp(), n: increment(1) }, { merge: true }).catch(() => {});
  const add = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault?.();
    // Several at once: "U.S. Bank, Costco, CVS".
    const names = text.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean)
      .filter((n, i, all) => all.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i)
      .filter((n) => !list.some((c) => c.toLowerCase() === n.toLowerCase()));
    if (!names.length) { setText(""); return; }
    setSaving(true);
    try {
      await setDoc(ref(), { [field]: arrayUnion(...names) }, { merge: true });
      setText("");
      track(event, { count: names.length });
      showToast(added(names), "success");
      void refreshQueue();
    } catch {
      showToast("Couldn't save the companies", "error");
    } finally {
      setSaving(false);
    }
  };
  const remove = async (name: string) => {
    try { await setDoc(ref(), { [field]: arrayRemove(name) }, { merge: true }); void refreshQueue(); }
    catch { showToast("Couldn't remove it", "error"); }
  };

  const under = note?.(lists);
  return (
    <SectionCard title={title} description={description} onSubmit={add}>
      <div className="max-w-2xl">
        <div className="flex gap-2">
          <TextInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1"
            placeholder="Company names, separated by commas"
            aria-label={label}
          />
          <ActionButton type="submit" className="h-[38px] shrink-0" disabled={!text.trim()} loading={saving} loadingLabel="Adding…">
            Add
          </ActionButton>
        </div>
        {list.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {list.map((c) => (
              <RemovableChip key={c} onRemove={() => remove(c)} removeLabel={removeLabel(c)}>
                {c}
              </RemovableChip>
            ))}
          </div>
        )}
        {under && <p className="mt-3 text-xs/5 text-gray-500">{under}</p>}
      </div>
    </SectionCard>
  );
}
