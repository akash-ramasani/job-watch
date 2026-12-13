"use client";

import { RequireAuth } from "@/components/auth/guards";
import Settings from "@/views/Settings";

export default function SettingsRoute() {
  return <RequireAuth>{({ user, userMeta }) => <Settings user={user} userMeta={userMeta} />}</RequireAuth>;
}
