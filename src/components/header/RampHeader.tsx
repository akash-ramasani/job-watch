"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { Menu, X } from "lucide-react";

// The one site header, signed in and signed out.
//
// Look after ramp.com's header (measured 2026-12-06): 62px tall, white at 50%
// over a 25px blur, a 5% hairline below; 16/32/64px side padding; 14px regular
// text; 34px buttons with 6px corners (the light one fills with the brand
// colour on hover, the dark one lightens to 80%).
//
// Behaviour after runnsmart.com's SiteNav (inspected 2026-12-06): it scrolls
// away with the page rather than staying pinned; links are grey (#6b6b6b) and
// darken to #0d0d0d on hover over 150ms, 32px apart; the current page's link
// is dark and medium weight.

export interface HeaderLink {
  href: string;
  label: string;
}

const INK = "text-[#0a0a0a]";
const buttonBase =
  "items-center justify-center whitespace-nowrap rounded-md px-4 py-3 text-sm leading-[.8rem] transition-colors duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a0a0a]";
const buttonVariants = {
  light: "bg-white/50 shadow-[inset_0_0_2px_0_rgba(255,255,255,0.6)] hover:bg-indigo-600 hover:text-white",
  dark: "bg-[#161616] text-white hover:bg-[rgba(33,33,33,0.8)]",
} as const;

/** A header button: a link with `href`, else a button. Shown from md up unless `always`. */
export function HeaderButton({
  href,
  onClick,
  variant = "light",
  always = false,
  className = "",
  title,
  children,
}: {
  href?: string;
  onClick?: () => void;
  variant?: keyof typeof buttonVariants;
  always?: boolean;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const cls = `${buttonBase} ${buttonVariants[variant]} ${always ? "inline-flex" : "hidden md:inline-flex"} ${className}`;
  return href ? (
    <Link href={href} title={title} className={cls}>{children}</Link>
  ) : (
    <button type="button" onClick={onClick} title={title} className={cls}>{children}</button>
  );
}

export default function RampHeader({
  links,
  actions,
  mobileMenu,
  homeHref = "/",
  activeHref,
}: {
  links: HeaderLink[];
  /** The right side: buttons and the like. */
  actions?: ReactNode;
  /** What the phone menu holds below the links (sign out, profile …). Without it, phones get no menu button. */
  mobileMenu?: (close: () => void) => ReactNode;
  homeHref?: string;
  /** The page or section that is current: its link shows dark and medium. */
  activeHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <header className={`relative z-50 w-full font-ramp ${INK}`}>
      <div className="h-[62px] border-b border-[rgba(33,33,33,0.05)] bg-white/50 backdrop-blur-[25px] transition-colors duration-100">
        <div className="relative mx-auto flex size-full max-w-screen-2xl items-center px-4 md:px-8 lg:px-6 xl:px-16">
          <Link href={homeHref} aria-label="JobWatch home" className="flex shrink-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0a0a0a]">
            <span aria-hidden className="flex size-[22px] items-center justify-center rounded-[5px] bg-indigo-600 text-[13px] font-medium leading-none text-white">J</span>
            <span className="text-[19px] font-medium leading-none tracking-[-0.02em]">JobWatch</span>
          </Link>

          {links.length > 0 && (
            <nav aria-label="Main" className="ml-10 hidden items-center gap-8 text-sm md:flex">
              {links.map((l) => {
                const active = activeHref === l.href;
                return (
                  <Link
                    key={l.href}
                    href={l.href}
                    aria-current={active ? "page" : undefined}
                    className={`rounded-sm transition-colors duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0a0a0a] ${
                      active ? "font-medium text-[#0d0d0d]" : "text-[#6b6b6b] hover:text-[#0d0d0d]"
                    }`}
                  >
                    {l.label}
                  </Link>
                );
              })}
            </nav>
          )}

          <div className="ml-auto flex items-center gap-4">
            {actions}
            {mobileMenu && (
              <button
                type="button"
                className="inline-flex size-11 items-center justify-center rounded-md md:hidden"
                onClick={() => setOpen((v) => !v)}
                aria-label={open ? "Close menu" : "Open menu"}
                aria-expanded={open}
              >
                {open ? <X className="size-5" aria-hidden /> : <Menu className="size-5" aria-hidden />}
              </button>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {open && mobileMenu && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.4, 0, 0.2, 1] }}
            className="overflow-hidden border-b border-[rgba(33,33,33,0.05)] bg-white md:hidden"
          >
            <div className="flex flex-col px-4 py-3">
              {links.map((l) => (
                <Link key={l.href} href={l.href} onClick={close} className="flex h-11 items-center rounded-md px-3 text-base hover:bg-[rgba(33,33,33,0.03)]">
                  {l.label}
                </Link>
              ))}
              {mobileMenu(close)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

export const mobileMenuLinkCls = "flex h-11 items-center rounded-md px-3 text-base hover:bg-[rgba(33,33,33,0.03)]";
export const mobileMenuButtonCls = `${buttonBase} ${buttonVariants.dark} mt-3 flex h-11 w-full`;
