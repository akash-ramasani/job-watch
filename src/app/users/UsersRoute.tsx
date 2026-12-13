"use client";

import { RequireAdmin } from "@/components/auth/guards";
import Users from "@/views/Users";

export default function UsersRoute() {
  return <RequireAdmin>{({ user }) => <Users user={user} />}</RequireAdmin>;
}
