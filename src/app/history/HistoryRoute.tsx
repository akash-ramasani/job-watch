"use client";

import { RequireAdmin } from "@/components/auth/guards";
import FetchHistory from "@/views/FetchHistory";

export default function HistoryRoute() {
  return <RequireAdmin>{({ user }) => <FetchHistory user={user} />}</RequireAdmin>;
}
