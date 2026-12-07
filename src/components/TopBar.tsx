"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useToast } from "./Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import UserAvatar from "./UserAvatar";
import type { AuthUser, UserMeta } from "../types";

// The signed-in top bar, after ramp.com's header (measured 2026-12-06):
//   62px tall, white at 50% over a 25px backdrop blur, a 5% hairline below;
//   16px side padding, 32 on tablets, 64 on wide screens;
//   links 14px regular, 44px hit area, colour change over 240ms, no icons;
//   buttons 34px tall, 12/16 padding, 14px regular, 6px corners.

interface TopBarProps {
  user: AuthUser;
  userMeta: UserMeta | null;
  onLogout: () => void;
  /** The JobWatch Chrome extension is present on this page. */
  extInstalled: boolean;
}

interface NavItem {
  href: string;
  label: string;
  adminOnly?: boolean;
}

const NAV: NavItem[] = [
  { href: "/", label: "Dashboard" },
  { href: "/feeds", label: "Feeds", adminOnly: true },
  { href: "/users", label: "Users", adminOnly: true },
  { href: "/jobs", label: "Jobs" },
  { href: "/applications", label: "Applications" },
  { href: "/history", label: "History", adminOnly: true },
];

const INK = "text-[#0a0a0a]";
const buttonBase =
  "items-center justify-center whitespace-nowrap rounded-md px-4 py-3 text-sm leading-[.8rem] transition-colors duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a0a0a]";

export default function TopBar({ user, userMeta, onLogout, extInstalled }: TopBarProps) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const pathname = usePathname();
  const { showToast } = useToast();
  const isAdmin = user?.uid === ADMIN_UID;
  const items = NAV.filter((n) => !n.adminOnly || isAdmin);

  const handleLogoutClick = () => {
    onLogout();
    showToast("Signed out successfully", "success");
  };

  return (
    <nav className={`sticky top-0 z-50 w-full font-ramp ${INK}`}>
      <div className="h-[62px] border-b border-[rgba(33,33,33,0.05)] bg-white/50 backdrop-blur-[25px] transition-colors duration-100">
        <div className="relative mx-auto flex size-full max-w-screen-2xl items-center px-4 md:px-8 lg:px-6 xl:px-16">
          <Link href="/" className="flex shrink-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0a0a0a]" aria-label="JobWatch home">
            <span className="flex size-[22px] items-center justify-center rounded-[5px] bg-indigo-600 text-[13px] font-medium leading-none text-white">J</span>
            <span className="text-[19px] font-medium leading-none tracking-[-0.02em]">JobWatch</span>
          </Link>

          {user && (
            <div className="ml-7 hidden items-center md:flex">
              {items.map((n) => (
                <NavLink key={n.href} href={n.href} active={pathname === n.href}>{n.label}</NavLink>
              ))}
            </div>
          )}

          {user && (
            <div className="ml-auto flex items-center gap-4">
              <ExtensionDot installed={extInstalled} />

              <Link
                href="/profile"
                title="Profile"
                className={`${buttonBase} hidden gap-2 bg-white/5 py-0 pl-1.5 shadow-[inset_0_0_2px_0_rgba(255,255,255,0.6)] hover:bg-[rgba(33,33,33,0.05)] md:inline-flex h-[34px]`}
              >
                <UserAvatar
                  uid={user.uid}
                  avatarUrl={userMeta?.avatarUrl}
                  name={userMeta?.fullName}
                  email={user.email}
                  size="xs"
                  className="rounded-[4px]"
                />
                Profile
              </Link>

              <button
                type="button"
                onClick={handleLogoutClick}
                className={`${buttonBase} hidden bg-[#161616] text-white hover:bg-[#2b2b2b] md:inline-flex`}
              >
                Sign out
              </button>

              <button
                type="button"
                className="inline-flex size-11 items-center justify-center rounded-md md:hidden"
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                aria-label={isMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={isMenuOpen}
              >
                {isMenuOpen ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
              </button>
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {isMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
            className="overflow-hidden border-b border-[rgba(33,33,33,0.05)] bg-white md:hidden"
          >
            <div className="flex flex-col px-4 py-3">
              {items.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  onClick={() => setIsMenuOpen(false)}
                  className={`flex h-11 items-center rounded-md px-3 text-base ${pathname === n.href ? "bg-[rgba(33,33,33,0.05)]" : "hover:bg-[rgba(33,33,33,0.03)]"}`}
                >
                  {n.label}
                </Link>
              ))}
              <Link href="/profile" onClick={() => setIsMenuOpen(false)} className={`flex h-11 items-center rounded-md px-3 text-base ${pathname === "/profile" ? "bg-[rgba(33,33,33,0.05)]" : "hover:bg-[rgba(33,33,33,0.03)]"}`}>
                Profile
              </Link>
              <button
                type="button"
                onClick={() => { handleLogoutClick(); setIsMenuOpen(false); }}
                className={`${buttonBase} mt-3 flex h-11 w-full bg-[#161616] text-white hover:bg-[#2b2b2b]`}
              >
                Sign out
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </nav>
  );
}

function NavLink({ href, active, children }: { href: string; active: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`inline-flex h-11 items-center justify-center rounded-md px-3 text-sm leading-none transition-colors duration-[240ms] ease-[cubic-bezier(0.45,0.05,0.55,0.95)] hover:underline hover:underline-offset-4 focus-visible:outline-2 focus-visible:outline-[#0a0a0a] ${
        active ? "underline decoration-[#0a0a0a] underline-offset-4" : ""
      }`}
    >
      {children}
    </Link>
  );
}

/** A small dot: green when the Chrome extension is on this page, amber (a link to install it) when not. */
function ExtensionDot({ installed }: { installed: boolean }) {
  const dot = (
    <span className={`block size-2 rounded-full ${installed ? "bg-emerald-500" : "bg-amber-500"}`} />
  );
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
