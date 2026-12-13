"use client";

import { usePathname } from "next/navigation";
import { LogOut, Settings, User } from "lucide-react";
import { useToast } from "./Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import SiteHeader, { type HeaderLink } from "./header/SiteHeader";
import AccountMenu from "./header/AccountMenu";
import type { AuthUser, UserMeta } from "../types";

// The signed-in header: the shared site header (header/SiteHeader) with the
// app's pages, the extension dot, and the account menu (Profile, Settings, Log out).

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

export default function TopBar({ user, userMeta, onLogout, extInstalled }: TopBarProps) {
  const { showToast } = useToast();
  const pathname = usePathname();
  const isAdmin = user?.uid === ADMIN_UID;
  const links = NAV.filter((n) => !n.adminOnly || isAdmin);

  const name = userMeta?.preferredName || [userMeta?.firstName, userMeta?.lastName].filter(Boolean).join(" ") || user?.displayName || "";

  const handleLogoutClick = async () => {
    try {
      await onLogout();
      showToast("Signed out successfully", "success");
    } catch {
      showToast("Could not sign out. Try again.", "error");
    }
  };

  return (
    <SiteHeader
      links={links}
      activeHref={pathname}
      // The admin's six links need more room than the reference's 768px gives (header/SiteHeader DESKTOP).
      desktopFrom={links.length > 4 ? "lg" : "md"}
      actions={
        <>
          <ExtensionDot installed={extInstalled} />
          {/* The black pill (the reference's "Start creating") opens the account menu: Profile, Settings, Log out. */}
          <AccountMenu name={name} email={user?.email || user?.phoneNumber || ""} onLogout={handleLogoutClick} />
        </>
      }
      // On phones the same three sit under the page links, as pills.
      menuButtons={[
        { label: "Log out", onClick: handleLogoutClick, variant: "outline", danger: true, icon: <LogOut className="size-5" /> },
        { label: "Settings", href: "/settings", variant: "outline", icon: <Settings className="size-5" /> },
        { label: "Profile", href: "/profile", variant: "solid", icon: <User className="size-5" /> },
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
