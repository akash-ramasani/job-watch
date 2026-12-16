// The style cleanup (lib/apply/style.mjs) keeps words whose symbols are part
// of the word, for every caller: "C++" / "C#" / ".NET" had become "C" / "NET"
// and links and emails were broken apart in written answers that did not go
// through ai-text.cjs keepTokens (2026-12-05).
const test = require("node:test");
const assert = require("node:assert/strict");
const { keepTokens } = require("../lib/apply/ai-text.cjs");

let st;
test.before(async () => { st = await import("../lib/apply/style.mjs"); });

test("sanitizeText keeps C++, C#, F#, .NET and ASP.NET", () => {
  assert.equal(st.sanitizeText("I write C++ and C# daily."), "I write C++ and C# daily.");
  assert.equal(st.sanitizeText("I built it with .NET, ASP.NET and F#"), "I built it with .NET, ASP.NET and F#.");
  assert.equal(st.sanitizeText("c++, c# and .net"), "C++, C# and .NET.");
  assert.equal(st.sanitizeText("Five years of C++ (mostly C++17); some C#!"), "Five years of C++ mostly C++17. Some C#.");
  // A sentence that ends on one still gets its period, and the next starts with a capital.
  assert.equal(st.sanitizeText("I know C++. it is fast"), "I know C++. It is fast.");
});

test("sanitizeText keeps links and email addresses whole", () => {
  assert.equal(st.sanitizeText("See https://github.com/akash/proj"), "See https://github.com/akash/proj.");
  assert.equal(st.sanitizeText("My site is www.example.com/work?id=1&x=2, have a look!"), "My site is www.example.com/work?id=1&x=2, have a look.");
  assert.equal(st.sanitizeText("Email me at first.last+jobs@mail.example.co.uk; thanks"), "Email me at first.last+jobs@mail.example.co.uk. Thanks.");
  // A style word inside a link is part of the link.
  assert.equal(st.sanitizeText("Code: https://github.com/me/robust-leverage."), "Code. https://github.com/me/robust-leverage.");
  // The punctuation after a link is still cleaned.
  assert.equal(st.sanitizeText("(see https://x.io/a); it works!"), "See https://x.io/a. It works.");
});

test("sanitizeBlock keeps them in every paragraph", () => {
  assert.equal(st.sanitizeBlock("I use C# and .NET at work.\n\nMy code: https://github.com/a/b\nMail a@b.com"),
    "I use C# and .NET at work.\n\nMy code. https://github.com/a/b Mail a@b.com.");
});

test("the rest of the cleanup is unchanged", () => {
  // A lone symbol is still dropped or spelled out.
  assert.equal(st.sanitizeText("a + b # c"), "A b c.");
  assert.equal(st.sanitizeText("Python / Go & Rust @ 100%"), "Python or Go and Rust 100 percent.");
  assert.equal(st.sanitizeText("I use Node.js, CI/CD and N/A"), "I use Node.js, CI/CD and N/A.");
  // "C" followed by other symbols, and words that only look like the kept ones.
  assert.equal(st.sanitizeText("Vitamin C+ and abc# and dotnet"), "Vitamin C and abc and dotnet.");
  assert.equal(st.sanitizeText("I leverage robust tools!"), "I use strong tools.");
  // Text that happens to hold a placeholder-like word loses nothing.
  assert.equal(st.sanitizeText("STYLEKEEP0Q is a word, C++ is a language"), "STYLEKEEP0Q is a word, C++ is a language.");
});

test("idempotent, and the same under ai-text's keepTokens wrapper", () => {
  for (const x of ["I use C++; see https://x.io/a!", "Mail a@b.com, or www.me.dev. I like F# and .NET (a lot).", "c# / c++ - both"]) {
    const once = st.sanitizeText(x);
    assert.equal(st.sanitizeText(once), once, x);
    assert.equal(keepTokens(st.sanitizeText, x), once, x);
    assert.ok(!/[;!()]/.test(once), once);
  }
});
