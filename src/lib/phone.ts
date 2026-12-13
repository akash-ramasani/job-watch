// A U.S. phone number as the Profile and Settings pages show it: "+1 (510) 555-0100", as far as it has been typed.
// (The sign-in pages' phone box, kit/PhoneInput, shows the same digits without the "+1": its country is a fixed prefix.)
export function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  // strip leading country code 1 if present
  const local = digits.startsWith("1") ? digits.slice(1) : digits;
  const d = local.slice(0, 10);
  if (d.length === 0) return "";
  if (d.length <= 3) return `+1 (${d}`;
  if (d.length <= 6) return `+1 (${d.slice(0, 3)}) ${d.slice(3)}`;
  return `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}
