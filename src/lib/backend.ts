// Which backend this build of the site talks to. "firebase" until the switch; "aws" builds use src/aws/* in place
// of the Firebase SDK (next.config.ts points the "firebase/*" imports there) and the API below for functions.
export const BACKEND: "aws" | "firebase" = process.env.NEXT_PUBLIC_BACKEND === "aws" ? "aws" : "firebase";
export const ON_AWS = BACKEND === "aws";
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "https://api.jobwatch.akashramasani.com").replace(/\/+$/, "");
const FIREBASE_FUNCTIONS = "https://us-central1-greenhouse-jobs-scrapper.cloudfunctions.net";

/** The address of an HTTP function (registerSession, askAssistant, parseResume, runSyncNow, ...). */
export const functionUrl = (name: string): string => `${ON_AWS ? API_URL : FIREBASE_FUNCTIONS}/${name}`;

/** Sign-in by text message and phone numbers on accounts: Firebase only, until a sender is registered on AWS. */
export const PHONE_SIGN_IN = !ON_AWS;
