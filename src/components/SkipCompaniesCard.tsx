"use client";

// SkipCompaniesCard — companies this person never wants to apply to
// (settings/preferences.excludedCompanies, the same list as "Hide company" on
// the Jobs page). Their jobs leave the Jobs page and auto-apply skips them.
// Matched by name as typed: "CVS" covers "CVS Health" (lib/companyExclude.ts).
import { useEffect, useState, type FormEvent } from "react";
import { arrayRemove, arrayUnion, doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../firestore";
import { useToast } from "./Toast/ToastProvider";
import { track } from "../lib/analytics";
import { titleIfLower } from "../lib/normalize";
import type { AuthUser } from "../types";
import { ActionButton, RemovableChip, SectionCard, TextInput } from "./kit";

export default function SkipCompaniesCard({ user }: { user: Pick<AuthUser, "uid"> }) {
  const { showToast } = useToast();
  const [list, setList] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    return onSnapshot(doc(db, "users", user.uid, "settings", "preferences"), (s) => {
      const v: unknown = s.data()?.excludedCompanies;
      setList(Array.isArray(v) ? v : []);
    }, () => {});
  }, [user?.uid]);

  const ref = () => doc(db, "users", user.uid, "settings", "preferences");
  const add = async (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault?.();
    // Several at once: "U.S. Bank, Costco, CVS".
    // Each written down properly (lib/normalize.ts): "costco  wholesale" is "Costco Wholesale"; "CVS" and "eBay" stay.
    const names = text.split(/[,\n;]/).map((s) => titleIfLower(s)).filter(Boolean)
      .filter((n, i, all) => all.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i)
      .filter((n) => !list.some((c) => c.toLowerCase() === n.toLowerCase()));
    if (!names.length) { setText(""); return; }
    setSaving(true);
    try {
      await setDoc(ref(), { excludedCompanies: arrayUnion(...names) }, { merge: true });
      setText("");
      track("company_skipped", { count: names.length });
      showToast(`${names.join(", ")}: never applied to, and hidden on the Jobs page.`, "success");
    } catch {
      showToast("Couldn't save the companies", "error");
    } finally {
      setSaving(false);
    }
  };
  const remove = async (name: string) => {
    try { await setDoc(ref(), { excludedCompanies: arrayRemove(name) }, { merge: true }); }
    catch { showToast("Couldn't remove it", "error"); }
  };

  return (
    <SectionCard
      title="Companies to skip"
      description={<>Auto-apply never applies to these, and their jobs are hidden on the Jobs page. A name covers its variants: &quot;CVS&quot; also skips CVS Health.</>}
      onSubmit={add}
    >
      <div className="max-w-2xl">
        <div className="flex gap-2">
          <TextInput
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1"
            placeholder="Company names, separated by commas"
            aria-label="Companies to skip"
          />
          <ActionButton type="submit" className="h-[38px] shrink-0" disabled={!text.trim()} loading={saving} loadingLabel="Adding…">
            Add
          </ActionButton>
        </div>
        {list.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {list.map((c) => (
              <RemovableChip key={c} onRemove={() => remove(c)} removeLabel={`Stop skipping ${c}`}>
                {c}
              </RemovableChip>
            ))}
          </div>
        )}
      </div>
    </SectionCard>
  );
}
