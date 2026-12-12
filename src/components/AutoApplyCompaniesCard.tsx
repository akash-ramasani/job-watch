"use client";

// AutoApplyCompaniesCard — the companies unattended auto-apply is kept to
// (settings/preferences.autoApplyOnlyCompanies). With a name on the list, the queue takes only those companies'
// matching jobs (functions/lib/apply/autoApply.cjs); with none, every matching company, as before. The Jobs page and
// the card on a job's own form (Auto apply / Review first) are not limited by it. "Companies to skip" wins when a
// company is on both. Matched by name as typed: "CVS" covers "CVS Health" (lib/companyExclude).
import type { AuthUser } from "../types";
import { companyExcluder } from "../lib/companyExclude";
import CompanyListCard from "./CompanyListCard";

export default function AutoApplyCompaniesCard({ user }: { user: Pick<AuthUser, "uid"> }) {
  return (
    <CompanyListCard
      user={user}
      field="autoApplyOnlyCompanies"
      title="Companies to auto-apply to"
      description={<>Auto-apply applies by itself only to these companies, when a job there matches you. Leave the list empty to auto-apply to every matching company. A name covers its variants: &quot;CVS&quot; also takes CVS Health.</>}
      label="Companies to auto-apply to"
      removeLabel={(c) => `Stop auto-applying to ${c}`}
      added={(names) => `${names.join(", ")}: auto-apply now applies only to the companies on this list.`}
      event="company_auto_apply_listed"
      note={({ autoApplyOnlyCompanies: only, excludedCompanies: skip }) => {
        if (!only.length) return "No companies listed: auto-apply applies to every matching company.";
        const skipped = only.filter(companyExcluder(skip));
        return (
          <>
            Jobs at other companies stay on the Jobs page: open one to apply from its form, with Auto apply or Review first.
            {skipped.length > 0 && <> {skipped.join(", ")} {skipped.length === 1 ? "is" : "are"} also under Companies to skip, which wins: not applied to.</>}
          </>
        );
      }}
    />
  );
}
