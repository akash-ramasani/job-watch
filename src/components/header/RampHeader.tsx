"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { LogoMark } from "../brand/Logo";

// The site header, signed in and signed out: ramp.com's navbar, measured with
// REA and the browser's computed styles on 2026-12-06. Rules quoted from
// Ramp's stylesheet (its _0lPMIq_navbar CSS module) where they decide behaviour.
//
// Desktop (992px and up)
//   Fixed to the top, 62px. The bar is white at 50% over a 25px backdrop blur
//   with a 5% hairline below. Its content sits on Ramp's page container
//   (.ramp-container, index.css), so it lines up with the page below at every
//   width, as on ramp.com. Logo 20px tall, 16px before the first link.
//   Links: 14px regular, line-height 14px, 44px tall with 12px sides, all
//   in the primary ink. While the list is hovered or holds focus, every link
//   fades to the "hushed" ink (60%) except the one hovered, focused or current:
//     .desktopNavList:is(:hover,:focus-within) [trigger] { color: hushed }
//     ... [trigger]:is(:hover,:focus-visible,[aria-current=page]) { color: primary }
//   colour over .24s cubic-bezier(.45,.05,.55,.95). At rest nothing marks
//   the current page.
//   Buttons: 34.4px (12/16 padding, line-height 10.4px), 14px regular, 10px
//   corners (ours: corners by height, kit/tokens.ts radius). Light: white 5% with a 2px inner white glow, brand fill on hover.
//   Dark: #1a1919, 80% black on hover. Colours over .3s cubic-bezier(.4,0,.2,1).
//
// Mobile (below 992px)
//   Same bar: logo at 16px, a 40px menu button on black 5%, 6px corners. Its
//   lines are 18 x 1.5px, 5px apart; open, the outer two fade and the middle
//   one turns 45deg while a copy of it turns -90deg on top: an X, over .25s
//   ease-in-out. The menu is a white sheet from the bar to the bottom of the
//   window that fades in over .24s cubic-bezier(.45,.05,.55,.95) and stops the
//   page scrolling: 64px rows of 16px text, 16px sides, a 10% hairline under
//   each, a chevron on rows that open a submenu; large buttons at the bottom.
//
// Ramp's typeface is Lausanne (a licensed font); Inter stands in for it.

export interface HeaderLink {
  href: string;
  label: string;
}

const buttonBase =
  "items-center justify-center whitespace-nowrap rounded-[10px] px-4 py-3 text-sm leading-[10.4px] transition-colors duration-300 ease-[cubic-bezier(0.4,0,0.2,1)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1a1919]";
const buttonVariants = {
  light: "bg-white/5 shadow-[inset_0_0_2px_0_rgba(255,255,255,0.6)] hover:bg-neutral-900 hover:text-white",
  dark: "bg-[#1a1919] text-white hover:bg-[rgba(26,25,25,0.8)]",
  brand: "bg-neutral-900 text-white hover:bg-neutral-700",
  // ramp.com's "See a demo" (its stylesheet, 2026-12-07): solar #e4f222, solarLight #f5ff78 on hover, ink #0c0a08,
  // over .3s cubic-bezier(.4,0,.2,1). Only the fill lightens: no dark flood, no colour swap.
  solar: "bg-[#e4f222] text-[#0c0a08] hover:bg-[#f5ff78]",
} as const;
type Variant = keyof typeof buttonVariants;

/** A header button (desktop only): a link with `href`, else a button. */
export function HeaderButton({
  href,
  onClick,
  variant = "light",
  className = "",
  title,
  children,
}: {
  href?: string;
  onClick?: () => void;
  variant?: Variant;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const cls = `${buttonBase} ${buttonVariants[variant]} hidden min-[992px]:inline-flex ${className}`;
  return href ? (
    <Link href={href} title={title} className={cls}>{children}</Link>
  ) : (
    <button type="button" onClick={onClick} title={title} className={cls}>{children}</button>
  );
}

/** A large button at the bottom of the phone menu. */
export interface MenuButton {
  label: string;
  href?: string;
  onClick?: () => void;
  variant: "dark" | "brand" | "light" | "solar";
}

const menuButtonVariants = {
  dark: "bg-[#1a1919] text-white",
  brand: "bg-neutral-900 text-white",
  light: "bg-[rgba(26,25,25,0.05)] text-[#1a1919]",
  solar: "bg-[#e4f222] text-[#0c0a08] active:bg-[#f5ff78]",
} as const;

export default function RampHeader({
  links,
  actions,
  menuButtons = [],
  homeHref = "/",
  activeHref,
}: {
  links: HeaderLink[];
  /** The desktop right side. */
  actions?: ReactNode;
  /** The phone menu's buttons, in pairs; an odd last one spans the row. */
  menuButtons?: MenuButton[];
  homeHref?: string;
  /** The current page: its link stays dark while the list fades. */
  activeHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Close on navigation and when the window grows past the phone layout.
  // (Setting state on these outside events is the point here.)
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 992px)");
    const onChange = () => { if (mq.matches) setOpen(false); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  // The page does not scroll under the open menu.
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [open]);

  // On the home page (dashboard or landing) the hero runs under the header. While the page
  // rests at the top, the bar has no fill, blur or line at all, so the hero's colour flows
  // straight through it; it gets its glass back as soon as the page scrolls.
  const [atTop, setAtTop] = useState(true);
  useEffect(() => {
    const onScroll = () => setAtTop(window.scrollY < 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const clear = pathname === "/" && atTop && !open;

  const close = () => setOpen(false);

  return (
    <>
      {/* The bar is fixed; this keeps its 62px in the page flow. */}
      <div aria-hidden className="h-[62px]" />
      <header className={`rh fixed inset-x-0 top-0 z-[60] h-[62px] font-ramp text-[#1a1919]`}>
        <div
          className={`absolute inset-0 border-b transition-[background-color,border-color,backdrop-filter] duration-200 ${
            open ? "border-[rgba(26,25,25,0.05)] bg-white backdrop-blur-[25px]" : clear ? "border-transparent bg-transparent" : "border-[rgba(26,25,25,0.05)] bg-white/75 backdrop-blur-[25px]"
          }`}
        />
        <div className="relative ramp-container ramp-container--header flex size-full items-center">
          <Link
            href={homeHref}
            aria-label="JobWatch home"
            className="flex h-5 shrink-0 items-center gap-1 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1a1919]"
          >
            <LogoMark size={30} className="-my-1.5" />
            <span className="text-[19px] font-medium leading-none tracking-[-0.02em]">JobWatch</span>
          </Link>

          {links.length > 0 && (
            <nav aria-label="Main" className="ml-4 hidden min-[992px]:block">
              <ul className="rh-list flex items-center">
                {links.map((l) => (
                  <li key={l.href} className="shrink-0 list-none">
                    <Link
                      href={l.href}
                      aria-current={activeHref === l.href ? "page" : undefined}
                      className="rh-trigger inline-flex h-11 w-max items-center justify-center rounded-xl px-3 text-sm leading-[14px] focus:outline-none focus-visible:outline-2 focus-visible:outline-[#1a1919]"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}

          <div className="ml-auto flex items-center gap-4">
            {actions}
            <button
              type="button"
              aria-label="Toggle navigation menu"
              aria-expanded={open}
              data-state={open ? "open" : "closed"}
              onClick={() => setOpen((v) => !v)}
              className="rh-burger relative flex size-10 items-center justify-center rounded-xl bg-[rgba(26,25,25,0.05)] p-0 min-[992px]:hidden"
            >
              <span aria-hidden className="rh-line rh-line1" />
              <span aria-hidden className="rh-line rh-line2" />
              <span aria-hidden className="rh-line rh-line3" />
            </button>
          </div>
        </div>
      </header>

      {/* The phone menu: a white sheet from the bar down. */}
      <div
        id="rh-menu"
        aria-hidden={!open}
        inert={!open}
        className={`rh-sheet fixed inset-x-0 bottom-0 top-[62px] z-[55] flex flex-col bg-white px-4 pb-6 font-ramp text-[#1a1919] min-[992px]:hidden ${
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        }`}
      >
        <nav aria-label="Main" className="flex-1 overflow-y-auto">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={close}
              aria-current={activeHref === l.href ? "page" : undefined}
              className="flex h-16 w-full items-center justify-between border-b border-[rgba(26,25,25,0.1)] text-base leading-6 no-underline outline-none focus-visible:bg-[rgba(26,25,25,0.03)]"
            >
              {l.label}
            </Link>
          ))}
        </nav>
        {menuButtons.length > 0 && (
          <div className="grid grid-cols-2 gap-4 pt-4">
            {menuButtons.map((b, i) => {
              const span = i === menuButtons.length - 1 && menuButtons.length % 2 === 1 ? "col-span-2" : "";
              const cls = `flex h-[51px] items-center justify-center rounded-xl text-[15px] leading-none ${menuButtonVariants[b.variant]} ${span}`;
              return b.href ? (
                <Link key={b.label} href={b.href} onClick={close} className={cls}>{b.label}</Link>
              ) : (
                <button key={b.label} type="button" onClick={() => { b.onClick?.(); close(); }} className={cls}>{b.label}</button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

/** A row in the phone menu that opens a submenu shows Ramp's chevron. */
export function MenuChevron() {
  return <ChevronRight aria-hidden className="size-5" strokeWidth={1.75} />;
}
