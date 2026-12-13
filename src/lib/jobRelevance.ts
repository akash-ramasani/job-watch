// Is a job related to this user? Used to hide unrelated jobs everywhere jobs are listed.
//
// Jobs are shared by all users; each user has job types (their pick on the
// Settings page, else read from their resume by the scorer). A job is unrelated when
//   - the scorer said so: skipped as another job type, or judged a different
//     field by the AI or the rule score (rollup flag `o`, or an older skip `t`), or
//   - it has no current score and its title's types (`fam`, on the job lists)
//     include none of the user's types.
// Anything the scorer judged related, and anything we can't tell, is shown.

import { useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firestore";
import { isRelatedJob, type Standing } from "./jobRelevanceCore";
import type { UserMeta } from "../types";

export { isRelatedJob };

/** Citizenship, U.S.-person status and sponsorship need: which posting flags hide a job (same as the backend's
 *  standingOf in functions/lib/eligibility.cjs). */
export function standingFor(userMeta: Pick<UserMeta, "requiresSponsorship" | "citizenshipCountry" | "currentVisaStatus"> | null | undefined): Standing {
  const needs = needsSponsorship(userMeta);
  const citizenship = String(userMeta?.citizenshipCountry || "").trim();
  const status = String(userMeta?.currentVisaStatus || "");
  if (!citizenship && !status) return { needsSponsorship: needs, usCitizen: !needs, usPerson: !needs };
  const usCitizen = /^(u\.?\s?s\.?(\s?a\.?)?|usa|united states( of america)?|american|us citizen)$/i.test(citizenship);
  // From the citizenship and the status only, as the server works it out (derivedStatus.cjs): nothing saved on a
  // record says who is a U.S. person (the owner, 2026-12-13).
  const usPerson = usCitizen || ["Green card", "Asylee or refugee"].includes(status);
  return { needsSponsorship: needs, usCitizen, usPerson };
}

/** Does this user need visa sponsorship? (Profile form: requiresSponsorship.) */
export const needsSponsorship = (userMeta: Pick<UserMeta, "requiresSponsorship"> | null | undefined): boolean => /^y(es)?$/i.test(String(userMeta?.requiresSponsorship || "").trim());

/** The user's job types: their own pick, else the ones read from their resume. null while loading or unknown. */
export function useJobTypes(uid: string | null | undefined): string[] | null {
  const [types, setTypes] = useState<string[] | null>(null);
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    Promise.all([getDoc(doc(db, "users", uid, "settings", "preferences")), getDoc(doc(db, "users", uid, "settings", "scoring"))])
      .then(([prefs, scoring]) => {
        const saved = prefs.data()?.jobTypes;
        const auto = scoring.data()?.autoJobTypes;
        if (alive) setTypes(Array.isArray(saved) && saved.length ? saved : Array.isArray(auto) && auto.length ? auto : []);
      })
      .catch(() => { if (alive) setTypes([]); });
    return () => { alive = false; };
  }, [uid]);
  return types;
}
