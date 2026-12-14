"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { LogOut, Settings, User } from "lucide-react";
import { useToast } from "./Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import SiteHeader, { type HeaderLink } from "./header/SiteHeader";
import AccountMenu from "./header/AccountMenu";
import { Tooltip } from "./kit/Tooltip";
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

/** A small dot: green with a soft pulse when the extension is on this page, warm grey (a link to install it) when not.
 *  Hover or keyboard focus opens a tooltip that says which, with the running version when the extension gives it
 *  (content/jobwatch-bridge.js puts it on <html data-jw-ext-version>, from extension 1.12.154). */
function ExtensionDot({ installed }: { installed: boolean }) {
  const [version, setVersion] = useState("");
  useEffect(() => {
    if (!installed) return undefined;
    const read = () => setVersion(document.documentElement.dataset.jwExtVersion || "");
    read();
    // The bridge can arrive after the page: read again once it has had time to.
    const t = setTimeout(read, 1500);
    return () => clearTimeout(t);
  }, [installed]);

  if (installed) {
    return (
      <span className="hidden items-center min-[992px]:flex">
        <Tooltip
          align="center"
          content={
            <>
              <span className="block font-medium">Extension connected</span>
              <span className="block text-page/70">{version ? `Version ${version} · ready to auto-apply` : "Ready to auto-apply"}</span>
            </>
          }
        >
          {(describedBy) => (
            <span tabIndex={0} aria-describedby={describedBy} className="relative flex size-6 cursor-default items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-hd-fg/40">
              <span className="sr-only">Extension connected</span>
              {/* The pulse: a ring that grows out of the dot and fades (stops with reduced motion). */}
              <span aria-hidden className="presence-pulse absolute size-2 rounded-full bg-emerald-500" />
              <span aria-hidden className="relative block size-2 rounded-full bg-emerald-500" />
            </span>
          )}
        </Tooltip>
      </span>
    );
  }
  return (
    <span className="hidden items-center min-[992px]:flex">
      <Tooltip
        align="center"
        content={
          <>
            <span className="block font-medium">Extension not installed</span>
            <span className="block text-page/70">Install it to auto-apply</span>
          </>
        }
      >
        {(describedBy) => (
          <a
            href="https://github.com/akash-ramasani/job-watch"
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={describedBy}
            className="flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-hd-fg/40"
          >
            <span className="sr-only">Install the extension</span>
            <span aria-hidden className="block size-2 rounded-full bg-amber-600" />
          </a>
        )}
      </Tooltip>
    </span>
  );
}
