"use client";

import { GuestOnly } from "@/components/auth/guards";
import ForgotPassword from "@/views/ForgotPassword";

export default function ForgotPasswordRoute() {
  return (
    <GuestOnly>
      <ForgotPassword />
    </GuestOnly>
  );
}
