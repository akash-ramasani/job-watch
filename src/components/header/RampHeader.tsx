"use client";

import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { Menu, X } from "lucide-react";

// The one site header, signed in and signed out, after ramp.com's (measured
// 2026-12-06 in a headless browser):
//
//   62px tall, white at 50% over a 25px backdrop blur, a 5% hairline below;
//   16px side padding, 32 on tablets, 64 on wide screens.
//   Links: 14px regular, 44px hit area, 12px side padding, no gap between
//   them, no icons, no underline. Hovering the row fades every link but the
//   one under the pointer (colour over 240ms), so moving along it reads as a
//   spotlight. Nothing marks the current page.
//   Buttons: 34px tall, 12/16 padding, 14px regular, 6px corners. The light
//   one fills with the brand colour on hover; the dark one lightens to 80%.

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
}: {
  links: HeaderLink[];
  /** The right side: buttons and the like. */
  actions?: ReactNode;
  /** What the phone menu holds below the links (sign out, profile …). Without it, phones get no menu button. */
  mobileMenu?: (close: () => void) => ReactNode;
  homeHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <header className={`sticky top-0 z-50 w-full font-ramp ${INK}`}>
      <div className="h-[62px] border-b border-[rgba(33,33,33,0.05)] bg-white/50 backdrop-blur-[25px] transition-colors duration-100">
        <div className="relative mx-auto flex size-full max-w-screen-2xl items-center px-4 md:px-8 lg:px-6 xl:px-16">
          <Link href={homeHref} aria-label="JobWatch home" className="flex shrink-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0a0a0a]">
            <span aria-hidden className="flex size-[22px] items-center justify-center rounded-[5px] bg-indigo-600 text-[13px] font-medium leading-none text-white">J</span>
            <span className="text-[19px] font-medium leading-none tracking-[-0.02em]">JobWatch</span>
          </Link>

          {links.length > 0 && (
            <nav aria-label="Main" className="group/nav ml-7 hidden items-center md:flex">
              {links.map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  className="inline-flex h-11 items-center justify-center rounded-md px-3 text-sm leading-none transition-colors duration-[240ms] ease-[cubic-bezier(0.45,0.05,0.55,0.95)] group-hover/nav:text-[rgba(10,10,10,0.45)] hover:!text-[#0a0a0a] focus-visible:outline-2 focus-visible:outline-[#0a0a0a]"
                >
                  {l.label}
                </Link>
              ))}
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
