"use client";

import { GuestOnly } from "@/components/auth/guards";
import Signup from "@/views/Signup";

export default function SignupRoute() {
  return (
    <GuestOnly>
      <Signup />
    </GuestOnly>
  );
}
