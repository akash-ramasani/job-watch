// normalize-profiles.mjs — write down properly what accounts saved before the Profile page's rules existed
// (src/lib/normalize.ts, 2026-12-12): a city's capitals, a state's own name, a ZIP's hyphen, a school typed with no
// capitals. The Profile page shows these fields this way already and saves them so when their card next saves;
// this does it at once for every account, so application forms get the same text in the meantime.
//
//   node scripts/normalize-profiles.mjs            what would change, account by account (nothing is written)
//   node scripts/normalize-profiles.mjs --write    write it
//
// Only the text boxes the rules cover are touched, and only when the rule changes them. Needs Node 22.18 or newer
// (it reads the website's TypeScript rules directly) and worker/service-account.json.
import { db } from "../worker/lib/firestore.mjs";
import { cityName, nameList, personName, stateName, streetLine, tidy, titleIfLower, webAddress, zipCode } from "../src/lib/normalize.ts";
import { schoolText } from "../src/lib/education.ts";

const RULES = {
  firstName: personName, middleName: personName, lastName: personName,
  addressLine1: streetLine, addressLine2: streetLine, city: cityName, region: stateName, postalCode: zipCode, country: tidy,
  portfolio: webAddress, hourlyRate: tidy, salaryExpectation: tidy, startupCompanies: nameList,
};
const SCHOOL_BOXES = ["institution", "degree", "field", "startDate", "endDate", "gpa"];
const write = process.argv.includes("--write");
const d = await db();
const users = await d.collection("users").get();
let accounts = 0, boxes = 0;
for (const doc of users.docs) {
  const u = doc.data(), patch = {}, lines = [];
  for (const [k, rule] of Object.entries(RULES)) {
    if (typeof u[k] !== "string") continue;
    const v = rule(u[k]);
    if (v !== u[k]) { patch[k] = v; lines.push(`  ${k}: ${JSON.stringify(u[k])} -> ${JSON.stringify(v)}`); }
  }
  if (patch.firstName !== undefined || patch.lastName !== undefined) {
    const full = `${patch.firstName ?? u.firstName ?? ""} ${patch.lastName ?? u.lastName ?? ""}`.trim();
    if (typeof u.fullName === "string" && full && full !== u.fullName) { patch.fullName = full; lines.push(`  fullName: ${JSON.stringify(u.fullName)} -> ${JSON.stringify(full)}`); }
  }
  if (Array.isArray(u.applicationEducation)) {
    const next = u.applicationEducation.map((s) => (s && typeof s === "object" ? { ...s, ...Object.fromEntries(SCHOOL_BOXES.filter((k) => typeof s[k] === "string").map((k) => [k, schoolText(k, s[k])])) } : s));
    u.applicationEducation.forEach((s, i) => { for (const k of SCHOOL_BOXES) if (s && typeof s[k] === "string" && next[i][k] !== s[k]) lines.push(`  school ${i + 1} ${k}: ${JSON.stringify(s[k])} -> ${JSON.stringify(next[i][k])}`); });
    if (JSON.stringify(next) !== JSON.stringify(u.applicationEducation)) patch.applicationEducation = next;
  }
  if (!lines.length) continue;
  accounts++; boxes += lines.length;
  // The account is named by the start of its id only: this prints to a terminal.
  console.log(`${doc.id.slice(0, 6)}…`);
  for (const l of lines) console.log(l);
  if (write) await doc.ref.set(patch, { merge: true });
}
console.log(`${users.size} accounts read; ${boxes} boxes in ${accounts} accounts ${write ? "written" : "would change (run with --write)"}.`);
process.exit(0);
