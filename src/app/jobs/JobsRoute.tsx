"use client";

import { RequireAuth } from "@/components/auth/guards";
import Jobs from "@/views/Jobs";

export default function JobsRoute() {
  return <RequireAuth>{({ user, userMeta, preferences }) => <Jobs user={user} userMeta={userMeta} preferences={preferences} />}</RequireAuth>;
}
