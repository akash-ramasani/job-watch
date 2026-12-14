"use client";

import { useState } from "react";
import { signOut } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "../../firebase";
import { useToast } from "../Toast/ToastProvider";
import { ADMIN_UID } from "../../lib/constants";
import { ActionButton, SectionCard } from "../kit";
import { inputCls, labelCls } from "../kit/tokens";
// (Not part of "../kit": see the note at the top of its index.ts.)
import { Modal } from "../kit/Modal";

// Deleting the account (the owner, 2026-12-11: like app.runnsmart.com's Danger zone, but deleted right away).
//
// The card is tinted, not loud: the weight is in the dialog, where the decision is made, and in having to type your
// own email to unlock the button, which also makes plain WHICH account is going. The copy says what goes and that
// it cannot be undone. The server (functions deleteMyAccount, lib/accountDeletion.cjs) checks the typed text again,
// removes every record and file of the account, then the account itself.
//
// The dialog's buttons sit on its footer strip, outside the form, so they join it by its id: Enter in the field
// still submits, and only once the typed text matches (the submit button is disabled until then).
const FORM_ID = "delete-account-form";

export default function DeleteAccountCard() {
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const user = auth.currentUser;
  const confirmText = String(user?.email || user?.phoneNumber || "").trim();
  const isOwner = user?.uid === ADMIN_UID;
  const unlocked = !!confirmText && typed.trim().toLowerCase() === confirmText.toLowerCase();

  const close = () => { if (busy) return; setOpen(false); setTyped(""); setError(""); };

  const remove = async () => {
    if (!unlocked || busy) return;
    setBusy(true);
    setError("");
    try {
      await httpsCallable<{ confirm: string }, { ok: boolean }>(functions, "deleteMyAccount", { timeout: 300_000 })({ confirm: typed.trim() });
      showToast("Your JobWatch account was deleted.", "success");
      setOpen(false);
      // The account is gone on the server: this device signs out, and the app goes back to the sign-in page.
      await signOut(auth).catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^FirebaseError:\s*/, "") : "Your account could not be deleted. Try again.");
      setBusy(false);
    }
  };

  return (
    <>
      <SectionCard
        title="Danger zone"
        description="Delete this account and everything in it."
        className="border-red-200! bg-red-50/40! hover:border-red-300!"
        footer={
          <ActionButton type="button" variant="danger" onClick={() => setOpen(true)} disabled={isOwner}>
            Delete my account
          </ActionButton>
        }
      >
        <p className="max-w-2xl text-sm/6 text-gray-600">
          {isOwner
            ? "This account runs JobWatch's shared job feeds, so it can't be deleted here."
            : "Deleted right away and for good. The details are on the confirmation step."}
        </p>
      </SectionCard>

      <Modal
        open={open}
        onClose={close}
        title="Delete your JobWatch account?"
        size="sm"
        footer={
          <>
            <ActionButton type="button" variant="secondary" onClick={close} disabled={busy}>Keep my account</ActionButton>
            <ActionButton type="submit" form={FORM_ID} variant="danger" disabled={!unlocked} loading={busy}>Delete my account</ActionButton>
          </>
        }
      >
        <form id={FORM_ID} onSubmit={(e) => { e.preventDefault(); void remove(); }} className="space-y-4">
          <div className="space-y-3 text-sm/6 text-gray-600">
            <p>Your profile, resumes, jobs, applications, saved answers and settings are deleted, and auto-apply stops.</p>
            <p><span className="font-semibold text-gray-900">This happens right away and cannot be undone.</span> Applications already sent to companies stay with them.</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="delete-confirm" className={labelCls}>
              Type <span className="select-none font-semibold">{confirmText}</span> to confirm
            </label>
            <input
              id="delete-confirm"
              className={inputCls}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={busy}
              autoFocus
            />
          </div>
          {error && <p className="text-sm/6 text-red-700" role="alert">{error}</p>}
        </form>
      </Modal>
    </>
  );
}
