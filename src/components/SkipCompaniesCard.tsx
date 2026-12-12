"use client";

// SkipCompaniesCard — companies this person never wants to apply to
// (settings/preferences.excludedCompanies, the same list as "Hide company" on
// the Jobs page). Their jobs leave the Jobs page and auto-apply skips them.
// Matched by name as typed: "CVS" covers "CVS Health" (lib/companyExclude.js).
import type { AuthUser } from "../types";
import CompanyListCard from "./CompanyListCard";

export default function SkipCompaniesCard({ user }: { user: Pick<AuthUser, "uid"> }) {
  return (
    <CompanyListCard
      user={user}
      field="excludedCompanies"
      title="Companies to skip"
      description={<>Auto-apply never applies to these, and their jobs are hidden on the Jobs page. A name covers its variants: &quot;CVS&quot; also skips CVS Health.</>}
      label="Companies to skip"
      removeLabel={(c) => `Stop skipping ${c}`}
      added={(names) => `${names.join(", ")}: never applied to, and hidden on the Jobs page.`}
      event="company_skipped"
    />
  );
}
