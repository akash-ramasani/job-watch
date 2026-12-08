import { getStorage, type FirebaseStorage } from "firebase/storage";
import { app } from "./firebase";

/** Firebase Storage (avatars), in a file of its own so only the code that uploads downloads it. */
export const storage: FirebaseStorage = getStorage(app);
