"use client";

import { useState } from "react";
import { signOut } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { auth, functions } from "../../firebase";
import { useToast } from "../Toast/ToastProvider";
import { ADMIN_UID } from "../../lib/constants";
import { ActionButton, SectionCard } from "../kit";
import { inputCls, labelCls } from "../kit/tokens";

// Deleting the account (the owner, 2026-12-11: like app.runnsmart.com's Danger zone, but deleted right away).
//
// The card is tinted, not loud: the weight is in the dialog, where the decision is made, and in having to type your
// own email to unlock the button, which also makes plain WHICH account is going. The copy says what goes and that
// it cannot be undone. The server (functions deleteMyAccount, lib/accountDeletion.cjs) checks the typed text again,
// removes every record and file of the account, then the account itself.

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

      <Dialog open={open} onClose={close} className="relative z-50">
        <DialogBackdrop
          transition
          className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm transition-opacity data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in"
        />
        <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
          <div className="flex min-h-full items-end justify-center p-4 sm:items-center sm:p-0">
            <DialogPanel
              transition
              className="relative w-full transform overflow-hidden rounded-2xl bg-page text-left shadow-2xl ring-1 ring-gray-900/10 transition-all data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-300 data-enter:ease-out data-leave:duration-200 data-leave:ease-in sm:my-8 sm:max-w-md data-closed:sm:translate-y-0 data-closed:sm:scale-95"
            >
              <form onSubmit={(e) => { e.preventDefault(); void remove(); }}>
                <div className="space-y-4 px-6 py-6 sm:px-8">
                  <DialogTitle as="h2" className="text-lg/7 font-medium text-gray-900">Delete your JobWatch account?</DialogTitle>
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
                </div>
                <div className="flex items-center justify-end gap-3 border-t border-gray-900/10 bg-gray-900/[0.02] px-6 py-4 sm:px-8">
                  <ActionButton type="button" variant="secondary" onClick={close} disabled={busy}>Keep my account</ActionButton>
                  <ActionButton type="submit" variant="danger" disabled={!unlocked} loading={busy}>Delete my account</ActionButton>
                </div>
              </form>
            </DialogPanel>
          </div>
        </div>
      </Dialog>
    </>
  );
}
