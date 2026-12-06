"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import {
  Briefcase,
  ClipboardCheck,
  History,
  LayoutDashboard,
  LogOut,
  Monitor,
  Moon,
  Rss,
  Sun,
  UserRound,
  Users,
} from "lucide-react";
import { TopNav, TopNavHeading, TopNavItem } from "@astryxdesign/core/TopNav";
import {
  DropdownMenu,
  DropdownMenuDivider,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@astryxdesign/core/DropdownMenu";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { useToast } from "./Toast/ToastProvider";
import { ADMIN_UID } from "../lib/constants";
import { useColorMode, type ColorMode } from "../contexts/ColorModeContext";
import { LogoMark } from "./brand/Logo";
import UserAvatar from "./UserAvatar";
import type { AuthUser, UserMeta } from "../types";

const EXTENSION_URL = "https://github.com/akash-ramasani/job-watch";

interface TopBarProps {
  user: AuthUser;
  userMeta: UserMeta | null;
  onLogout: () => void;
  /** The JobWatch Chrome extension is present on this page. */
  extInstalled: boolean;
}

interface NavEntry {
  href: string;
  label: string;
  icon: ReactNode;
  adminOnly?: boolean;
}

const NAV: NavEntry[] = [
  { href: "/", label: "Dashboard", icon: <LayoutDashboard size={20} aria-hidden /> },
  { href: "/feeds", label: "Feeds", icon: <Rss size={20} aria-hidden />, adminOnly: true },
  { href: "/users", label: "Users", icon: <Users size={20} aria-hidden />, adminOnly: true },
  { href: "/jobs", label: "Jobs", icon: <Briefcase size={20} aria-hidden /> },
  { href: "/applications", label: "Applications", icon: <ClipboardCheck size={20} aria-hidden /> },
  { href: "/history", label: "History", icon: <History size={20} aria-hidden />, adminOnly: true },
];

const COLOR_MODES: { value: ColorMode; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System", icon: <Monitor size={16} aria-hidden /> },
  { value: "light", label: "Light", icon: <Sun size={16} aria-hidden /> },
  { value: "dark", label: "Dark", icon: <Moon size={16} aria-hidden /> },
];

/**
 * The signed-in app bar: brand, the destinations, the extension status and
 * the account menu. Rendered in AppShell's topNav slot, which turns the
 * destinations into a drawer behind a menu button on narrow screens.
 */
export default function TopBar({ user, userMeta, onLogout, extInstalled }: TopBarProps) {
  const pathname = usePathname();
  const { showToast } = useToast();
  const { mode, setMode } = useColorMode();
  const isAdmin = user.uid === ADMIN_UID;

  const handleLogoutClick = () => {
    onLogout();
    showToast("Signed out", "success");
  };

  const items = NAV.filter((n) => !n.adminOnly || isAdmin).map((n) => (
    <TopNavItem key={n.href} href={n.href} label={n.label} icon={n.icon} isSelected={n.href === "/" ? pathname === "/" : pathname.startsWith(n.href)} />
  ));

  const extensionStatus = extInstalled ? (
    <StatusDot variant="success" label="JobWatch extension is connected" tooltip="JobWatch extension is connected" />
  ) : (
    <Link
      href={EXTENSION_URL}
      target="_blank"
      rel="noopener noreferrer"
      label="Install the JobWatch extension to use Auto Apply"
      tooltip="Install the JobWatch extension to use Auto Apply"
    >
      <StatusDot variant="warning" label="JobWatch extension not installed" />
    </Link>
  );

  const accountMenu = (
    <DropdownMenu
      placement="below"
      alignment="end"
      menuWidth={220}
      renderTrigger={(trigger) => (
        <UserAvatar
          {...trigger}
          uid={user.uid}
          avatarUrl={userMeta?.avatarUrl}
          name={userMeta?.fullName}
          email={user.email}
          alt="Account menu"
          size="sm"
        />
      )}
    >
      <DropdownMenuItem href="/profile" label="Profile" icon={<UserRound size={16} aria-hidden />} />
      <DropdownMenuDivider />
      <DropdownMenuGroup title="Appearance">
        <DropdownMenuRadioGroup label="Color mode" value={mode} onChange={(v) => setMode(v as ColorMode)}>
          {COLOR_MODES.map((m) => (
            <DropdownMenuRadioItem key={m.value} value={m.value} label={m.label} icon={m.icon} />
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuGroup>
      <DropdownMenuDivider />
      <DropdownMenuItem label="Sign out" icon={<LogOut size={16} aria-hidden />} onClick={handleLogoutClick} />
    </DropdownMenu>
  );

  return (
    <TopNav
      label="Main"
      heading={<TopNavHeading logo={<LogoMark size={28} />} heading="JobWatch" headingHref="/" />}
      startContent={items}
      endContent={
        <HStack gap={4} align="center">
          {extensionStatus}
          {accountMenu}
        </HStack>
      }
    />
  );
}
