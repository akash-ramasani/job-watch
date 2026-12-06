import type { SVGProps } from "react";

/**
 * The JobWatch mark: a "J" with a signal dot, on the theme's accent. Colors
 * come from the theme (accent fill, on-accent stroke), so it follows dark mode.
 * Decorative by default; pass `title` when it stands alone as a link's only content.
 */
export function LogoMark({ size = 32, title, ...rest }: { size?: number; title?: string } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      <rect width="32" height="32" rx="8" fill="var(--color-accent)" />
      <path
        d="M18 8v10a5.5 5.5 0 0 1-11 0"
        fill="none"
        stroke="var(--color-on-accent)"
        strokeWidth="3.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24" cy="9" r="2.75" fill="var(--color-accent-muted)" />
    </svg>
  );
}
