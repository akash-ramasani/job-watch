// Two-factor sign-in with an authenticator app (TOTP, Firebase Identity Platform), shared by the Login page and the
// Settings page's Two-factor card: a password sign-in or re-check of an account with 2FA on stops with
// "auth/multi-factor-auth-required"; the 6-digit code from the app finishes it.
import {
  getMultiFactorResolver,
  TotpMultiFactorGenerator,
  type Auth,
  type MultiFactorResolver,
  type UserCredential,
} from "firebase/auth";

/** The resolver when this error asks for the second factor, else null. */
export function mfaResolver(auth: Auth, err: unknown): MultiFactorResolver | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (code !== "auth/multi-factor-auth-required") return null;
  try {
    return getMultiFactorResolver(auth, err as Parameters<typeof getMultiFactorResolver>[1]);
  } catch {
    return null;
  }
}

/** Finish the sign-in with the authenticator app's code. */
export async function resolveWithTotp(resolver: MultiFactorResolver, code: string): Promise<UserCredential> {
  const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  if (!hint) throw new Error("This account's second step is not an authenticator app.");
  const assertion = TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.trim());
  return resolver.resolveSignIn(assertion);
}

/** A readable sentence for the Firebase errors these flows meet. */
export function authErrorText(err: unknown, fallback: string): string {
  const code = String((err as { code?: unknown } | null)?.code || "");
  const map: Record<string, string> = {
    "auth/invalid-verification-code": "That code is not right. Check the app and try again.",
    "auth/invalid-credential": "The current password is not right.",
    "auth/wrong-password": "The current password is not right.",
    "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
    "auth/weak-password": "Choose a stronger password.",
    "auth/password-does-not-meet-requirements": "The password does not meet the rules below.",
    "auth/requires-recent-login": "For your security, enter your current password again.",
    "auth/unverified-email": "Verify your email address first.",
    "auth/maximum-second-factor-count-exceeded": "An authenticator app is already set up.",
  };
  return map[code] || (err instanceof Error && err.message && !/^Firebase:/.test(err.message) ? err.message : fallback);
}
