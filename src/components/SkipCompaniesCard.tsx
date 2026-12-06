"use client";

// SkipCompaniesCard — companies this person never wants to apply to
// (settings/preferences.excludedCompanies, the same list as "Hide company" on
// the Jobs page). Their jobs leave the Jobs page and auto-apply skips them.
// Matched by name as typed: "CVS" covers "CVS Health" (lib/companyExclude.js).
import { useEffect, useState, type FormEvent } from "react";
import { arrayRemove, arrayUnion, doc, onSnapshot, setDoc } from "firebase/firestore";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/HStack";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Token } from "@astryxdesign/core/Token";
import { VStack } from "@astryxdesign/core/VStack";
import { db } from "../firebase";
import { useToast } from "./Toast/ToastProvider";
import { track } from "../lib/analytics";
import type { AuthUser } from "../types";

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
    const names = text.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean)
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
    <VStack gap={3}>
      <VStack gap={0.5}>
        <Text weight="semibold">Companies to skip</Text>
        <Text type="supporting" color="secondary">
          Auto-apply never applies to these, and their jobs are hidden on the Jobs page. A name covers its variants: &quot;CVS&quot; also skips CVS Health.
        </Text>
      </VStack>
      <form onSubmit={add}>
        <HStack gap={2} vAlign="end">
          <StackItem size="fill" className="min-w-0">
            <TextInput
              label="Companies to skip"
              isLabelHidden
              value={text}
              onChange={setText}
              placeholder="Company names, separated by commas"
            />
          </StackItem>
          <Button type="submit" variant="primary" label="Add" isLoading={saving} isDisabled={!text.trim()} />
        </HStack>
      </form>
      {list.length > 0 && (
        <HStack gap={2} wrap="wrap">
          {list.map((c) => (
            <Token
              key={c}
              label={c}
              size="sm"
              description={`Remove to apply to ${c} again`}
              onRemove={() => remove(c)}
            />
          ))}
        </HStack>
      )}
    </VStack>
  );
}
