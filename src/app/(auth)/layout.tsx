import type { ReactNode } from "react";
import AuthSideImage from "./AuthSideImage";

// Sign in, sign up and forgot password share this frame: the form on the left
// and the picture on the right. The picture belongs to the layout, so moving
// between these pages keeps it on screen instead of loading it again.
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen w-full">
      {children}
      <AuthSideImage />
    </div>
  );
}
