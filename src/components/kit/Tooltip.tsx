import { useId, type ReactNode } from "react";
import { cn } from "./tokens";

// A small ink label that opens under (or above) what it describes, on hover and on keyboard focus. CSS only, so it
// works in the header on every page, the landing page included (no Headless UI there). Motion follows the site's
// rules (src/index.css): it fades in and settles 4px over 200ms, ease-out, and leaves quicker, over 150ms; with
// reduced motion it only fades. The trigger should be focusable (a link, a button, or tabIndex 0): the label is
// tied to it with aria-describedby, which `children` receives as a render prop.
export function Tooltip({
  content,
  children,
  side = "bottom",
  align = "center",
  className,
}: {
  content: ReactNode;
  /** The trigger, given the id to put in its aria-describedby. */
  children: (describedBy: string) => ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const id = useId();
  return (
    <span className="group/tip relative inline-flex">
      {children(id)}
      <span
        id={id}
        role="tooltip"
        className={cn(
          "pointer-events-none absolute z-[70] w-max max-w-64 rounded-sm bg-gray-900 px-3 py-2 text-left text-xs leading-5 text-page shadow-lg",
          "opacity-0 transition-[opacity,translate] duration-150 ease-out",
          "group-hover/tip:opacity-100 group-hover/tip:translate-y-0 group-hover/tip:duration-200",
          "group-focus-within/tip:opacity-100 group-focus-within/tip:translate-y-0 group-focus-within/tip:duration-200",
          side === "bottom" ? "top-full mt-2 -translate-y-1" : "bottom-full mb-2 translate-y-1",
          align === "center" && "left-1/2 -translate-x-1/2",
          align === "start" && "left-0",
          align === "end" && "right-0",
          className,
        )}
      >
        {content}
      </span>
    </span>
  );
}
