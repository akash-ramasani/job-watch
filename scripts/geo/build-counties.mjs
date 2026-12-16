// build-counties.mjs — functions/lib/data/usCounties.json from the US Census 2023 county gazetteer
// (https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2023_Gazetteer/2023_Gaz_counties_national.zip):
// { "CT": { "fairfield": [lat, lng], … }, … }, the county's inner point. Read by resumeLocation.cjs for
// "Norwalk, Fairfield, United States" listings.
//
// Usage: node scripts/geo/build-counties.mjs <path to 2023_Gaz_counties_national.txt>
import { readFileSync, writeFileSync } from "node:fs";

const [src] = process.argv.slice(2);
if (!src) { console.error("give the path to 2023_Gaz_counties_national.txt"); process.exit(1); }
const out = {};
const lines = readFileSync(src, "utf8").split(/\r?\n/).slice(1).filter(Boolean);
for (const line of lines) {
  const [st, , , name, , , , , lat, lng] = line.split("\t").map((x) => x.trim());
  const key = name.toLowerCase().replace(/\s+(county|parish|borough|city and borough|census area|municipality|municipio|planning region)$/, "").trim();
  (out[st] ||= {})[key] = [Number(Number(lat).toFixed(4)), Number(Number(lng).toFixed(4))];
}
// Connecticut is listed by planning region since 2022, but job boards still write its eight old counties.
Object.assign(out.CT, { fairfield: [41.2289, -73.3664], hartford: [41.8064, -72.7329], litchfield: [41.792, -73.235], middlesex: [41.4347, -72.5229],
  "new haven": [41.3497, -72.9001], "new london": [41.4728, -72.1083], tolland: [41.855, -72.3365], windham: [41.8248, -71.9906] });
writeFileSync(new URL("../../functions/lib/data/usCounties.json", import.meta.url), JSON.stringify(out));
console.log(`${lines.length} counties in ${Object.keys(out).length} states and territories`);
