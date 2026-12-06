"use client";

import { RequireAuth } from "@/components/auth/guards";
import Applications from "@/views/Applications";

export default function ApplicationsRoute() {
  return <RequireAuth>{({ user }) => <Applications user={user} />}</RequireAuth>;
}
