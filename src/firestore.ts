import { getFirestore, type Firestore } from "firebase/firestore";
import { app } from "./firebase";

/**
 * Firestore, in a file of its own: it is the largest part of the Firebase SDK (about 150 KB compressed), and only
 * signed-in pages (and the sign-up form) read or write it.
 *
 * Import `db` from here in the pages and components that use it. Code that every page loads (contexts/AuthContext,
 * contexts/DataCacheContext, hooks/useSessionGuard, components/shell/AccountGate) must not import this file or
 * "firebase/firestore" at the top: it would put Firestore back into every page. It uses lib/lazyFirestore.
 */
export const db: Firestore = getFirestore(app);
