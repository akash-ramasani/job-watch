"use client";

import { RequireAdmin } from "@/components/auth/guards";
import AdminUsers from "@/views/AdminUsers";

export default function UsersRoute() {
  return <RequireAdmin>{({ user }) => <AdminUsers user={user} />}</RequireAdmin>;
}
