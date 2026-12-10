"use client";

import { usePathname } from "next/navigation";
import { useToast } from "./Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import RampHeader, { HeaderButton, type HeaderLink } from "./header/RampHeader";
import type { AuthUser, UserMeta } from "../types";

// The signed-in header: the shared site header (header/RampHeader) with the
// app's pages, the extension dot, Profile and Sign out.

interface TopBarProps {
  user: AuthUser;
  userMeta: UserMeta | null;
  onLogout: () => void | Promise<void>;
  /** The JobWatch Chrome extension is present on this page. */
  extInstalled: boolean;
}

const NAV: (HeaderLink & { adminOnly?: boolean })[] = [
  { href: "/", label: "Dashboard" },
  { href: "/feeds", label: "Feeds", adminOnly: true },
  { href: "/users", label: "Users", adminOnly: true },
  { href: "/jobs", label: "Jobs" },
  { href: "/applications", label: "Applications" },
  { href: "/history", label: "History", adminOnly: true },
];

export default function TopBar({ user, onLogout, extInstalled }: TopBarProps) {
  const { showToast } = useToast();
  const pathname = usePathname();
  const isAdmin = user?.uid === ADMIN_UID;
  const links = NAV.filter((n) => !n.adminOnly || isAdmin);

  const handleLogoutClick = async () => {
    try {
      await onLogout();
      showToast("Signed out successfully", "success");
    } catch {
      showToast("Could not sign out. Try again.", "error");
    }
  };

  return (
    <RampHeader
      links={links}
      activeHref={pathname}
      actions={
        <>
          <ExtensionDot installed={extInstalled} />
          {/* As the reference's "Sign in" and "Start creating": a text link, then the black pill. */}
          <HeaderButton onClick={handleLogoutClick}>Sign out</HeaderButton>
          <HeaderButton href="/profile" variant="pill">Profile</HeaderButton>
        </>
      }
      menuButtons={[
        { label: "Sign out", onClick: handleLogoutClick, variant: "outline" },
        { label: "Profile", href: "/profile", variant: "solid" },
      ]}
    />
  );
}

/** A small dot: green when the Chrome extension is on this page, amber (a link to install it) when not. */
function ExtensionDot({ installed }: { installed: boolean }) {
  const dot = <span className={`block size-2 rounded-full ${installed ? "bg-emerald-500" : "bg-amber-600"}`} />;
  return installed ? (
    <span title="JobWatch extension is connected" className="hidden items-center min-[992px]:flex">
      <span className="sr-only">Extension connected</span>
      {dot}
    </span>
  ) : (
    <a
      href="https://github.com/akash-ramasani/job-watch"
      target="_blank"
      rel="noopener noreferrer"
      title="Install the JobWatch extension to use Auto Apply"
      className="hidden size-6 items-center justify-center min-[992px]:flex"
    >
      <span className="sr-only">Install the extension</span>
      {dot}
    </a>
  );
}
