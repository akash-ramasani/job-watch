// derivedStatus.cjs — answers worked out from the Profile instead of asked.
//
// "Are you a U.S. Person for export control purposes?" follows from citizenship (the person's call, 2026-12-07):
// a U.S. citizen is one, so Yes. Anyone else is one only as a green-card holder, asylee or refugee; the Profile no
// longer asks, so it is No, unless the person had said Yes before (that answer was theirs and is kept).
// Every place the application code reads the user's Profile goes through withDerivedStatus.

const US = /^\s*(u\.?\s?s\.?(\s?a\.?)?|usa|united states( of america)?|american|us citizen)\s*$/i;

/** "United States", "USA", "US", "U.S.", "American": a U.S. citizen. */
function isUsCitizen(citizenship) { return US.test(String(citizenship || "")); }

/** The Profile with the derived answers filled in. */
function withDerivedStatus(user) {
  const u = user || {};
  const us = isUsCitizen(u.citizenshipCountry);
  const saidYes = /^y/i.test(String(u.usPersonExportControl || ""));
  return { ...u, usPersonExportControl: us || saidYes ? "Yes" : "No" };
}

module.exports = { isUsCitizen, withDerivedStatus };
