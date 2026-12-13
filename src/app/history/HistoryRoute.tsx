"use client";

import { RequireAdmin } from "@/components/auth/guards";
import SyncHistory from "@/views/SyncHistory";

export default function HistoryRoute() {
  return <RequireAdmin>{({ user }) => <SyncHistory user={user} />}</RequireAdmin>;
}
