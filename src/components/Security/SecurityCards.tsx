"use client";

// Settings > Password and Two-factor authentication (2026-12-09; on the Profile page until 2026-12-12).
// Password: the current one, then the new one twice; an account that signs in only by phone sets its first password.
// 2FA: an authenticator app (Google Authenticator, 1Password, Authy…), set up with a QR code and turned on by its
// first code; at sign-in the app's code is asked after the password (src/lib/mfa.ts). Both ask the current password
// again first, as Firebase requires a recent sign-in, and that check itself asks the app's code once 2FA is on.
import { useEffect, useState, type FormEvent } from "react";
import {
  EmailAuthProvider,
  linkWithCredential,
  multiFactor,
  reauthenticateWithCredential,
  sendEmailVerification,
  signInWithEmailAndPassword,
  TotpMultiFactorGenerator,
  updatePassword,
  type MultiFactorResolver,
  type TotpSecret,
  type User,
} from "firebase/auth";
import QRCode from "qrcode";
import { Copy } from "lucide-react";
import { auth } from "../../firebase";
import { useToast } from "../Toast/ToastProvider";
import { ActionButton, Badge, SectionCard, TextInput, VerificationCodeInput, cardDividerCls, cn, groupDescriptionCls, groupTitleCls, hintCls, labelCls } from "../kit";
import { authErrorText, mfaResolver, resolveWithTotp } from "../../lib/mfa";
import { track } from "../../lib/analytics";

const RULES: { label: string; ok: (p: string) => boolean }[] = [
  { label: "At least 8 characters", ok: (p) => p.length >= 8 },
  { label: "An uppercase and a lowercase letter", ok: (p) => /[A-Z]/.test(p) && /[a-z]/.test(p) },
  { label: "A number", ok: (p) => /\d/.test(p) },
];
const strong = (p: string) => RULES.every((r) => r.ok(p));
const hasPassword = (u: User | null) => !!u?.providerData.some((p) => p.providerId === "password");

/**
 * Re-check the current password (Firebase asks for a recent sign-in before a password or 2FA change). With 2FA on,
 * the check needs the app's code: it returns the resolver, and the caller asks for the code.
 */
async function recheck(user: User, password: string): Promise<MultiFactorResolver | null> {
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email || "", password));
    return null;
  } catch (e) {
    const r = mfaResolver(auth, e);
    if (r) return r;
    throw e;
  }
}

/** The app-code step of a re-check, shown inline. */
function CodeStep({ busy, onSubmit, onCancel }: { busy: boolean; onSubmit: (code: string) => void; onCancel: () => void }) {
  const [code, setCode] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <div>
        <label htmlFor="recheck-code" className={labelCls}>Authenticator code</label>
        {/* The sixth digit sends it: no button press needed. */}
        <VerificationCodeInput id="recheck-code" value={code} onChange={(v) => { setCode(v); if (v.length === 6 && !busy) onSubmit(v); }} disabled={busy} autoFocus className="mt-2" />
        <p className={hintCls}>The 6-digit code from your authenticator app.</p>
      </div>
      <div className="flex gap-3">
        <ActionButton loading={busy} loadingLabel="Checking…" disabled={code.length !== 6} onClick={() => onSubmit(code)}>Continue</ActionButton>
        <ActionButton variant="ghost" disabled={busy} onClick={onCancel}>Cancel</ActionButton>
      </div>
    </div>
  );
}

export function PasswordCard() {
  const { showToast } = useToast();
  const user = auth.currentUser;
  const existing = hasPassword(user);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);

  const reset = () => { setCurrent(""); setNext(""); setAgain(""); setResolver(null); setErr(""); };
  const ready = (!existing || current.length > 0) && strong(next) && next === again;

  async function save(u: User) {
    if (existing) await updatePassword(u, next);
    else await linkWithCredential(u, EmailAuthProvider.credential(u.email || "", next));
    track("password_changed", { first: !existing });
    showToast(existing ? "Password updated." : "Password set. You can now sign in with your email.", "success");
    reset();
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!user || !ready) return;
    setErr(""); setBusy(true);
    try {
      if (existing && next === current) throw new Error("The new password is the same as the current one.");
      if (existing) { const r = await recheck(user, current); if (r) { setResolver(r); return; } }
      await save(user);
    } catch (e2) {
      setErr(authErrorText(e2, "The password could not be changed."));
    } finally {
      setBusy(false);
    }
  }

  async function onCode(code: string) {
    if (!resolver) return;
    setErr(""); setBusy(true);
    try {
      const cred = await resolveWithTotp(resolver, code);
      await save(cred.user);
    } catch (e2) {
      setErr(authErrorText(e2, "The password could not be changed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard
      title="Password"
      description={existing ? "Change the password you sign in with." : "Your account signs in by phone only. Set a password to sign in with your email too."}
      onSubmit={onSubmit}
      footer={!resolver && <ActionButton type="submit" loading={busy} loadingLabel="Saving…" disabled={!ready}>{existing ? "Update password" : "Set password"}</ActionButton>}
    >
      {/* The email, for password managers that save the new password against it. */}
      <input type="email" autoComplete="username" value={user?.email || ""} readOnly hidden />
      {resolver ? (
        <div className="max-w-sm"><CodeStep busy={busy} onSubmit={onCode} onCancel={reset} /></div>
      ) : (
        <div className="grid max-w-sm gap-6">
          {existing && (
            <div>
              <label htmlFor="pw-current" className={labelCls}>Current password</label>
              <TextInput id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className="mt-2" />
            </div>
          )}
          <div>
            <label htmlFor="pw-new" className={labelCls}>New password</label>
            <TextInput id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className="mt-2" />
            <ul className="mt-3 space-y-1">
              {RULES.map((r) => (
                <li key={r.label} className={cn("text-xs", next && r.ok(next) ? "text-gray-900" : "text-gray-400")}>
                  {next && r.ok(next) ? "✓" : "·"} {r.label}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <label htmlFor="pw-again" className={labelCls}>Confirm new password</label>
            <TextInput id="pw-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className="mt-2" />
            {again && again !== next && <p className="mt-2 text-xs text-red-600">The passwords do not match.</p>}
          </div>
        </div>
      )}
      {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
    </SectionCard>
  );
}

type Step = "idle" | "password" | "code" | "scan" | "off-password" | "off-code";

export function TwoFactorCard() {
  const { showToast } = useToast();
  const user = auth.currentUser;
  const [, refresh] = useState(0);
  const factor = user ? multiFactor(user).enrolledFactors.find((f) => f.factorId === TotpMultiFactorGenerator.FACTOR_ID) : undefined;
  const [step, setStep] = useState<Step>("idle");
  const [password, setPassword] = useState("");
  const [resolver, setResolver] = useState<MultiFactorResolver | null>(null);
  const [secret, setSecret] = useState<TotpSecret | null>(null);
  const [qrFor, setQrFor] = useState<{ secret: TotpSecret; url: string } | null>(null);
  const qr = qrFor && qrFor.secret === secret ? qrFor.url : "";
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!secret || !user?.email) return;
    let live = true;
    QRCode.toDataURL(secret.generateQrCodeUrl(user.email, "JobWatch"), { margin: 1, width: 192 }).then((url) => { if (live) setQrFor({ secret, url }); }).catch(() => {});
    return () => { live = false; };
  }, [secret, user?.email]);

  const cancel = () => { setStep("idle"); setPassword(""); setResolver(null); setSecret(null); setCode(""); setErr(""); };

  async function startScan(u: User) {
    const session = await multiFactor(u).getSession();
    setSecret(await TotpMultiFactorGenerator.generateSecret(session));
    setStep("scan");
  }
  async function turnOff(u: User) {
    if (!factor) return;
    await multiFactor(u).unenroll(factor);
    // Removing a second factor makes Firebase cancel every sign-in of the account, this tab's too: the page went to
    // the landing page minutes later (2026-12-09). Signed straight back in with the password just confirmed.
    if (u.email && password) await signInWithEmailAndPassword(auth, u.email, password).catch(() => {});
    track("two_factor_disabled");
    showToast("Two-factor authentication is off.", "success");
    cancel(); refresh((n) => n + 1);
  }

  async function run(fn: () => Promise<void>) {
    setErr(""); setBusy(true);
    try { await fn(); } catch (e) { setErr(authErrorText(e, "Something went wrong. Try again.")); } finally { setBusy(false); }
  }

  // The password re-check, for turning on or off; with 2FA on it asks the app's code next.
  const onPassword = (then: "on" | "off") => run(async () => {
    if (!user) return;
    const r = await recheck(user, password);
    if (r) { setResolver(r); setStep(then === "on" ? "code" : "off-code"); return; }
    if (then === "on") await startScan(user); else await turnOff(user);
  });
  const onRecheckCode = (c: string, then: "on" | "off") => run(async () => {
    if (!resolver) return;
    const cred = await resolveWithTotp(resolver, c);
    if (then === "on") await startScan(cred.user); else await turnOff(cred.user);
  });
  const onEnroll = (c = code) => run(async () => {
    if (!user || !secret) return;
    await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, c.trim()), "Authenticator app");
    track("two_factor_enabled");
    showToast("Two-factor authentication is on.", "success");
    cancel(); refresh((n) => n + 1);
  });
  const onVerifyEmail = () => run(async () => {
    if (!user) return;
    await sendEmailVerification(user);
    showToast(`Verification email sent to ${user.email}.`, "success");
  });

  const addedOn = factor?.enrollmentTime ? new Date(factor.enrollmentTime).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

  return (
    <SectionCard
      title="Two-factor authentication"
      description="After your password, sign-in asks for a 6-digit code from an authenticator app on your phone."
      action={factor ? <Badge tone="dark">On</Badge> : <Badge tone="neutral">Off</Badge>}
    >
      <div className="max-w-2xl">
        {!hasPassword(user) ? (
          <p className={groupDescriptionCls}>Set a password first (above): the second step follows a password sign-in.</p>
        ) : !user?.emailVerified && !factor ? (
          <div>
            <h3 className={groupTitleCls}>Verify your email first</h3>
            <p className={cn(groupDescriptionCls, "max-w-md")}>Two-factor authentication needs a verified email address. We will send a link to {user?.email}.</p>
            <div className="mt-4"><ActionButton variant="secondary" loading={busy} loadingLabel="Sending…" onClick={onVerifyEmail}>Send verification email</ActionButton></div>
            <p className={hintCls}>After you open the link, reload this page.</p>
          </div>
        ) : step === "idle" ? (
          factor ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className={groupTitleCls}>Authenticator app</h3>
                <p className={groupDescriptionCls}>{addedOn ? `Set up on ${addedOn}.` : "Set up."}</p>
              </div>
              <ActionButton variant="dangerOutline" onClick={() => setStep("off-password")}>Turn off</ActionButton>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className={groupTitleCls}>Authenticator app</h3>
                <p className={cn(groupDescriptionCls, "max-w-md")}>Google Authenticator, 1Password, Authy, Microsoft Authenticator or any app that shows 6-digit codes.</p>
              </div>
              <ActionButton onClick={() => setStep("password")}>Set up</ActionButton>
            </div>
          )
        ) : step === "password" || step === "off-password" ? (
          <form className="grid max-w-sm gap-4" onSubmit={(e) => { e.preventDefault(); onPassword(step === "password" ? "on" : "off"); }}>
            <div>
              <label htmlFor="mfa-password" className={labelCls}>Current password</label>
              <TextInput id="mfa-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className="mt-2" />
              <p className={hintCls}>{step === "password" ? "To set up two-factor authentication, confirm it is you." : "To turn off two-factor authentication, confirm it is you."}</p>
            </div>
            <div className="flex gap-3">
              <ActionButton type="submit" variant={step === "off-password" ? "danger" : "primary"} loading={busy} loadingLabel="Checking…" disabled={!password}>Continue</ActionButton>
              <ActionButton variant="ghost" disabled={busy} onClick={cancel}>Cancel</ActionButton>
            </div>
          </form>
        ) : step === "code" || step === "off-code" ? (
          <div className="max-w-sm"><CodeStep busy={busy} onSubmit={(c) => onRecheckCode(c, step === "code" ? "on" : "off")} onCancel={cancel} /></div>
        ) : (
          <div className={cn("grid gap-8 sm:grid-cols-[auto,1fr]")}>
            <div className="flex flex-col items-center gap-3">
              {qr ? <img src={qr} alt="QR code for your authenticator app" width={192} height={192} className="rounded-lg border border-gray-900/10" /> : <div className="h-48 w-48 animate-pulse rounded-lg bg-gray-100" />}
            </div>
            <div className="flex flex-col gap-5">
              <div>
                <h3 className={groupTitleCls}>1. Scan the QR code</h3>
                <p className={groupDescriptionCls}>Open your authenticator app and add an account. Can&apos;t scan? Enter this key:</p>
                <button
                  type="button"
                  onClick={() => { navigator.clipboard?.writeText(secret?.secretKey || ""); showToast("Key copied.", "success"); }}
                  data-icon-motion="copy"
                  className="mt-2 inline-flex items-center gap-2 rounded-md border border-gray-900/10 px-3 py-1.5 font-mono text-xs tracking-wider text-gray-900 hover:bg-gray-50"
                >
                  {(secret?.secretKey || "").replace(/(.{4})/g, "$1 ").trim()}
                  <Copy className="motion-icon h-3.5 w-3.5 text-gray-500" />
                </button>
              </div>
              <div className={cn("border-t pt-5", cardDividerCls)}>
                <h3 className={groupTitleCls}>2. Enter the 6-digit code</h3>
                <VerificationCodeInput id="mfa-enroll-code" value={code} onChange={(v) => { setCode(v); if (v.length === 6 && !busy) onEnroll(v); }} disabled={busy} autoFocus className="mt-3" />
              </div>
              <div className="flex gap-3">
                <ActionButton loading={busy} loadingLabel="Turning on…" disabled={code.length !== 6} onClick={() => onEnroll()}>Verify and turn on</ActionButton>
                <ActionButton variant="ghost" disabled={busy} onClick={cancel}>Cancel</ActionButton>
              </div>
            </div>
          </div>
        )}
        {err && <p className="mt-4 text-sm text-red-600">{err}</p>}
      </div>
    </SectionCard>
  );
}
