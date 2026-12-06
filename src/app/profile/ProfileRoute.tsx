"use client";

import { RequireAuth } from "@/components/auth/guards";
import Profile from "@/views/Profile";

export default function ProfileRoute() {
  return <RequireAuth>{({ user, userMeta }) => <Profile user={user} userMeta={userMeta} />}</RequireAuth>;
}
