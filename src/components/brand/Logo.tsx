// The JobWatch mark: the Lighthouse (drawn by scripts/brand/logos.mjs, files in
// public/brand). The beam turns, the lantern glows and the water swells inside
// the SVG itself, so it moves wherever it is shown.
//
// Two cuts: `logo.svg` keeps a hairline stroke at any size (for 48px and up);
// `logo-small.svg` drops the fine detail and scales its strokes (below that).

export function LogoMark({ size = 28, className = "" }: { size?: number; className?: string }) {
  return (
    // The SVG animates itself, which next/image would not change; it is 4 KB.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={size >= 48 ? "/brand/logo.svg" : "/brand/logo-small.svg"}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
      className={`shrink-0 select-none ${className}`}
    />
  );
}
