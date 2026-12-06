"use client";

import { useState, useEffect, useCallback } from "react";
import { Check, Clock, Copy, CreditCard, Plus, Trash2 } from "lucide-react";
import { collection, getDocs, doc, setDoc, updateDoc, deleteDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { Heading } from "@astryxdesign/core/Heading";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutFooter } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { RadioList, RadioListItem } from "@astryxdesign/core/RadioList";
import { Section } from "@astryxdesign/core/Section";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Stack";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { db, functions } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import UserAvatar from "../components/UserAvatar";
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
} from "../types/admin";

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

// ── Account status ─────────────────────────────────────────────────────────────
const ACCOUNT_STATUS: Record<string, { label: string; variant: "success" | "accent" | "warning" | "error" }> = {
  active: { label: "Active", variant: "success" },
  trial: { label: "Trial", variant: "accent" },
  pending: { label: "Pending", variant: "warning" },
  deactivated: { label: "Deactivated", variant: "error" },
};

function AccountStatus({ status }: { status: string }) {
  const s = ACCOUNT_STATUS[status] || ACCOUNT_STATUS.active;
  return (
    <HStack gap={1.5} vAlign="center">
      <StatusDot variant={s.variant} label={s.label} />
      <Text type="supporting">{s.label}</Text>
    </HStack>
  );
}

const INVITE_STATUS = {
  active: { label: "Active", variant: "success" },
  used: { label: "Used", variant: "neutral" },
  expired: { label: "Expired", variant: "warning" },
} as const;

// ── Create invite dialog ───────────────────────────────────────────────────────
interface CreateInviteDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (code: string) => void;
  adminUid: string;
}

function CreateInviteDialog({ isOpen, onClose, onCreated, adminUid }: CreateInviteDialogProps) {
  const [accountType, setAccountType] = useState<InviteAccountType>("trial");
  const [trialDays, setTrialDays] = useState<number>(7);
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

  // Closing starts the next invite from a clean form.
  function handleOpenChange(next: boolean) {
    if (next) return;
    onClose();
    setAccountType("trial");
    setTrialDays(7);
    setCreatedCode(null);
    setCopied(false);
  }

  async function handleCreate() {
    if (!Number.isFinite(trialDays) || trialDays < 1 || trialDays > 365) return;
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
      showToast("Invite link created", "success");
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
    <Dialog isOpen={isOpen} onOpenChange={handleOpenChange} width={520} purpose="form">
      <Layout
        padding={4}
        defaultHasDividers
        header={
          <DialogHeader
            title={createdCode ? "Invite link ready" : "Create invite link"}
            subtitle={createdCode ? "Single use · expires in 24 hours" : "Single-use signup link, expires in 24 hours."}
            onOpenChange={handleOpenChange}
          />
        }
        content={
          <LayoutContent>
            {!createdCode ? (
              <FormLayout>
                <RadioList
                  label="Account type"
                  value={accountType}
                  onChange={(v) => chooseAccountType(v as InviteAccountType)}
                >
                  <RadioListItem
                    value="trial"
                    label="Trial"
                    description="Auto-expires after the set number of days"
                    startContent={<Icon icon={Clock} color="secondary" />}
                  />
                  <RadioListItem
                    value="paid"
                    label="Paid"
                    description="Locked until you activate"
                    startContent={<Icon icon={CreditCard} color="secondary" />}
                  />
                </RadioList>
                <NumberInput
                  label={accountType === "trial" ? "Trial duration" : "Access duration"}
                  units="days"
                  value={trialDays}
                  onChange={setTrialDays}
                  min={1}
                  max={365}
                  isIntegerOnly
                  isRequired
                  description={`Account starts its timer on sign-up and auto-deactivates after these days.${accountType === "trial" ? " AI features are disabled during trial." : ""}`}
                />
              </FormLayout>
            ) : (
              <VStack gap={4}>
                <HStack gap={2} vAlign="end">
                  <StackItem size="fill">
                    <TextInput label="Signup link" value={link} isReadOnly />
                  </StackItem>
                  <Button
                    label={copied ? "Copied" : "Copy"}
                    icon={<Icon icon={copied ? Check : Copy} />}
                    onClick={copyLink}
                  />
                </HStack>
                <MetadataList>
                  <MetadataListItem label="Invite code">
                    <Code>{createdCode}</Code>
                  </MetadataListItem>
                </MetadataList>
              </VStack>
            )}
          </LayoutContent>
        }
        footer={
          <LayoutFooter>
            <HStack gap={2} hAlign="end">
              {!createdCode ? (
                <>
                  <Button label="Cancel" variant="secondary" onClick={() => handleOpenChange(false)} />
                  <Button label="Generate link" variant="primary" isLoading={busy} onClick={handleCreate} />
                </>
              ) : (
                <Button label="Done" variant="primary" onClick={() => handleOpenChange(false)} />
              )}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}

function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <VStack gap={4} paddingBlock={2}>
      {Array.from({ length: rows }, (_, i) => (
        <HStack key={i} gap={3} vAlign="center">
          <Skeleton width={40} height={40} radius="rounded" index={i} />
          <VStack gap={1.5} width="100%">
            <Skeleton width="35%" height={14} index={i} />
            <Skeleton width="50%" height={12} index={i} />
          </VStack>
        </HStack>
      ))}
    </VStack>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function AdminUsers({ user }: { user: AuthUser }) {
  const [usersList, setUsersList] = useState<AdminUserListRow[]>([]);
  const [invitesList, setInvitesList] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inviteToDelete, setInviteToDelete] = useState<Invite | null>(null);
  const [deletingInvite, setDeletingInvite] = useState(false);
  const [userToDeactivate, setUserToDeactivate] = useState<AdminUserListRow | null>(null);
  const { showToast } = useToast();

  // Render from Firestore right away (users + invites in parallel, ~100 ms),
  // then fill in sign-in details from Firebase Auth. That comes from a Cloud
  // Function that is usually cold when this page opens (~5 s to start), so it
  // no longer blocks the page.
  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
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
      setLoadError(true);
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
      showToast("Invite message copied", "success");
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
      showToast("Account activated", "success");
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
    return (
      <VStack paddingBlock={6}>
        <Banner status="error" title="Unauthorized" description="This page is only available to the admin account." />
      </VStack>
    );
  }

  return (
    <VStack gap={8} paddingBlock={6}>
      <CreateInviteDialog
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={() => fetchData()}
        adminUid={user.uid}
      />

      <AlertDialog
        isOpen={inviteToDelete !== null}
        onOpenChange={(open) => { if (!open && !deletingInvite) setInviteToDelete(null); }}
        title="Delete invite code?"
        description={
          `${inviteToDelete?.id ?? ""}: ` +
          (inviteToDelete?.used
            ? "This invite was already used, so deleting it is just record cleanup. The user account stays active."
            : "Anyone holding this code will no longer be able to sign up. This cannot be undone.")
        }
        actionLabel="Delete invite"
        isActionLoading={deletingInvite}
        onAction={() => deleteInvite(inviteToDelete)}
      />

      <AlertDialog
        isOpen={userToDeactivate !== null}
        onOpenChange={(open) => { if (!open) setUserToDeactivate(null); }}
        title="Deactivate account?"
        description={`${userToDeactivate?.fullName || userToDeactivate?.email || "This user"} loses access and AI features are turned off. You can activate the account again later.`}
        actionLabel="Deactivate"
        onAction={() => {
          const target = userToDeactivate;
          setUserToDeactivate(null);
          if (target) deactivateUser(target.id);
        }}
      />

      {/* Header */}
      <HStack gap={4} vAlign="end" hAlign="between" wrap="wrap">
        <VStack gap={1}>
          <Heading level={1}>User management</Heading>
          <Text color="secondary">Manage users, invite codes and account access.</Text>
        </VStack>
        <Button
          label="New invite"
          variant="primary"
          icon={<Icon icon={Plus} />}
          onClick={() => setShowCreateModal(true)}
        />
      </HStack>

      {loadError && !loading && (
        <Banner
          status="error"
          title="Could not load admin data"
          description="Users and invites failed to load."
          endContent={<Button label="Retry" size="sm" onClick={() => fetchData()} />}
        />
      )}

      {/* ── Invite codes ── */}
      <Section padding={0}>
        <VStack gap={3}>
          <VStack gap={1}>
            <HStack gap={2} vAlign="center">
              <Heading level={2}>Invite codes</Heading>
              {!loading && <Badge label={invitesList.length} />}
            </HStack>
            <Text type="supporting">Codes for onboarding new users</Text>
          </VStack>
          {loading ? (
            <ListSkeleton />
          ) : invitesList.length === 0 ? (
            <EmptyState
              title="No invites yet"
              description="Create an invite link to onboard a new user."
              isCompact
              actions={<Button label="New invite" onClick={() => setShowCreateModal(true)} />}
            />
          ) : (
            <List hasDividers>
              {invitesList.map((invite) => {
                const expiresAt = hasToDate(invite.expiresAt) ? invite.expiresAt.toDate() : null;
                const isExpired = expiresAt && new Date() > expiresAt && !invite.used;
                const invStatus = invite.used ? "used" : isExpired ? "expired" : "active";
                const isPaid = invite.accountType === "paid";
                const statusInfo = INVITE_STATUS[invStatus];

                return (
                  <ListItem
                    key={invite.id}
                    startContent={<Icon icon={isPaid ? CreditCard : Clock} color={invStatus === "active" ? "accent" : "secondary"} />}
                    label={<Code>{invite.id}</Code>}
                    description={
                      <HStack gap={2} vAlign="center" wrap="wrap">
                        <Text type="supporting">{isPaid ? "Paid" : `Trial · ${invite.trialDays} days`}</Text>
                        {expiresAt ? (
                          <Text type="supporting">
                            Expires <Timestamp value={expiresAt.toISOString()} format="date_time" />
                          </Text>
                        ) : (
                          <Text type="supporting">N/A</Text>
                        )}
                      </HStack>
                    }
                    endContent={
                      <HStack gap={2} vAlign="center">
                        <HStack gap={1.5} vAlign="center">
                          <StatusDot variant={statusInfo.variant} label={statusInfo.label} />
                          <Text type="supporting">{statusInfo.label}</Text>
                        </HStack>
                        {invStatus === "active" && (
                          <Button
                            size="sm"
                            label={copiedId === invite.id ? "Copied" : "Copy invite"}
                            icon={<Icon icon={copiedId === invite.id ? Check : Copy} />}
                            onClick={() => copyInvite(invite)}
                          />
                        )}
                        <IconButton
                          size="sm"
                          variant="ghost"
                          label={`Delete invite ${invite.id}`}
                          tooltip="Delete invite"
                          icon={<Icon icon={Trash2} />}
                          onClick={() => setInviteToDelete(invite)}
                        />
                      </HStack>
                    }
                  />
                );
              })}
            </List>
          )}
        </VStack>
      </Section>

      {/* ── Registered users ── */}
      <Section padding={0}>
        <VStack gap={3}>
          <VStack gap={1}>
            <HStack gap={2} vAlign="center">
              <Heading level={2}>Registered users</Heading>
              {!loading && <Badge label={usersList.length} />}
            </HStack>
            <Text type="supporting">All accounts with access to the platform</Text>
          </VStack>
          {loading ? (
            <ListSkeleton rows={5} />
          ) : usersList.length === 0 ? (
            <EmptyState
              title="No users found"
              description="Invite someone to create the first account."
              isCompact
              actions={<Button label="New invite" onClick={() => setShowCreateModal(true)} />}
            />
          ) : (
            <List hasDividers>
              {usersList.map((u) => {
                const isAdmin = u.id === ADMIN_UID;
                const hasAccess = isAdmin || u.aiAccess === true;
                const status = u.accountStatus || "active";
                const canActivate = status === "pending" || status === "deactivated";
                const canDeactivate = status === "active" && !isAdmin;

                return (
                  <ListItem
                    key={u.id}
                    startContent={
                      <UserAvatar uid={u.id} avatarUrl={u.avatarUrl} name={u.fullName} email={u.email} size="md" />
                    }
                    label={<Text weight="semibold" maxLines={1}>{u.fullName || "Unnamed user"}</Text>}
                    description={
                      <VStack gap={0.5}>
                        <Text type="supporting" maxLines={1}>{u.email || "No email"}</Text>
                        <HStack gap={3} vAlign="center" wrap="wrap">
                          <AccountStatus status={status} />
                          <Text type="supporting">
                            Last active{" "}
                            {u.lastSignInTime ? <Timestamp value={new Date(u.lastSignInTime).toISOString()} format="date_time" /> : "never"}
                          </Text>
                        </HStack>
                      </VStack>
                    }
                    endContent={
                      <HStack gap={2} vAlign="center">
                        {canActivate && (
                          <Button size="sm" label="Activate" onClick={() => activateUser(u.id)} />
                        )}
                        <Switch
                          size="sm"
                          label={isAdmin ? "AI always on" : "AI"}
                          labelPosition="start"
                          value={hasAccess}
                          isDisabled={isAdmin}
                          disabledMessage={isAdmin ? "AI is always enabled for the admin account" : undefined}
                          onChange={() => toggleAiAccess(u.id, u.aiAccess)}
                        />
                        {canDeactivate && (
                          <MoreMenu
                            size="sm"
                            label={`More actions for ${u.fullName || u.email || "user"}`}
                            alignment="end"
                            items={[
                              {
                                label: "Deactivate account",
                                variant: "destructive",
                                onClick: () => setUserToDeactivate(u),
                              },
                            ]}
                          />
                        )}
                      </HStack>
                    }
                  />
                );
              })}
            </List>
          )}
        </VStack>
      </Section>
    </VStack>
  );
}
