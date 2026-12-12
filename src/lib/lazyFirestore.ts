// Firestore for the code that every page loads (the auth and data contexts, the session guard, the account gate).
//
// That code needs Firestore only once someone is signed in, so it must not import it at the top of the file: a
// visitor to the landing page would download it too (about 150 KB compressed). It asks for it here instead; the
// first call downloads it, later calls get the same copy. Pages that are only ever shown to a signed-in person
// import `db` from src/firestore directly.

import type { Firestore } from "firebase/firestore";

type Sdk = typeof import("firebase/firestore");

/** The database and the Firestore functions the shared code uses. */
export interface LazyFirestore {
  db: Firestore;
  doc: Sdk["doc"];
  getDoc: Sdk["getDoc"];
  onSnapshot: Sdk["onSnapshot"];
  updateDoc: Sdk["updateDoc"];
  serverTimestamp: Sdk["serverTimestamp"];
}

let loading: Promise<LazyFirestore> | null = null;

export function loadFirestore(): Promise<LazyFirestore> {
  if (!loading) {
    loading = Promise.all([import("firebase/firestore"), import("../firestore")])
      .then(([sdk, { db }]) => ({ db, doc: sdk.doc, getDoc: sdk.getDoc, onSnapshot: sdk.onSnapshot, updateDoc: sdk.updateDoc, serverTimestamp: sdk.serverTimestamp }))
      .catch((err) => {
        // A failed download (offline, a deploy in between): the next call tries again.
        loading = null;
        throw err;
      });
  }
  return loading;
}
