"use client";

import { RequireAdmin } from "@/components/auth/guards";
import Feeds from "@/views/Feeds";

export default function FeedsRoute() {
  return <RequireAdmin>{({ user }) => <Feeds user={user} />}</RequireAdmin>;
}
