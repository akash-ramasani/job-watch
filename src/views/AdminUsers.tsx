"use client";

import { UsersSkeleton } from "../components/skeletons/PageSkeletons";
import { useState, useEffect, useCallback, type FormEvent } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { CheckIcon, ClipboardDocumentIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { collection, getDocs, doc, onSnapshot, setDoc, updateDoc, deleteDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";
import { db } from "../firestore";
import { useToast } from "../components/Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import UserAvatar from "../components/UserAvatar";
import Presence from "../components/Presence";
import { ActionButton, Badge, RadioCardGroup, SectionCard, Switch, TextInput, cardDividerCls, cn, hintCls, labelCls } from "../components/kit";
import { Clock, CreditCard } from "lucide-react";
import type { AuthUser } from "../types";
import {
  errorMessage,
  hasToDate,
  timestampMillis,
  type AdminUserDoc,
  type AdminUserListRow,
  type AdminUsersListResponse,
  type Invite,
  type InviteAccountType,
  type UserPresence,
} from "../types/admin";

/** Who is around, from a user document: the latest of the page's heartbeat and the sign-ins, whether a sign-in is
 *  still open, and where the last one was from. */
function presenceOf(x: AdminUserDoc): UserPresence {
  const ms = timestampMillis;
  const sessions = [x.activeSession, ...Object.values(x.activeSessions || {})].filter((s): s is NonNullable<typeof s> => !!s?.token);
  const newest = [...sessions].sort((a, b) => (ms(b.registeredAt) || 0) - (ms(a.registeredAt) || 0))[0];
  const seen = Math.max(ms(x.lastSeenAt) || 0, ms(x.lastLogin?.at) || 0, ...sessions.map((s) => ms(s.registeredAt) || 0));
  return { lastSeenAt: seen || null, hasLiveSession: sessions.length > 0, location: x.lastLogin?.location || newest?.location || null };
}

function inviteSignupLink(code: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "https://jobwatch.akashramasani.com";
  return `${origin}/signup?invite=${encodeURIComponent(code)}`;
}

// Crockford-style base32 alphabet (no I, L, O, U, 0, 1 — unambiguous when
// read aloud or transcribed). 12 chars × 5 bits = 60 bits of entropy, sourced
// from crypto.getRandomValues so the codes are unpredictable across sessions.
const INVITE_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789"; // 30 chars
function generateInviteCode(length = 12): string {
  const cryptoObj = (typeof globalThis !== "undefined" && globalThis.crypto) || null;
  if (!cryptoObj?.getRandomValues) {
    throw new Error("Secure random generator unavailable; refusing to create weak invite code.");
  }
  const buf = new Uint32Array(length);
  cryptoObj.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += INVITE_CODE_ALPHABET[buf[i] % INVITE_CODE_ALPHABET.length];
  }
  return out;
}

// Returns a short human phrase describing how long until `target`, e.g.
// "23 hours", "45 minutes", or "expired". Never uses em-dashes.
function timeUntil(target: Date | null): string {
  if (!target) return "soon";
  const ms = target.getTime() - Date.now();
  if (ms <= 0) return "expired";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"}`;
}

// ── Build invite message ───────────────────────────────────────────────────────
function buildInviteMessage(invite: Invite): string {
  const isPaid = invite.accountType === "paid";
  const expiresAt = hasToDate(invite.expiresAt) ? invite.expiresAt.toDate() : null;
  const remaining = timeUntil(expiresAt);
  const accountLine = isPaid
    ? "Account: Paid. Full access unlocked the moment you sign up."
    : `Account: ${invite.trialDays}-day trial. Full access unlocked the moment you sign up; AI features stay off during the trial.`;

  return `Hi,

You're invited to JobWatch.

Sign up: ${inviteSignupLink(invite.id)}

This link is single use and you have ${remaining} to use it.
${accountLine}

Welcome aboard,
The JobWatch Team`.trim();
}

// ── Account status badge helper ────────────────────────────────────────────────
function AccountStatusBadge({ status }: { status: string }) {
  const tone = ({ active: "positive", trial: "neutral", pending: "neutral", deactivated: "negative" } as const)[status as "active"] || "positive";
  const label = ({ active: "Active", trial: "Trial", pending: "Pending", deactivated: "Deactivated" } as Record<string, string>)[status] || "Active";
  return <Badge tone={tone}>{label}</Badge>;
}

// ── Create Invite Modal ────────────────────────────────────────────────────────
// ── Delete invite confirmation modal ──────────────────────────────────────────
interface DeleteInviteModalProps {
  invite: Invite | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

function DeleteInviteModal({ invite, busy, onCancel, onConfirm }: DeleteInviteModalProps) {
  const used = invite?.used;
  return (
    <Dialog open={true} onClose={onCancel} className="relative z-50">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm transition-opacity data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
      />
      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
          <DialogPanel
            transition
            className="relative transform overflow-hidden rounded-2xl bg-white text-left shadow-2xl shadow-red-500/10 ring-1 ring-gray-200 transition-all data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in sm:my-8 sm:w-full sm:max-w-md data-closed:sm:translate-y-0 data-closed:sm:scale-95"
          >
            <div className="px-6 py-5 sm:px-8">
              <div className="flex items-start gap-4">
                <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600 ring-1 ring-red-100">
                  <TrashIcon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <DialogTitle as="h2" className="text-base font-semibold text-gray-900">
                    Delete invite code?
                  </DialogTitle>
                  <p className="text-sm text-gray-600 mt-1">
                    <span className="font-mono font-bold tracking-wider text-gray-900">{invite?.id}</span>
                  </p>
                  <p className="text-sm text-gray-500 mt-3">
                    {used
                      ? "This invite was already used, so deleting it is just record cleanup. The user account stays active."
                      : "Anyone holding this code will no longer be able to sign up. This cannot be undone."}
                  </p>
                </div>
              </div>
            </div>
            <div className="px-6 py-4 sm:px-8 border-t border-gray-100 bg-gray-50/50 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-gray-700 bg-white border border-gray-200 hover:bg-gray-50 disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onConfirm}
                disabled={busy}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {busy ? "Deleting…" : "Delete invite"}
              </button>
            </div>
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}

interface CreateInviteModalProps {
  onClose: () => void;
  onCreated?: (code: string) => void;
  adminUid: string;
}

function CreateInviteModal({ onClose, onCreated, adminUid }: CreateInviteModalProps) {
  const [accountType, setAccountType] = useState<InviteAccountType>("trial");
  // A number until the field is typed in, then the field's text.
  const [trialDays, setTrialDays] = useState<number | string>(7);
  const [busy, setBusy] = useState(false);
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const { showToast } = useToast();

  // Switching the account type resets the duration to that type's default.
  function chooseAccountType(next: InviteAccountType) {
    if (next === accountType) return;
    setAccountType(next);
    setTrialDays(next === "trial" ? 7 : 30);
  }

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const code = generateInviteCode();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await setDoc(doc(db, "invites", code), {
        used: false,
        accountType,
        trialDays: Number(trialDays),
        expiresAt,
        createdAt: new Date(),
        createdBy: adminUid,
      });

      setCreatedCode(code);
      showToast("Invite link created!", "success");
      onCreated?.(code);
    } catch {
      showToast("Failed to generate invite", "error");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!createdCode) return;
    try {
      await navigator.clipboard.writeText(inviteSignupLink(createdCode));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast("Failed to copy", "error");
    }
  }

  const link = createdCode ? inviteSignupLink(createdCode) : "";

  return (
    <Dialog open={true} onClose={onClose} className="relative z-50">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm transition-opacity data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
      />

      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 text-center sm:items-center sm:p-0">
          <DialogPanel
            transition
            className="relative transform overflow-hidden rounded-2xl bg-white text-left shadow-2xl shadow-neutral-900/10 ring-1 ring-gray-200 transition-all data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in sm:my-8 sm:w-full sm:max-w-lg data-closed:sm:translate-y-0 data-closed:sm:scale-95"
          >
            {!createdCode ? (
              <form onSubmit={handleCreate}>
                {/* Header strip — matches AdminUsers section cards */}
                <div className="px-6 py-5 sm:px-8 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <DialogTitle as="h2" className="text-base font-semibold text-gray-900">
                      Create Invite Link
                    </DialogTitle>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Single-use signup link, expires in 24 hours.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-shrink-0 text-gray-400 hover:text-gray-600 transition-colors"
                    aria-label="Close"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>

                {/* Body */}
                <div className="px-6 py-6 sm:px-8 sm:py-8 space-y-6">
                  {/* Account Type */}
                  <RadioCardGroup<InviteAccountType>
                    legend="Account type"
                    legendVisible
                    name="invite-account-type"
                    value={accountType}
                    onChange={chooseAccountType}
                    columns="grid-cols-2"
                    options={[
                      { id: "trial", title: "Trial", description: "Auto-expires after X days", icon: Clock },
                      { id: "paid", title: "Paid", description: "Locked until you activate", icon: CreditCard },
                    ]}
                  />

                  {/* Duration */}
                  <div>
                    <label htmlFor="invite-days" className={labelCls}>
                      {accountType === "trial" ? "Trial duration" : "Access duration"} (days)
                    </label>
                    <TextInput
                      id="invite-days"
                      type="number" min={1} max={365} required
                      value={trialDays}
                      onChange={e => setTrialDays(e.target.value)}
                      className="mt-2 tabular-nums"
                    />
                    <p className={hintCls}>
                      Account starts its timer on sign-up and auto-deactivates after these days.
                      {accountType === "trial" && " AI features are disabled during trial."}
                    </p>
                  </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-x-3 border-t border-gray-900/10 bg-gray-50 px-6 py-4 sm:px-8 sm:rounded-b-2xl">
                  <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
                  <button type="submit" disabled={busy} className="btn-primary">
                    {busy ? "Creating…" : "Generate Link"}
                  </button>
                </div>
              </form>
            ) : (
              <div>
                {/* Header strip */}
                <div className="px-6 py-5 sm:px-8 border-b border-gray-100 bg-gray-50/50 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-emerald-100 ring-1 ring-emerald-200">
                      <CheckIcon aria-hidden="true" className="h-5 w-5 text-emerald-600" />
                    </div>
                    <div className="min-w-0">
                      <DialogTitle as="h2" className="text-base font-semibold text-gray-900">
                        Invite Link Ready
                      </DialogTitle>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Single-use · expires in 24 hours
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-shrink-0 text-gray-400 hover:text-gray-600 transition-colors"
                    aria-label="Close"
                  >
                    <XMarkIcon className="h-5 w-5" />
                  </button>
                </div>

                {/* Body */}
                <div className="px-6 py-6 sm:px-8 sm:py-8 space-y-4">
                  <div>
                    <label className="caps-label block mb-2">Signup Link</label>
                    <div className="flex items-stretch gap-2">
                      <div className="flex-1 rounded-sm bg-gray-50 ring-1 ring-gray-200 px-3 py-2 text-xs font-mono text-gray-700 truncate flex items-center">
                        {link}
                      </div>
                      <button
                        type="button"
                        onClick={copyLink}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                          copied
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                            : "bg-neutral-900 text-white hover:bg-neutral-700"
                        }`}
                      >
                        {copied ? (
                          <>
                            <CheckIcon className="h-4 w-4" />
                            Copied
                          </>
                        ) : (
                          <>
                            <ClipboardDocumentIcon className="h-4 w-4" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2 ring-1 ring-gray-100">
                    <span className="caps-label">Invite Code</span>
                    <span className="text-xs font-mono font-bold tracking-wider text-gray-900">{createdCode}</span>
                  </div>
                </div>

                {/* Footer */}
                <div className="flex items-center justify-end gap-x-3 border-t border-gray-900/10 bg-gray-50 px-6 py-4 sm:px-8 sm:rounded-b-2xl">
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-primary"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function AdminUsers({ user }: { user: AuthUser }) {
  const [usersList, setUsersList] = useState<AdminUserListRow[]>([]);
  // Who is online, live: the user documents carry each person's heartbeat and sign-ins. The clock moves every half
  // minute so "Active 3m ago" and the end of the online window show without a change in the data.
  const [presence, setPresence] = useState<Record<string, UserPresence>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNowMs(Date.now()), 30_000);
    const stop = onSnapshot(collection(db, "users"), (snap) => {
      const next: Record<string, UserPresence> = {};
      snap.forEach((d) => { next[d.id] = presenceOf(d.data() as AdminUserDoc); });
      setPresence(next);
      setNowMs(Date.now());
    }, (err) => console.warn("AdminUsers: presence subscription failed", err));
    return () => { clearInterval(tick); stop(); };
  }, []);
  const [invitesList, setInvitesList] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inviteToDelete, setInviteToDelete] = useState<Invite | null>(null);
  const [deletingInvite, setDeletingInvite] = useState(false);
  const { showToast } = useToast();

  // Render from Firestore right away (users + invites in parallel, ~100 ms),
  // then fill in sign-in details from Firebase Auth. That comes from a Cloud
  // Function that is usually cold when this page opens (~5 s to start), so it
  // no longer blocks the page.
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [usersSnap, invitesSnap] = await Promise.all([
        getDocs(collection(db, "users")),
        getDocs(collection(db, "invites")),
      ]);
      const ms = timestampMillis;
      setUsersList(
        usersSnap.docs
          // A phone-only sign-in that was rejected leaves a session-only doc behind: no email, no name.
          .filter((d) => { const x: AdminUserDoc = d.data(); return x.email || x.fullName || x.firstName || x.accountStatus; })
          .map((d): AdminUserListRow => {
            const x: AdminUserDoc = d.data();
            return {
              id: d.id,
              email: x.email || null,
              fullName: x.fullName || [x.firstName, x.lastName].filter(Boolean).join(" ") || null,
              aiAccess: d.id === ADMIN_UID || x.aiAccess === true, // the server requires === true
              accountStatus: x.accountStatus,
              lastFetchAt: ms(x.lastFetchAt),
              createdAt: ms(x.createdAt),
              lastSignInTime: ms(x.activeSession?.registeredAt), // until Auth's value arrives
            };
          })
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      );
      const invitesData: Invite[] = [];
      invitesSnap.forEach(d => invitesData.push({ id: d.id, ...d.data() }));
      setInvitesList(invitesData.sort((a, b) => (ms(b.createdAt) || 0) - (ms(a.createdAt) || 0)));
    } catch (err) {
      console.error(err);
      showToast("Failed to load admin data", "error");
    } finally {
      setLoading(false);
    }

    // Sign-in email and last sign-in time from Firebase Auth, merged in when ready.
    httpsCallable<unknown, AdminUsersListResponse>(functions, "getAdminUsersList")()
      .then(({ data }) => {
        const byId = new Map((data?.users || []).map((u) => [u.id, u]));
        // Only accounts that exist in Firebase Auth are real users.
        setUsersList((prev) => prev.filter((u) => byId.has(u.id)).map((u) => {
          const a = byId.get(u.id);
          return a ? { ...u, email: a.email || u.email, fullName: u.fullName || a.fullName, lastSignInTime: a.lastSignInTime || u.lastSignInTime } : u;
        }));
      })
      .catch((err: unknown) => console.warn("Auth details unavailable:", errorMessage(err)));
  }, [showToast]);

  useEffect(() => {
    if (user.uid !== ADMIN_UID) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the lists on mount; fetchData sets its loading flag first
    fetchData();
  }, [user.uid, fetchData]);

  async function copyInvite(invite: Invite) {
    const message = buildInviteMessage(invite);
    try {
      await navigator.clipboard.writeText(message);
      setCopiedId(invite.id);
      showToast("Invite message copied!", "success");
      setTimeout(() => setCopiedId(null), 2500);
    } catch {
      showToast("Copy failed", "error");
    }
  }

  async function deleteInvite(invite: Invite | null) {
    if (!invite) return;
    setDeletingInvite(true);
    try {
      await deleteDoc(doc(db, "invites", invite.id));
      setInvitesList(prev => prev.filter(i => i.id !== invite.id));
      showToast("Invite deleted", "success");
      setInviteToDelete(null);
    } catch {
      showToast("Failed to delete invite", "error");
    } finally {
      setDeletingInvite(false);
    }
  }

  async function toggleAiAccess(targetUserId: string, currentAccess: boolean) {
    if (targetUserId === ADMIN_UID) return;
    try {
      const newStatus = !currentAccess;
      await updateDoc(doc(db, "users", targetUserId), { aiAccess: newStatus });
      showToast(`AI access ${newStatus ? "enabled" : "disabled"}`, "success");
      setUsersList(prev => prev.map(u => u.id === targetUserId ? { ...u, aiAccess: newStatus } : u));
    } catch {
      showToast("Failed to update user", "error");
    }
  }

  async function activateUser(targetUserId: string) {
    try {
      await updateDoc(doc(db, "users", targetUserId), {
        accountStatus: "active",
        activatedAt: new Date(),
      });
      showToast("Account activated!", "success");
      setUsersList(prev => prev.map(u => u.id === targetUserId ? { ...u, accountStatus: "active" } : u));
    } catch {
      showToast("Failed to activate account", "error");
    }
  }

  async function deactivateUser(targetUserId: string) {
    try {
      await updateDoc(doc(db, "users", targetUserId), {
        accountStatus: "deactivated",
        aiAccess: false,
      });
      showToast("Account deactivated", "success");
      setUsersList(prev => prev.map(u => u.id === targetUserId ? { ...u, accountStatus: "deactivated", aiAccess: false } : u));
    } catch {
      showToast("Failed to deactivate account", "error");
    }
  }

  if (user.uid !== ADMIN_UID) {
    return <div className="p-10 text-center text-red-500 font-bold">Unauthorized</div>;
  }

  return (
    <div className="page-wrapper">

      {showCreateModal && (
        <CreateInviteModal
          onClose={() => setShowCreateModal(false)}
          onCreated={() => fetchData()}
          adminUid={user.uid}
        />
      )}

      {inviteToDelete && (
        <DeleteInviteModal
          invite={inviteToDelete}
          busy={deletingInvite}
          onCancel={() => !deletingInvite && setInviteToDelete(null)}
          onConfirm={() => deleteInvite(inviteToDelete)}
        />
      )}

      {/* Header */}
      <div className="page-header flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1>User Management</h1>
          <p>Manage users, invite codes, and account access.</p>
        </div>
        <div>
          <button type="button" onClick={() => setShowCreateModal(true)} className="btn-primary">
            <svg className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            New Invite
          </button>
        </div>
      </div>

      {loading ? (
        <UsersSkeleton />
      ) : (
        <div className="space-y-8">

          {/* ── Invite Codes ── */}
          <SectionCard
            title="Invite codes"
            description="Codes for new people to sign up with."
            action={<Badge>{invitesList.length} total</Badge>}
            bodyClassName="mt-6"
          >
            <ul className={cn("-mb-4 divide-y border-t", cardDividerCls)}>
              {invitesList.length === 0 ? (
                <li className="py-10 text-center text-sm text-gray-500">No invites yet.</li>
              ) : invitesList.map((invite) => {
                const expiresAt = hasToDate(invite.expiresAt) ? invite.expiresAt.toDate() : null;
                const isExpired = expiresAt && new Date() > expiresAt && !invite.used;
                const invStatus = invite.used ? "used" : isExpired ? "expired" : "active";
                const isPaid = invite.accountType === "paid";

                return (
                  <li key={invite.id} className="flex items-center justify-between gap-4 py-5">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl ring-1 ring-gray-900/10 ${invStatus === "active" ? "text-gray-900" : "text-gray-400"}`}>
                        {isPaid ? (
                          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
                          </svg>
                        ) : (
                          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                          </svg>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold font-mono tracking-wider text-gray-900">{invite.id}</p>
                          <Badge tone={isPaid ? "dark" : "neutral"}>{isPaid ? "Paid" : `Trial · ${invite.trialDays}d`}</Badge>
                        </div>
                        <p className="mt-0.5 truncate text-sm/6 text-gray-500">
                          {expiresAt ? `Expires ${expiresAt.toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : "N/A"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <Badge tone={invStatus === "active" ? "positive" : "neutral"}>{invStatus === "active" ? "Active" : invStatus === "used" ? "Used" : "Expired"}</Badge>
                      {invStatus === "active" && (
                        <ActionButton size="sm" variant="secondary" onClick={() => copyInvite(invite)}>
                          {copiedId === invite.id ? "Copied" : "Copy invite"}
                        </ActionButton>
                      )}
                      <button
                        onClick={() => setInviteToDelete(invite)}
                        title="Delete invite"
                        aria-label={`Delete invite ${invite.id}`}
                        className="flex size-8 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-red-600/5 hover:text-red-700"
                      >
                        <TrashIcon className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </SectionCard>

          {/* ── Registered Users ── */}
          {/* In the site's card (the owner, 2026-12-11: Last active and Deactivate moved from row to row). Every row has
              the same four columns: the person, who is around (Online with its green dot, or "Active 3h ago", and
              where they last signed in: the owner, 2026-12-12), the account action, AI access. A row with no action
              keeps its column empty, so nothing shifts. */}
          <SectionCard
            title="Registered users"
            description="Every account with access to JobWatch."
            action={<Badge>{usersList.length} {usersList.length === 1 ? "user" : "users"}</Badge>}
            bodyClassName="mt-6"
          >
            {usersList.length === 0 ? (
              <p className="py-10 text-center text-sm text-gray-500">No users yet.</p>
            ) : (
              <ul className={cn("-mb-4 divide-y border-t", cardDividerCls)}>
                {usersList.map((u) => {
                  const isOwner = u.id === ADMIN_UID;
                  const hasAccess = isOwner || u.aiAccess === true;
                  const status = u.accountStatus || "active";
                  // Until the live documents arrive (or for an account with no record of its own): Auth's last sign-in.
                  const live = presence[u.id];
                  const seen: UserPresence = { lastSeenAt: live?.lastSeenAt ?? u.lastSignInTime ?? null, hasLiveSession: live?.hasLiveSession ?? false, location: live?.location ?? null };
                  return (
                    <li key={u.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 py-5 sm:grid-cols-[minmax(0,1fr)_12rem_8rem_5.5rem]">
                      <div className="flex min-w-0 items-center gap-4">
                        <UserAvatar uid={u.id} avatarUrl={u.avatarUrl} name={u.fullName} email={u.email} size="md" className="rounded-xl ring-1 ring-gray-900/10" />
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-2">
                            <p className="truncate text-sm/6 font-medium text-gray-900">{u.fullName || "Unnamed user"}</p>
                            <AccountStatusBadge status={status} />
                            {isOwner && <Badge>Owner</Badge>}
                          </div>
                          <p className="truncate text-sm/6 text-gray-500">{u.email || "No email"}</p>
                          <Presence presence={seen} nowMs={nowMs} className="mt-1 sm:hidden" />
                        </div>
                      </div>

                      <Presence presence={seen} nowMs={nowMs} className="hidden sm:block" />

                      <div className="col-start-2 row-start-1 flex justify-end sm:col-start-auto sm:row-start-auto">
                        {(status === "pending" || status === "deactivated") ? (
                          <ActionButton size="sm" variant="secondary" onClick={() => activateUser(u.id)}>Activate</ActionButton>
                        ) : status === "active" && !isOwner ? (
                          <ActionButton size="sm" variant="dangerOutline" onClick={() => deactivateUser(u.id)}>Deactivate</ActionButton>
                        ) : null}
                      </div>

                      <div className="col-span-2 flex items-center justify-between gap-3 sm:col-span-1 sm:flex-col sm:items-end sm:justify-center sm:gap-1.5">
                        <span className={cn("font-mono text-[11px] uppercase tracking-widest sm:order-2", hasAccess ? "text-gray-900" : "text-gray-400")}>
                          {isOwner ? "Always on" : hasAccess ? "AI on" : "AI off"}
                        </span>
                        <Switch
                          checked={hasAccess}
                          onChange={() => toggleAiAccess(u.id, u.aiAccess)}
                          disabled={isOwner}
                          label={`AI access for ${u.email || u.id}`}
                          title={isOwner ? "AI is always on for the owner's account" : undefined}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>

        </div>
      )}
    </div>
  );
}
