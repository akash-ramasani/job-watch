"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useToast } from "./Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import UserAvatar from "./UserAvatar";
import RampHeader, { HeaderButton, mobileMenuButtonCls, mobileMenuLinkCls, type HeaderLink } from "./header/RampHeader";
import type { AuthUser, UserMeta } from "../types";

// The signed-in header: the shared site header (header/RampHeader) with the
// app's pages, the extension dot, Profile and Sign out.

interface TopBarProps {
  user: AuthUser;
  userMeta: UserMeta | null;
  onLogout: () => void;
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

export default function TopBar({ user, userMeta, onLogout, extInstalled }: TopBarProps) {
  const { showToast } = useToast();
  const pathname = usePathname();
  const isAdmin = user?.uid === ADMIN_UID;
  const links = NAV.filter((n) => !n.adminOnly || isAdmin);

  const handleLogoutClick = () => {
    onLogout();
    showToast("Signed out successfully", "success");
  };

  return (
    <RampHeader
      links={links}
      activeHref={pathname}
      actions={
        <>
          <ExtensionDot installed={extInstalled} />
          <HeaderButton href="/profile" title="Profile" className="h-[34px] gap-2 py-0 pl-1.5">
            <UserAvatar uid={user.uid} avatarUrl={userMeta?.avatarUrl} name={userMeta?.fullName} email={user.email} size="xs" className="rounded-[4px]" />
            Profile
          </HeaderButton>
          <HeaderButton variant="dark" onClick={handleLogoutClick}>Sign out</HeaderButton>
        </>
      }
      mobileMenu={(close) => (
        <>
          <Link href="/profile" onClick={close} className={mobileMenuLinkCls}>Profile</Link>
          <button type="button" onClick={() => { handleLogoutClick(); close(); }} className={mobileMenuButtonCls}>Sign out</button>
        </>
      )}
    />
  );
}

/** A small dot: green when the Chrome extension is on this page, amber (a link to install it) when not. */
function ExtensionDot({ installed }: { installed: boolean }) {
  const dot = <span className={`block size-2 rounded-full ${installed ? "bg-emerald-500" : "bg-amber-500"}`} />;
  return installed ? (
    <span title="JobWatch extension is connected" className="hidden items-center md:flex">
      <span className="sr-only">Extension connected</span>
      {dot}
    </span>
  ) : (
    <a
      href="https://github.com/akash-ramasani/job-watch"
      target="_blank"
      rel="noopener noreferrer"
      title="Install the JobWatch extension to use Auto Apply"
      className="hidden size-6 items-center justify-center md:flex"
    >
      <span className="sr-only">Install the extension</span>
      {dot}
    </a>
  );
}
