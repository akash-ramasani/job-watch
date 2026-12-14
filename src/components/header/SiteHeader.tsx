"use client";

import { createContext, useContext, useEffect, useState, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";

// The site header, signed in and signed out: v0-optimus-delta.vercel.app's navigation, copied from its own component
// source and measured in the browser on 2026-12-07 (computed styles at the top of the page and scrolled).
//
// At the top: fixed to the edges, no fill, 80px tall, content up to 1400px wide with 24px sides (32px from 1024px).
// Past 20px of scroll: the bar lifts 16px off the top and sides and becomes a floating panel up to 1200px wide,
// 56px tall: the background at 80% over a 24px blur, a 10% hairline, 16px corners, shadow-lg. Everything moves over
// .5s cubic-bezier(.4,0,.2,1).
//   Wordmark: Instrument Sans 24px (20px scrolled), regular, tracking -0.025em; then "TM" in JetBrains Mono 12px
//   (10px scrolled), muted, 4px (2px) lower. Links: 14px at 70% ink, full ink on hover with a 1px underline that
//   grows from the left over .3s; 48px apart. Right: a 70% text link (14px, 12px scrolled) and a black pill, 32px tall,
//   14px medium with 24px sides (12px with 16px scrolled), 90% black on hover.
// Phones (below 768px): a 24px menu icon (Menu / X) in 8px of padding. The menu covers the window in the background
// colour, fading over .5s: the links in 48px type, 32px apart, centred down the page, each rising 16px into place
// 75ms after the one before; then, after a 10% hairline, two 56px pills side by side (outline, black), 300ms in.
// The current page (an addition: the reference links to sections) keeps full ink and its underline.
// Colours (src/index.css): --color-hd-fg, --color-hd-bg, --color-hd-muted, the reference's own values.

export interface HeaderLink {
  href: string;
  label: string;
}

/** A pill at the bottom of the phone menu: "outline" (first) or "solid". */
export interface MenuButton {
  label: string;
  href?: string;
  onClick?: () => void;
  variant: "outline" | "solid";
  /** A slight red under the pointer (Log out). */
  danger?: boolean;
  /** Shown in place of the label on the narrowest phones (under 360px), where three labelled pills do not fit. */
  icon?: ReactNode;
}

// From which width the bar shows its links and actions; below it, the menu icon and the full-window menu. "md"
// (768px) is the reference's. A bar with many links takes "lg" (1024px): the admin's six, with the wordmark and the
// account pill, are about 915px of content, and at 768px they ran into the wordmark and pushed the pill off the
// bar (the owner, 2026-12-12).
const DESKTOP = {
  md: { flex: "md:flex", hidden: "md:hidden", query: "(min-width: 768px)", gap: "gap-12" },
  lg: { flex: "lg:flex", hidden: "lg:hidden", query: "(min-width: 1024px)", gap: "gap-8 xl:gap-12" },
} as const;

// The bar's change of shape on scroll is a slow glide, 1s since 2026-12-13 (the owner; the 280ms version of the site-wide
// motion rules snapped; this one is the exception to them). Slower to settle than the reference's .5s ease
// (cubic-bezier(.4,0,.2,1)): a long, soft deceleration, so the bar glides between its two shapes instead of snapping
// (2026-12-07). The phone menu follows the site's rules: it opens over 280ms and closes over 200ms.
const EASE = "duration-1000 ease-[cubic-bezier(0.22,1,0.36,1)]";
// Back to rest: the same glide, but the hairline and the shadow gone in 350ms (border-width after them, at once).
const REST_T = "[transition:all_1000ms_cubic-bezier(0.22,1,0.36,1),border-color_350ms_cubic-bezier(0.33,1,0.68,1),box-shadow_350ms_cubic-bezier(0.33,1,0.68,1),border-width_0ms_linear_350ms]";
const ScrolledContext = createContext(false);

/** The right side's actions (desktop only): "text" is the "Sign in" link, "pill" the black "Start creating" button. */
export function HeaderButton({
  href,
  onClick,
  variant = "text",
  className = "",
  title,
  buttonProps,
  children,
}: {
  href?: string;
  onClick?: () => void;
  variant?: "text" | "pill";
  className?: string;
  title?: string;
  /** For a button that opens something (the account menu): its ref, aria-expanded, key handling. */
  buttonProps?: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> };
  children: ReactNode;
}) {
  const scrolled = useContext(ScrolledContext);
  const cls =
    variant === "pill"
      ? `inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-hd-fg font-medium text-hd-bg outline-none transition-all ${EASE} hover:bg-hd-fg/90 focus-visible:ring-[3px] focus-visible:ring-hd-fg/50 h-8 ${scrolled ? "px-4 text-xs" : "px-6 text-sm"} ${className}`
      : `text-hd-fg/70 outline-none transition-all ${EASE} hover:text-hd-fg focus-visible:text-hd-fg focus-visible:underline ${scrolled ? "text-xs" : "text-sm"} ${className}`;
  return href ? (
    <Link href={href} title={title} className={cls}>{children}</Link>
  ) : (
    <button type="button" onClick={onClick} title={title} {...buttonProps} className={cls}>{children}</button>
  );
}

export default function SiteHeader({
  links,
  actions,
  menuButtons = [],
  homeHref = "/",
  activeHref,
  flush = false,
  desktopFrom = "md",
}: {
  links: HeaderLink[];
  /** The desktop right side: HeaderButtons (and anything else small). */
  actions?: ReactNode;
  /** The phone menu's two pills: outline, then solid. */
  menuButtons?: MenuButton[];
  homeHref?: string;
  /** The current page: its link keeps full ink and its underline. */
  activeHref?: string;
  /** The page runs under the bar (the landing page's full-screen hero): no 80px spacer. */
  flush?: boolean;
  /** The width from which the links and actions are in the bar (see DESKTOP). */
  desktopFrom?: keyof typeof DESKTOP;
}) {
  const at = DESKTOP[desktopFrom];
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  // Floats past 20px of scroll (as the reference) and settles back only near the very top, read once a frame: a slow
  // scroll around the line cannot make it flicker between the two shapes.
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const y = window.scrollY;
      setScrolled((was) => (was ? y > 8 : y > 20));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, []);
  // Close on navigation and when the window grows past the phone layout.
  // (Setting state on these outside events is the point here.)
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    const mq = window.matchMedia(at.query);
    const onChange = () => { if (mq.matches) setOpen(false); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [at.query]);
  // The page does not scroll under the open menu; Escape closes it.
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <ScrolledContext.Provider value={scrolled}>
      {/* The bar is fixed; this keeps its 80px in the page flow. */}
      {!flush && <div aria-hidden className="h-[calc(5rem+env(safe-area-inset-top))]" />}
      <header className={`fixed z-[60] font-header text-hd-fg transition-all ${EASE} ${scrolled ? "top-[calc(1rem+env(safe-area-inset-top))] left-4 right-4" : "top-0 left-0 right-0 pt-[env(safe-area-inset-top)]"}`}>
        <nav
          aria-label="Main"
          // Floating: a hairline, a shadow and a tinted glass, all arriving over the 1s glide. Going back to rest (the
          // owner, 2026-12-13): the hairline and the shadow fade out in the first 350ms, while the bar is still widening,
          // so no line is left by the time it reaches full width; the line's width drops to 0 only once it is
          // invisible. Everything else keeps the 1s glide. Corners in px: the site's rounded-2xl is 4px.
          className={`mx-auto will-change-[max-width,background-color] ${
            scrolled || open
              ? `transition-all ${EASE} max-w-[1200px] rounded-[16px] border border-hd-fg/10 bg-hd-bg/80 shadow-lg backdrop-blur-xl`
              : `${REST_T} max-w-[1400px] rounded-[0px] border-0 border-transparent bg-transparent shadow-none backdrop-blur-none`
          }`}
        >
          <div className={`flex items-center justify-between px-6 transition-all ${EASE} lg:px-8 ${scrolled ? "h-14" : "h-20"}`}>
            <Link href={homeHref} aria-label="JobWatch home" className="group flex shrink-0 items-center gap-2 outline-none focus-visible:underline">
              <span className={`tracking-tight transition-all ${EASE} ${scrolled ? "text-xl" : "text-2xl"}`}>JobWatch</span>
              <span aria-hidden className={`font-header-mono text-hd-muted transition-all ${EASE} ${scrolled ? "mt-0.5 text-[10px]" : "mt-1 text-xs"}`}>TM</span>
            </Link>

            {links.length > 0 && (
              <div className={`hidden items-center ${at.gap} ${at.flex}`}>
                {links.map((l) => {
                  const current = activeHref === l.href;
                  return (
                    <Link
                      key={l.href}
                      href={l.href}
                      aria-current={current ? "page" : undefined}
                      className={`group relative text-sm outline-none transition-colors duration-120 ease-out hover:text-hd-fg focus-visible:text-hd-fg ${current ? "text-hd-fg" : "text-hd-fg/70"}`}
                    >
                      {l.label}
                      {/* The underline draws from the left by scaling (a transform), not by growing its width. */}
                      <span aria-hidden className={`absolute -bottom-1 left-0 h-px w-full origin-left bg-hd-fg transition-transform duration-200 ease-out group-hover:scale-x-100 group-focus-visible:scale-x-100 ${current ? "scale-x-100" : "scale-x-0"}`} />
                    </Link>
                  );
                })}
              </div>
            )}

            <div className={`hidden shrink-0 items-center gap-4 ${at.flex}`}>{actions}</div>

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              data-icon-motion="press"
              aria-label="Toggle menu"
              aria-expanded={open}
              aria-controls="site-menu"
              className={`p-2 ${at.hidden}`}
            >
              {open ? <X className="motion-icon h-6 w-6" /> : <Menu className="motion-icon h-6 w-6" />}
            </button>
          </div>
        </nav>
      </header>

      {/* Phones: the menu covers the window. Hidden (not only see-through) while closed: iPhone Safari paints the strip
          under the status bar with the colour of a full-window fixed layer, even an invisible one (2026-12-09). */}
      <div
        id="site-menu"
        aria-hidden={!open}
        inert={!open}
        className={`fixed inset-0 z-[55] bg-hd-bg font-header text-hd-fg transition-[opacity,visibility] ease-out ${open ? "duration-280" : "duration-200"} ${at.hidden} ${open ? "visible pointer-events-auto opacity-100" : "invisible pointer-events-none opacity-0"}`}
      >
        <div className="flex h-full flex-col px-8 pb-8 pt-[calc(7rem+env(safe-area-inset-top))]">
          <div className="flex flex-1 flex-col justify-center gap-8">
            {links.map((l, i) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={close}
                aria-current={activeHref === l.href ? "page" : undefined}
                // 40px under 360px: at 48px "Applications" ran past the right edge of a 320px phone.
                // Each link fades and rises in after the one before (40ms apart); its hover colour answers at once.
                className={`text-5xl text-hd-fg [transition-property:opacity,translate,color] ease-out max-[360px]:text-[2.5rem] hover:text-hd-muted ${open ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"}`}
                style={{ transitionDuration: open ? "280ms, 280ms, 120ms" : "200ms, 200ms, 120ms", transitionDelay: open ? `${i * 40}ms, ${i * 40}ms, 0ms` : "0ms" }}
              >
                {l.label}
              </Link>
            ))}
          </div>
          {menuButtons.length > 0 && (
            <div
              className={`flex gap-4 border-t border-hd-fg/10 pt-8 transition-[opacity,translate,scale] ease-out ${open ? "translate-y-0 opacity-100 duration-280" : "translate-y-4 opacity-0 duration-200"}`}
              style={{ transitionDelay: open ? "160ms" : "0ms" }}
            >
              {menuButtons.map((b) => {
                const cls = `inline-flex h-14 flex-1 items-center justify-center whitespace-nowrap rounded-full text-base font-medium outline-none transition-colors duration-120 ease-out focus-visible:ring-[3px] focus-visible:ring-hd-fg/50 ${
                  b.variant === "solid" ? "bg-hd-fg text-hd-bg hover:bg-hd-fg/90" : `border border-hd-fg/10 bg-hd-bg shadow-xs ${b.danger ? "hover:bg-red-500/10" : "hover:bg-hd-fg/5"}`
                }`;
                // Under 360px three labelled pills are a squeeze ("Log out", "Settings", "Profile" at 320px): each
                // shows its icon there, the one the account menu uses, and keeps its name for screen readers.
                const inner = b.icon ? (
                  <>
                    <span aria-hidden className="hidden max-[360px]:inline-flex"><span className="motion-icon">{b.icon}</span></span>
                    <span className="max-[360px]:sr-only">{b.label}</span>
                  </>
                ) : b.label;
                return b.href ? (
                  <Link key={b.label} href={b.href} onClick={close} title={b.label} data-icon-motion="press" className={cls}>{inner}</Link>
                ) : (
                  <button key={b.label} type="button" onClick={() => { b.onClick?.(); close(); }} title={b.label} data-icon-motion="press" className={cls}>{inner}</button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ScrolledContext.Provider>
  );
}
