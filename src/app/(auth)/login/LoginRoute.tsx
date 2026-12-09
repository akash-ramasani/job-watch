"use client";

import { GuestOnly } from "@/components/auth/guards";
import Login from "@/views/Login";

export default function LoginRoute() {
  return (
    <GuestOnly>
      <Login />
    </GuestOnly>
  );
}
