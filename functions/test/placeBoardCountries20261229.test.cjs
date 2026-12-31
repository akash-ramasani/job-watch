// A posting whose board lists its countries, none of them the US, with a country in the list whose name is also a US
// state or town. Ruby Labs' "Senior Backend Engineer" (Ashby, 2026-12-29) gave 25 countries, as addresses and as the
// location text alike; "Malta" was read as Malta, NY and "Georgia" as the state, the job was stored as "Albany, NY",
// queued, and its form was opened four times. Two rules keep it out, each on its own: the board's countries
// (lib/jobPlace.cjs withoutBoardCountries) and the text (lib/resumeLocation.cjs, a namesake among countries).
const test = require("node:test");
const assert = require("node:assert/strict");
const { withoutBoardCountries } = require("../lib/jobPlace.cjs");
const { chooseResumeLocation } = require("../lib/resumeLocation.cjs");
const { placeOfJob, extractLocationTokens } = require("../index.js").__internals;

const job = (locationName, extra = {}) => ({ locationName, locationTokens: extractLocationTokens(locationName), title: "Senior Backend Engineer", ...extra });
const place = (locationName, countries = [], extra = {}) => placeOfJob(job(locationName, { countries, ...extra }));

const RUBY = "European Union; Moldova; Latvia; Albania; North Macedonia; Slovakia; Malta; Croatia; Czech Republic; Slovenia; Romania; Spain; Bulgaria; Kazakhstan; Poland; Hungary; Montenegro; Estonia; Ukraine; Cyprus; Lithuania; Greece; Serbia; Bosnia; Georgia";
const RUBY_COUNTRIES = RUBY.split("; ").map((c) => c.toUpperCase());

test("the posting as it came in: 25 board countries, none the US", () => {
  const p = place(RUBY, RUBY_COUNTRIES, { isRemote: true });
  assert.equal(p.inUS, false);
  assert.equal(p.remote, true, "still a remote job");
  assert.deepEqual(p.countries, RUBY_COUNTRIES);
  // By the board's countries alone: every piece of the text is one of them, so nothing is left to read as a US place.
  const rest = withoutBoardCountries(job(RUBY, { countries: RUBY_COUNTRIES }), RUBY_COUNTRIES);
  assert.equal(rest.locationName, "");
  assert.deepEqual(rest.locationTokens, []);
});

test("the same text from a board that gives no countries is abroad by the text alone", () => {
  const p = place(RUBY, []);
  assert.equal(p.inUS, false);
  assert.equal(p.why, "abroad-location");
  assert.match(chooseResumeLocation({ locationName: RUBY }).reason, /default/, "no US city is read out of the list");
  for (const l of ["Spain; Poland; Georgia; Malta", "Malta; Georgia; Spain; Poland", "Spain; Poland; Malta", "Latvia; Estonia; Malta; Georgia", "San Marino; Italy; Spain"]) {
    assert.equal(place(l).inUS, false, l);
  }
});

test("a piece of the text that is one of the board's countries is that country", () => {
  assert.equal(place("Georgia", ["GEORGIA"]).why, "abroad-board");
  assert.equal(place("Remote (Georgia)", ["GEORGIA"], { isRemote: true }).why, "abroad-board");
  assert.equal(place("Georgia (Remote)", ["GEORGIA"]).inUS, false);
  assert.equal(place("Remote - Malta", ["MALTA"]).inUS, false);
  assert.equal(place("San Marino", ["SAN MARINO"]).why, "abroad-board");
  assert.equal(place("Malta, Georgia", ["MALTA", "GEORGIA"]).why, "abroad-board");
  // boards that give a code (Workday, Lever)
  assert.equal(place("Georgia", ["GE"]).why, "abroad-board");
  assert.equal(place("Malta", ["MT"]).inUS, false);
  assert.equal(place("San Marino", ["SM"]).why, "abroad-board");
});

test("the board's countries only take a job out, never let one in", () => {
  // The whole text is abroad (Georgia among countries); the board lists two of the three. Without those two the text
  // would be "Georgia" alone, the state: the first reading stands.
  assert.equal(place("Spain; Poland; Georgia", ["SPAIN", "POLAND"]).inUS, false);
  assert.equal(place("Spain; Poland; Georgia", []).inUS, false);
  // Whatever the board lists, a job is in the US only if it was without the board's list too.
  const lists = ["Spain; Poland; Georgia", "Georgia; Malta", "Malta; Spain", "Austin, TX; Spain", "Remote; Georgia", "Georgia", "Malta", "London; Malta", "Spain; Dublin", "Poland; Georgia; Florida"];
  const boards = [["SPAIN"], ["SPAIN", "POLAND"], ["GEORGIA"], ["MALTA"], ["GEORGIA", "MALTA"], ["GE"], ["MT"], ["CANADA"]];
  for (const l of lists) for (const c of boards) {
    const withBoard = place(l, c);
    if (withBoard.inUS) assert.equal(place(l, []).inUS, true, `${l} with ${c}`);
  }
});

test("what is left of the text is read as before", () => {
  // a US place beside a board country abroad is still that place
  const austin = place("Austin, TX; Malta", ["MALTA"]);
  assert.equal(austin.inUS, true);
  assert.equal(austin.display, "Austin, TX 78701");
  assert.equal(place("Austin, TX", ["CA"]).inUS, true);
  assert.equal(place("Remote - US", ["CA"]).inUS, true);
  // a town and its state are one place, not two countries
  assert.equal(place("Atlanta, Georgia", ["GEORGIA"]).inUS, true);
  // the board says US: nothing is taken out
  assert.equal(place("Georgia", ["US"]).why, "board-us");
  assert.equal(place("Malta, NY", ["US"]).display, "Albany, NY 12207");
  const j = job("Georgia", { countries: ["US"] });
  assert.equal(withoutBoardCountries(j, ["US"]), j);
  assert.equal(withoutBoardCountries(j, []), j);
  // a board country the text does not name changes nothing
  const k = job("Austin, TX", { countries: ["CANADA"] });
  assert.equal(withoutBoardCountries(k, ["CANADA"]), k);
});

test("the state and the towns keep their own readings", () => {
  for (const l of ["Georgia", "Atlanta, Georgia", "Remote; Georgia; Florida", "Georgia; Florida; Spain; Poland", "Malta, NY", "USA - New York - Malta", "Malta, NY; Spain; Poland", "San Marino, CA"]) {
    assert.equal(place(l).inUS, true, l);
  }
  assert.equal(place("Malta, NY").display, "Albany, NY 12207");
  assert.equal(place("Georgia").display, "Atlanta, GA 30309");
  // one country beside the name is not enough to call it the country
  assert.equal(place("Georgia; Canada").inUS, true);
});
