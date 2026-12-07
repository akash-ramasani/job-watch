// Strict eligibility statements: a sentence that states a condition of THIS job or company.
const EEO_LIST = /\b(race|color|religion|creed|sex|gender|sexual orientation|national origin|ancestry|disability|veteran|marital|age)\b[^.]{0,200}\b(race|color|religion|creed|sex|gender|sexual orientation|national origin|ancestry|disability|veteran|marital|age)\b/i;
export const ELIG_STRICT = [
  ["sponsorship", /\b((will|does|do|can|is|are)(\s+not|n'?t)|unable to|cannot|no)\b[^.]{0,60}\b(sponsor\w*|visa)\b|\b(visa|immigration|employment|work) sponsorship\b[^.]{0,80}\b(not|unavailable|available|offered|provided|eligible|considered|required)\b|\bsponsor(ship)?\b[^.]{0,40}\b(h-?1b|visa|work authori[sz]ation|employment)\b|\bwithout (the need for |requiring )?(current or future )?(visa )?sponsorship\b|\b(we|company) (will|can|do|are able to) (offer|provide|consider) (visa|immigration) sponsor/i],
  ["work authorization", /\b(must|should|need to|required to|have to)\b[^.]{0,40}\b(be )?(legally )?(authori[sz]ed|eligible|permitted|entitled)\b[^.]{0,30}\bto work\b|\b(legal(ly)?|valid|current|proof of) (work authori[sz]ation|right to work|authori[sz]ation to work)\b|\bwork authori[sz]ation\b[^.]{0,40}\b(required|must|needed)\b|\bright to work in\b/i],
  ["citizenship", /\b(must|required|requires|need|only|limited to|restricted to)\b[^.]{0,60}\b(u\.?s\.?|united states|us|american|canadian|uk|british|australian) (citizen(s|ship)?|person(s)?|national(s)?)\b|\b(u\.?s\.?|united states) citizen(s|ship)?\b[^.]{0,40}\b(required|only|must|is a requirement)\b|\bu\.?s\.? person(s)?\b|\b(lawful )?permanent resident\b|\bgreen card (holder|required)/i],
  ["clearance", /\b(security )?clearance\b[^.]{0,60}\b(required|must|eligib|obtain|maintain|active|current|hold|ability to)\b|\b(must|ability to|able to|required to|eligible to)\b[^.]{0,40}\b(obtain|hold|maintain|possess|have)\b[^.]{0,30}\b(a |an )?(security |government )?clearance\b|\b(active|current) (ts\/sci|top secret|secret|public trust|dod|doe)\b|\bts\/sci\b|\b(top secret|secret) (security )?clearance\b|\bpolygraph\b/i],
  ["export control", /\bitar\b|\bexport[- ]control(led|s)?\b|\bear\b[^.]{0,30}\bregulations\b|\bexport administration regulations\b/i],
  ["location requirement", /\b(must|required to|need to|expected to|have to)\b[^.]{0,40}\b(be (located|based)|reside|live|relocate|work (on-?site|from (the|our) office|in[- ]person))\b|\b(on-?site|in[- ]office|in[- ]person)\b[^.]{0,30}\b(\d|five|four|three|two) days\b|\b(\d|five|four|three|two) days (a|per) week\b[^.]{0,30}\b(office|on-?site|in[- ]person)\b|\bnot (a )?remote\b|\brelocation (is )?(required|assistance (is )?(not )?(available|provided|offered))\b/i],
];
/** Sentences of a paragraph that state an eligibility fact: [{ kind, sentence }]. */
export function eligibility(text) {
  const out = [];
  for (const s of String(text).split(/(?<=[.!?;])\s+(?=[A-Z("])|\s*[•·]\s*/)) {
    if (s.length < 15 || s.length > 600) continue;
    for (const [kind, re] of ELIG_STRICT) { if (!re.test(s)) continue; if (kind === "citizenship" && EEO_LIST.test(s) && !/\b(must|required|requires|only)\b/i.test(s)) continue; out.push({ kind, sentence: s.trim() }); break; }
  }
  return out;
}
