"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, ChevronDown, LogOut, Settings, User } from "lucide-react";
import { HeaderButton } from "./SiteHeader";

// The account menu at the right of the signed-in header (the owner, 2026-12-12): the black pill that was the
// "Profile" link now opens Profile, Settings and Log out. Drawn as the site's dropdown lists are (kit/Dropdown.tsx):
// a square panel in the page colour with a hairline, 4px of padding, rows that tint under the pointer, and a tick
// on the page that is open; in the header's own colours.
//
// Written by hand, without Headless UI: the header is part of every page, the landing page and the sign-in form
// included, and that library is kept out of them (see the note in kit/index.ts). The keyboard works as a menu's
// does: Down or Up from the pill opens it, the arrows, Home and End move through the rows, Escape closes it and
// gives the pill the keyboard back, Tab leaves and closes it. A click outside or a scroll of the page closes it.

// Each row's icon moves under the pointer or the keyboard (src/index.css, "Icon motion on buttons"): the person lifts,
// the gear turns, Log out's arrow steps out to the right.
const ITEMS = [
  { href: "/profile", label: "Profile", Icon: User, motion: "profile" },
  { href: "/settings", label: "Settings", Icon: Settings, motion: "settings" },
] as const;

const rowBase =
  "flex w-full cursor-default items-center gap-2.5 px-2.5 py-2 text-left text-sm text-hd-fg outline-none select-none";
const rowCls = `${rowBase} hover:bg-hd-fg/5 focus-visible:bg-hd-fg/5`;
// Log out tints a slight red under the pointer (the owner, 2026-12-13).
const logoutCls = `${rowBase} hover:bg-red-500/10 focus-visible:bg-red-500/10`;

export default function AccountMenu({ name, email, onLogout }: { name?: string; email?: string; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  // Where the keyboard goes when the menu opens: its first row, its last, or nowhere (opened by the pointer).
  const focusOnOpen = useRef<"first" | "last" | null>(null);

  const rows = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return undefined;
    const list = rows();
    if (focusOnOpen.current) list[focusOnOpen.current === "first" ? 0 : list.length - 1]?.focus();
    focusOnOpen.current = null;
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    // It closes when the page is scrolled (the owner, 2026-12-12): the header changes shape as the page moves, and
    // a list left hanging from it over the page reads as part of the page.
    const onScroll = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("scroll", onScroll); };
  }, [open]);

  const close = (returnFocus = false) => { setOpen(false); if (returnFocus) triggerRef.current?.focus(); };

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      focusOnOpen.current = e.key === "ArrowDown" ? "first" : "last";
      setOpen(true);
    } else if (e.key === "Escape" && open) close(true);
  };
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = rows(), at = list.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { e.preventDefault(); list[(i + list.length) % list.length]?.focus(); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at < 0 ? list.length - 1 : at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(list.length - 1);
    else if (e.key === "Escape") { e.preventDefault(); close(true); }
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative">
      <HeaderButton
        variant="pill"
        onClick={() => setOpen((v) => !v)}
        buttonProps={{ ref: triggerRef, "aria-haspopup": "menu", "aria-expanded": open, "aria-controls": open ? menuId : undefined, onKeyDown: onTriggerKey }}
      >
        Account
        <ChevronDown aria-hidden className={`size-3.5 transition-transform duration-200 ease-out ${open ? "rotate-180" : ""}`} />
      </HeaderButton>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKey}
          className="absolute right-0 top-full z-10 mt-2 w-60 border border-hd-fg/10 bg-hd-bg p-1 shadow-lg transition-[opacity,translate,scale] duration-200 ease-out starting:-translate-y-1 starting:opacity-0"
        >
          {(name || email) && (
            <>
              <div className="px-2.5 py-2">
                {name && <p className="truncate text-sm font-medium text-hd-fg">{name}</p>}
                {email && <p className="truncate text-xs text-hd-muted">{email}</p>}
              </div>
              <div aria-hidden className="my-1 h-px bg-hd-fg/10" />
            </>
          )}
          {ITEMS.map(({ href, label, Icon, motion }) => {
            const current = pathname === href;
            return (
              <Link key={href} href={href} role="menuitem" aria-current={current ? "page" : undefined} onClick={() => close()} data-icon-motion={motion} className={rowCls}>
                <Icon aria-hidden className="motion-icon size-4 shrink-0 text-hd-fg/60" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {current && <Check aria-hidden className="size-4 shrink-0" />}
              </Link>
            );
          })}
          <div aria-hidden className="my-1 h-px bg-hd-fg/10" />
          <button type="button" role="menuitem" onClick={() => { close(); onLogout(); }} data-icon-motion="logout" className={logoutCls}>
            <LogOut aria-hidden className="motion-icon size-4 shrink-0 text-hd-fg/60" />
            <span className="min-w-0 flex-1 truncate">Log out</span>
          </button>
        </div>
      )}
    </div>
  );
}
