"use client";

// Settings — the account's own switches and its sign-in: notifications, AI features, the jobs to show and the
// companies to skip, the user ID, sign-in methods, password, two-factor, login history, and deleting the account.
// These cards were the lower half of the Profile page until 2026-12-12 (the owner: the header's account menu now
// has Profile, Settings and Log out). The Profile page keeps what application forms are filled with.
import { SettingsSkeleton } from "../components/skeletons/PageSkeletons";
import { useEffect, useState } from "react";
import { doc, getDoc, getDocs, setDoc, collection, query, orderBy, limit, onSnapshot, where } from "firebase/firestore";
import { linkWithPhoneNumber, RecaptchaVerifier, type ConfirmationResult } from "firebase/auth";
import { auth } from "../firebase";
import { PHONE_SIGN_IN } from "../lib/backend";
import { db } from "../firestore";
import { useToast } from "../components/Toast/ToastProvider";
import { Copy, Monitor, Puzzle, Smartphone, Tablet } from "lucide-react";
import {
  ActionButton,
  EmptyState,
  Page,
  PhoneInput,
  SectionCard,
  TextInput,
  VerificationCodeInput,
  cardDivideCls,
  cardDividerCls,
  cn,
  groupDescriptionCls,
  groupTitleCls,
  hintCls,
  labelCls,
  Badge,
  RowSkeleton,
} from "../components/kit";
// (Not part of "../components/kit": see the note at the top of its index.ts.)
import { Reveal } from "../components/kit/Reveal";
import { ADMIN_UID } from "../lib/constants";
import { track } from "../lib/analytics";
import { formatPhone } from "../lib/phone";
import JobTypesCard from "../components/JobTypesCard";
import { PasswordCard, TwoFactorCard } from "../components/Security/SecurityCards";
import DeleteAccountCard from "../components/Security/DeleteAccountCard";
import SkipCompaniesCard from "../components/SkipCompaniesCard";
import type { AuthUser, UserMeta } from "../types";
import { hasToDate, type SessionRecord } from "../types/profile";

interface SettingsProps {
  user: AuthUser;
  /** Live `users/{uid}` document; null until loaded or when missing. */
  userMeta: UserMeta | null;
}

// The invisible reCAPTCHA for phone linking is kept on window (as on the Login page).
type RecaptchaWindow = Window & { recaptchaVerifier?: RecaptchaVerifier | null };
const recaptchaWindow = (): RecaptchaWindow => window;

export default function Settings({ user, userMeta }: SettingsProps) {
  const { showToast } = useToast();

  const [pushStatus, setPushStatus] = useState<NotificationPermission | "unsupported">(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
  const [aiScoringEnabled, setAiScoringEnabled] = useState(true);
  const [togglingAi, setTogglingAi] = useState(false);
  const isAdmin = user?.uid === ADMIN_UID;
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  // This browser's session token (set by useSessionGuard at sign-in), to mark its row "This device".
  const [localSessionToken] = useState(() => (typeof window === "undefined" ? "" : localStorage.getItem("jw_session_token") || ""));
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [liveSessions, setLiveSessions] = useState<SessionRecord[]>([]);
  
  // Phone Auth Linking
  const [linkPhoneTo, setLinkPhoneTo] = useState("");
  const [linkOtp, setLinkOtp] = useState("");
  const [linkConfirmation, setLinkConfirmation] = useState<ConfirmationResult | null>(null);
  const [linkingBusy, setLinkingBusy] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    getDoc(doc(db, "users", user.uid, "settings", "preferences")).then((snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (typeof data.aiScoringEnabled === "boolean") {
          setAiScoringEnabled(data.aiScoringEnabled);
        }
      }
    });

    // The newest sign-ins; the signed-in devices are read on their own below, however long ago they signed in
    // (the owner, 2026-12-11: a phone signed in on Dec 9 was the 11th newest row and never showed).
    const sessionsRef = collection(db, "users", user.uid, "sessionHistory");
    const qSessions = query(sessionsRef, orderBy("loginAt", "desc"), limit(LOGIN_ROWS));
    const unsubSessions = onSnapshot(qSessions, (snap) => {
      setSessions(snap.docs.map((d): SessionRecord => ({ id: d.id, ...d.data() })));
      setSessionsLoaded(true);
    });

    return () => {
      unsubSessions();
    };
  }, [user?.uid]);

  // The rows of the devices signed in now: by their history id, else by the start of their token (older sign-ins).
  const liveKey = [userMeta?.activeSession, ...Object.values(userMeta?.activeSessions || {})]
    .filter((x) => x?.token).map((x) => `${x!.historyId || ""}:${x!.token!.slice(0, 8)}`).sort().join(",");
  useEffect(() => {
    if (!user?.uid) return;
    let gone = false;
    const live = [userMeta?.activeSession, ...Object.values(userMeta?.activeSessions || {})].filter((x) => x?.token);
    const ref = collection(db, "users", user.uid, "sessionHistory");
    Promise.all(live.map(async (x): Promise<SessionRecord | null> => {
      if (x!.historyId) {
        const d = await getDoc(doc(ref, x!.historyId)).catch(() => null);
        return d?.exists() ? { id: d.id, ...d.data() } : null;
      }
      const s = await getDocs(query(ref, where("sessionToken", "==", `${x!.token!.slice(0, 8)}…`), limit(1))).catch(() => null);
      const d = s?.docs[0];
      return d ? { id: d.id, ...d.data() } : null;
    })).then((rows) => { if (!gone) setLiveSessions(rows.filter((r): r is SessionRecord => !!r)); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, liveKey]);

  async function handleToggleAiScoring() {
    if (isAdmin) return;
    setTogglingAi(true);
    const next = !aiScoringEnabled;
    try {
      await setDoc(doc(db, "users", user.uid, "settings", "preferences"), { aiScoringEnabled: next }, { merge: true });
      setAiScoringEnabled(next);
      track("ai_scoring_toggled", { enabled: next });
      showToast(next ? "AI features enabled" : "AI features disabled", "success");
    } catch {
      showToast("Failed to update setting", "error");
    } finally {
      setTogglingAi(false);
    }
  }

  async function handleEnablePush() {
    if (typeof Notification === "undefined") { showToast("Not supported.", "error"); return; }
    try {
      const permission = await Notification.requestPermission();
      setPushStatus(permission);
      if (permission === "granted") {
        // Firebase Messaging is downloaded here, when the switch is used (null where the browser has no push).
        const { getPushToken } = await import("../firebaseMessaging");
        const token = await getPushToken(process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY);
        if (token) {
          await setDoc(doc(db, "users", user.uid), { fcmTokens: [token] }, { merge: true });
          showToast("Notifications enabled!", "success");
        }
      }
    } catch { showToast("Failed to enable notifications", "error"); }
  }

  useEffect(() => {
    const w = recaptchaWindow();
    if (!w.recaptchaVerifier && document.getElementById('link-recaptcha-container')) {
      w.recaptchaVerifier = new RecaptchaVerifier(auth, 'link-recaptcha-container', {
        size: 'invisible'
      });
    }

    return () => {
      if (w.recaptchaVerifier) {
        w.recaptchaVerifier.clear();
        w.recaptchaVerifier = null;
      }
    };
  }, []);

  async function handleSendLinkOTP() {
    if (!linkPhoneTo) { showToast("Enter a phone number (e.g. +15555555555)", "error"); return; }
    setLinkingBusy(true);
    try {
      // Missing verifier (cleared after a failed send): Firebase rejects and the catch below reports it.
      const confirmation = await linkWithPhoneNumber(user, linkPhoneTo, recaptchaWindow().recaptchaVerifier as RecaptchaVerifier);
      setLinkConfirmation(confirmation);
      showToast("OTP sent via SMS!", "success");
    } catch (e) {
      console.error(e);
      showToast((e as Error).message || "Failed to send OTP", "error");
      const w = recaptchaWindow();
      if (w.recaptchaVerifier) { w.recaptchaVerifier.clear(); w.recaptchaVerifier = null; }
    } finally {
      setLinkingBusy(false);
    }
  }

  async function handleVerifyLinkOTP() {
    if (!linkOtp || !linkConfirmation) return;
    setLinkingBusy(true);
    try {
      await linkConfirmation.confirm(linkOtp);
      showToast("Phone number successfully linked!", "success");
      setLinkConfirmation(null);
      setLinkPhoneTo("");
      setLinkOtp("");
      
      // Auto-save the linked phone to Firestore userMeta
      if (user?.uid) {
        await setDoc(doc(db, "users", user.uid), { phone: linkPhoneTo }, { merge: true });
      }
    } catch (e) {
      console.error(e);
      showToast("Invalid or expired OTP", "error");
    } finally {
      setLinkingBusy(false);
    }
  }

  const aiOn = isAdmin || aiScoringEnabled;
  let card = 0;

  // Until the account's record arrives: the page's shape.
  if (!userMeta) return <SettingsSkeleton />;

  return (
    <Page
      heading="Settings"
      subheading="Notifications, AI features, the jobs you see, and how you sign in."
    >

      <div className="space-y-6">
        {/* ═══ NOTIFICATIONS ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="Notifications"
            description={
              pushStatus === "granted" ? "You'll be alerted when new jobs are posted."
                : pushStatus === "denied" ? "Notifications are blocked in your browser settings."
                : "Get instant alerts for new openings."
            }
            action={
              <ActionButton variant={pushStatus === "granted" ? "secondary" : "primary"} onClick={handleEnablePush}>
                {pushStatus === "granted" ? (
                  <><span className="size-2 rounded-full bg-emerald-400" aria-hidden />Enabled</>
                ) : "Enable alerts"}
              </ActionButton>
            }
          />
        </Reveal>

        {/* ═══ AI FEATURES ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="AI features"
            description={
              isAdmin
                ? "Admin account. AI is always enabled."
                : aiScoringEnabled
                ? "AI is enabled for job scoring, cover letter generation, and the assistant."
                : "AI features are off. Jobs will be synced but not evaluated or analyzed."
            }
            action={
              <ActionButton
                id="ai-scoring-toggle"
                variant={aiOn ? "primary" : "secondary"}
                onClick={handleToggleAiScoring}
                disabled={isAdmin}
                loading={togglingAi}
                loadingLabel="Saving…"
                title={isAdmin ? "AI is always enabled for the admin account" : undefined}
              >
                {aiOn ? (
                  <><span className="size-2 rounded-full bg-emerald-400" aria-hidden />{isAdmin ? "Always on" : "Enabled"}</>
                ) : "Enable scoring"}
              </ActionButton>
            }
          />
        </Reveal>

        {/* ═══ JOB TYPES ═══ (renders nothing until loaded; empty:hidden keeps the gap even) */}
        {aiOn && (
          <Reveal index={card++} className="empty:hidden">
            <JobTypesCard user={user} />
          </Reveal>
        )}

        {/* ═══ COMPANIES TO SKIP ═══ */}
        <Reveal index={card++}>
          <SkipCompaniesCard user={user} />
        </Reveal>

        {/* ═══ USER ID ═══ */}
        <Reveal index={card++}>
          <SectionCard title="User ID" description="For the JobWatch MCP server.">
            <div className="flex max-w-2xl items-center gap-2">
              <TextInput
                id="user-id"
                aria-label="User ID"
                value={user?.uid || ""}
                readOnly
                aria-readonly="true"
                readOnlyStyle
                className="min-w-0 flex-1 font-mono"
              />
              <ActionButton iconMotion="copy"
                variant="secondary"
                className="h-[38px] shrink-0"
                icon={<Copy className="size-4 shrink-0" aria-hidden />}
                onClick={() => { navigator.clipboard.writeText(user?.uid); showToast("Copied!", "success"); }}
              >
                Copy
              </ActionButton>
            </div>
          </SectionCard>
        </Reveal>

        {/* ═══ SIGN-IN METHODS ═══ */}
        <Reveal index={card++}>
          <SectionCard title="Sign-in methods" description="How you can sign in to JobWatch.">
            <div className="max-w-2xl">
              <h3 className={groupTitleCls}>Email address</h3>
              <p className={groupDescriptionCls}>{user?.email}</p>

              {PHONE_SIGN_IN && <div className={cn("mt-6 border-t pt-6", cardDividerCls)}>
                <h3 className={groupTitleCls}>Phone number</h3>
                {user?.phoneNumber ? (
                  <p className={cn(groupDescriptionCls, "flex items-center gap-3")}>
                    {formatPhone(user.phoneNumber)}
                    <Badge tone="positive">Linked</Badge>
                  </p>
                ) : (
                  <p className={cn(groupDescriptionCls, "max-w-sm")}>
                    Add a phone number to sign in seamlessly using SMS OTPs instead of a password.
                  </p>
                )}

                {!user?.phoneNumber && (
                  <div className="mt-4">
                    {!linkConfirmation ? (
                      <div className="flex gap-3">
                        <div className="w-full max-w-xs">
                          <PhoneInput id="link-phone" value={linkPhoneTo} onChange={setLinkPhoneTo} disabled={linkingBusy} />
                        </div>
                        <ActionButton variant="secondary" className="shrink-0 whitespace-nowrap" loading={linkingBusy} loadingLabel="Sending…" onClick={handleSendLinkOTP}>
                          Send code
                        </ActionButton>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-4">
                        <div>
                          <label htmlFor="link-otp" className={labelCls}>Verification code</label>
                          <VerificationCodeInput id="link-otp" value={linkOtp} onChange={setLinkOtp} disabled={linkingBusy} className="mt-2" />
                          <p className={hintCls}>Enter the code sent to {linkPhoneTo}.</p>
                        </div>
                        <div className="flex gap-3">
                          <ActionButton loading={linkingBusy} loadingLabel="Verifying…" onClick={handleVerifyLinkOTP}>
                            Verify and link
                          </ActionButton>
                          <ActionButton variant="ghost" disabled={linkingBusy} onClick={() => setLinkConfirmation(null)}>
                            Cancel
                          </ActionButton>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>}
            </div>
          </SectionCard>
        </Reveal>

        {/* ═══ PASSWORD AND TWO-FACTOR ═══ */}
        <Reveal index={card++}>
          <PasswordCard />
        </Reveal>
        <Reveal index={card++}>
          <TwoFactorCard />
        </Reveal>

        {/* ═══ LOGIN HISTORY ═══ */}
        <Reveal index={card++}>
          <SectionCard
            title="Login history"
            description="One computer and one phone or tablet can be signed in at the same time. Signing in on another computer replaces the previous computer; the same for phones and tablets. Signing out ends only that device."
            action={
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500">
                <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden />
                Active now
              </span>
            }
          >
            {!sessionsLoaded ? (
              <div className={cn("-my-4 divide-y", cardDivideCls)}>{[0, 1, 2].map((i) => <RowSkeleton key={i} tile="size-10" right={1} className="py-4" />)}</div>
            ) : sessions.length === 0 ? (
              <EmptyState compact className="-my-4" title="No sign-ins yet" description="Each device that signs in to your account will be listed here." />
            ) : (
              <ul className={cn("-my-4 divide-y", cardDivideCls)}>
                {/* Signed-in devices first (this one, then the other), then the rest newest first: five rows in all. */}
                {[...new Map([...liveSessions, ...sessions].map((r) => [r.id, r])).values()].sort((x, y) => {
                  const rank = (r: SessionRecord) => { const st = sessionState(r, userMeta, localSessionToken); return st === "this" ? 0 : st === "active" ? 1 : 2; };
                  const at = (r: SessionRecord) => (hasToDate(r.loginAt) ? r.loginAt.toDate().getTime() : 0);
                  return rank(x) - rank(y) || at(y) - at(x);
                }).slice(0, LOGIN_ROWS).map((session) => {
                  // Read from nested deviceInfo (new) with fallback to top-level (old records)
                  const browser    = session.deviceInfo?.browser    || session.browser    || "Unknown Browser";
                  const os         = session.deviceInfo?.os         || session.os         || "Unknown OS";
                  const deviceType = session.deviceInfo?.deviceType || session.deviceType || "Desktop";
                  const location   = session.deviceInfo?.location   || session.location   || null;
                  const state = sessionState(session, userMeta, localSessionToken);
                  // Older rows: an iPhone or iPad asking for desktop sites was recorded as macOS.
                  const shownOs = /macos/i.test(os) && deviceType === "Mobile" ? "iPhone" : /macos/i.test(os) && deviceType === "Tablet" ? "iPad" : os;
                  const live = state === "this" || state === "active";
                  const when = (v: unknown) => hasToDate(v) ? new Date(v.toDate()).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;

                  return (
                    <li key={session.id} className="flex items-start gap-3 py-4 sm:gap-4">
                      <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", live ? "bg-emerald-50 text-emerald-600" : "bg-gray-900/[0.03] text-gray-400")}>
                        {deviceIcon(deviceType, shownOs)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 text-sm/6 font-semibold text-gray-900">
                            {session.label || <>{browser} <span className="font-normal text-gray-500">on</span> {shownOs}</>}
                          </p>
                          {state === "this" ? (
                            <Badge tone="positive">This device</Badge>
                          ) : state === "active" ? (
                            <Badge tone="positive">Signed in</Badge>
                          ) : state === "replaced" ? (
                            <Badge tone="negative">Replaced</Badge>
                          ) : (
                            <Badge tone="neutral">Signed out</Badge>
                          )}
                        </div>
                        <div className="mt-1 space-y-0.5 text-xs/5 text-gray-500">
                          {location ? <p>{session.network ? "Near " : ""}{location}</p> : null}
                          <p className="break-all">
                            {session.ip}{session.network ? <span className="break-normal"> · {session.network}</span> : null}
                          </p>
                          <p>Signed in {when(session.loginAt) || "recently"}</p>
                          {!live && when(session.endedAt) ? (
                            <p>{session.endReason === "replaced" ? `Replaced${session.endedBy ? ` by ${session.endedBy}` : ""}` : "Signed out"} {when(session.endedAt)}</p>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>
        </Reveal>

        {/* ═══ DELETE ACCOUNT ═══ */}
        <Reveal index={card++}>
          <DeleteAccountCard />
        </Reveal>
      </div>

      <div id="link-recaptcha-container"></div>
    </Page>
  );
}

// ─── Small pieces ──────────────────────────────────────────────────────────────

/** Login history shows five rows: the devices signed in now, then the newest other sign-ins. */
const LOGIN_ROWS = 5;

/**
 * Where a Login history row stands: signed in on this browser, signed in on another device (its token is one of
 * users/{uid}.activeSessions), signed out there, or replaced by a newer sign-in of the same kind of device.
 */
function sessionState(session: SessionRecord, meta: UserMeta | null, localToken: string): "this" | "active" | "signed out" | "replaced" {
  const live = [meta?.activeSession, ...Object.values(meta?.activeSessions || {})].filter((x) => x?.token);
  const match = live.find((x) => x?.historyId === session.id || (!!session.sessionToken && `${x!.token!.slice(0, 8)}…` === session.sessionToken));
  if (match) return match.token === localToken ? "this" : "active";
  if (session.endReason === "signed out") return "signed out";
  return session.endReason === "replaced" || !session.endReason ? "replaced" : "signed out";
}

function deviceIcon(deviceType: string, os: string) {
  const cls = "size-5";
  if (deviceType === "Extension") return <Puzzle className={cls} aria-hidden />;
  if (deviceType === "Mobile" || /ios|android/i.test(os)) return <Smartphone className={cls} aria-hidden />;
  if (deviceType === "Tablet" || /ipadOS/i.test(os)) return <Tablet className={cls} aria-hidden />;
  return <Monitor className={cls} aria-hidden />;
}
