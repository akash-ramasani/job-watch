// How text typed on the Profile and Settings pages is written down (src/lib/normalize.ts). Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { US_STATES, cityName, nameList, personName, placeText, prose, stateName, streetLine, suggestState, tidy, tidyLines, titleIfLower, webAddress, zipCode } from "./normalize.ts";

const each = (fn: (t: unknown) => string, cases: [unknown, string][]) => { for (const [typed, want] of cases) assert.equal(fn(typed), want, JSON.stringify(typed)); };

test("spaces: none at the ends, one between words", () => {
  each(tidy, [["  San   Francisco ", "San Francisco"], ["\tx\n y", "x y"], ["", ""], [null, ""], [undefined, ""], [42, "42"]]);
});

test("a city always has its capitals", () => {
  each(cityName, [
    ["san francisco", "San Francisco"], ["SAN FRANCISCO", "San Francisco"], ["san Francisco", "San Francisco"], ["San francisco", "San Francisco"],
    ["  new   york ", "New York"], ["king of prussia", "King of Prussia"], ["lake in the hills", "Lake in the Hills"], ["fond du lac", "Fond du Lac"],
    ["winston-salem", "Winston-Salem"], ["o'fallon", "O'Fallon"], ["st. louis", "St. Louis"], ["la jolla", "La Jolla"], ["los angeles", "Los Angeles"],
    ["McAllen", "McAllen"], ["mcAllen", "McAllen"], ["DeKalb", "DeKalb"], ["San Francisco", "San Francisco"], ["", ""],
  ]);
});

test("a person's name: typed without capitals it gets them; typed with its own, it is left alone", () => {
  each(personName, [
    ["akash", "Akash"], ["AKASH", "Akash"], ["  ramasani ", "Ramasani"], ["mary-jane", "Mary-Jane"], ["o'brien", "O'Brien"], ["anna maria", "Anna Maria"],
    ["McDonald", "McDonald"], ["van der Berg", "van der Berg"], ["de la Cruz", "de la Cruz"], ["DeShawn", "DeShawn"], ["J", "J"], ["", ""],
  ]);
});

test("a street line", () => {
  each(streetLine, [
    ["1025 sutter st", "1025 Sutter St"], ["1025 SUTTER ST", "1025 Sutter St"], ["apt 20", "Apt 20"], ["apt 4b", "Apt 4B"], ["unit b2", "Unit B2"],
    ["55 nw 5th ave", "55 NW 5th Ave"], ["po box 12", "PO Box 12"], ["123 main st.  suite 300", "123 Main St. Suite 300"], ["#4b", "#4B"],
    ["1025 Sutter St", "1025 Sutter St"], ["One Market Plaza", "One Market Plaza"], ["", ""],
  ]);
});

test("a state is written as its own name, from any capitals or its two letters", () => {
  each(stateName, [["ca", "California"], ["CA", "California"], ["california", "California"], ["CALIFORNIA", "California"], ["Ny", "New York"], ["new york", "New York"],
    ["d.c.", "District of Columbia"], ["dc", "District of Columbia"], [" texas ", "Texas"], ["ontario", "Ontario"], ["british columbia", "British Columbia"], ["", ""]]);
  assert.equal(US_STATES.length, 52, "the fifty states, the District of Columbia and Puerto Rico");
  assert.equal(new Set(US_STATES.map(([, code]) => code)).size, 52);
});

test("the State box suggests the state the typing is heading for", () => {
  assert.deepEqual(suggestState("c"), { name: "California", rest: "alifornia" });
  assert.deepEqual(suggestState("cal"), { name: "California", rest: "ifornia" });
  assert.deepEqual(suggestState("CAL"), { name: "California", rest: "ifornia" }, "whatever capitals were typed");
  assert.deepEqual(suggestState("co"), { name: "Colorado", rest: "lorado" }, "two letters that begin their own state's name");
  assert.deepEqual(suggestState("new"), { name: "New Hampshire", rest: " Hampshire" });
  assert.deepEqual(suggestState("new y"), { name: "New York", rest: "ork" });
  assert.deepEqual(suggestState("New York"), null, "already there in full");
  assert.deepEqual(suggestState("new york"), { name: "New York", rest: "" }, "there but for its capitals: Tab sets them");
  assert.deepEqual(suggestState("zz"), null);
  assert.deepEqual(suggestState(""), null);
  assert.deepEqual(suggestState("   "), null);
});

test("two letters that are a state's code mean that state", () => {
  assert.deepEqual(suggestState("ny"), { name: "New York", rest: null }, "the name does not start with them: shown beside the typing");
  assert.deepEqual(suggestState("tx"), { name: "Texas", rest: null });
  assert.deepEqual(suggestState("ca"), { name: "California", rest: "lifornia" });
  assert.deepEqual(suggestState("ma"), { name: "Massachusetts", rest: "ssachusetts" }, "MA is Massachusetts, though Maine comes first by name");
  assert.deepEqual(suggestState("mai"), { name: "Maine", rest: "ne" });
  assert.deepEqual(suggestState("in"), { name: "Indiana", rest: "diana" });
  for (const [name, code] of US_STATES) assert.equal(suggestState(code.toLowerCase())?.name ?? name, name, `${code} -> ${name}`);
});

test("a ZIP code", () => {
  each(zipCode, [["94109", "94109"], [" 94109 ", "94109"], ["941091234", "94109-1234"], ["94109 1234", "94109-1234"], ["94109-1234", "94109-1234"], ["M5V 2T6", "M5V 2T6"], ["", ""]]);
});

test("a company, school, degree or field keeps the person's own capitals, and gets some when it has none", () => {
  each(titleIfLower, [
    ["runn technologies", "Runn Technologies"], ["master of science", "Master of Science"], ["university of california, berkeley", "University of California, Berkeley"],
    ["computer science and engineering", "Computer Science and Engineering"], ["IBM", "IBM"], ["eBay", "eBay"], ["PhD in physics", "PhD in physics"],
    ["KL University", "KL University"], ["B.Tech", "B.Tech"], ["  San Jose  State University ", "San Jose State University"], ["", ""],
  ]);
  assert.equal(nameList("runn technologies,acme ,  IBM"), "Runn Technologies, Acme, IBM");
  assert.equal(nameList(" , "), "");
});

test("a web address", () => {
  each(webAddress, [["YourName.com/ ", "yourname.com"], ["https://Akash.dev/Work", "https://akash.dev/Work"], ["HTTPS://EXAMPLE.COM", "https://example.com"],
    ["akash .dev", "akash.dev"], ["yourname.com/projects/", "yourname.com/projects/"], ["", ""]]);
});

test("a place on a resume", () => {
  each(placeText, [["san francisco, ca", "San Francisco, CA"], ["San Francisco , California", "San Francisco, California"], ["remote", "Remote"], ["hyderabad, india", "Hyderabad, India"], ["new york,ny", "New York, NY"], ["", ""]]);
});

test("lines and sentences keep the person's words", () => {
  assert.equal(tidyLines("  AWS SAA \n\n CKA  \n"), "AWS SAA\nCKA");
  assert.equal(prose("  I built   the thing.  \r\n\r\n\r\n\r\nThen  shipped it.\t \n"), "I built the thing.\n\nThen shipped it.");
  assert.equal(prose("one line"), "one line");
  assert.equal(prose(null), "");
});

test("every rule gives the same text when applied to its own result", () => {
  const samples = ["san francisco", "AKASH", "1025 sutter st apt 4b", "ca", "941091234", "runn technologies", "120000", "YourName.com/", "new york,ny", " a  b \n\n\n c "];
  for (const fn of [tidy, cityName, personName, streetLine, stateName, zipCode, titleIfLower, nameList, webAddress, placeText, tidyLines, prose])
    for (const t of samples) assert.equal(fn(fn(t)), fn(t), `${fn.name}(${JSON.stringify(t)})`);
});
