"use client";

import type { ReactNode, RefObject } from "react";
import { Dialog, DialogBackdrop, DialogPanel, DialogTitle, Description } from "@headlessui/react";
import { X } from "lucide-react";
import { IconButton } from "./IconButton";
import { cardDescriptionCls, cardFooterCls, cardTitleCls, cn } from "./tokens";

// The one dialog: a dimmed, softly blurred page and a panel in the page colour with a hairline ring; the title and
// a muted line, the body, and the actions on the card's tinted strip. It opens over 280ms and closes over 200ms,
// ease-out, rising 16px on phones and growing from 95% on wider screens; with reduced motion it only fades (the
// site's motion rules). Escape, a click outside and the close button close it, unless `dismissible` is false (a
// session that was signed out elsewhere: the only way on is its own button). Long content scrolls inside the panel,
// the heading and the actions staying put.
//
// Not listed in ./index.ts: it brings Headless UI with it. Import it from this file.

const widthCls = { sm: "sm:max-w-md", md: "sm:max-w-lg", lg: "sm:max-w-2xl", xl: "sm:max-w-4xl" } as const;

export function Modal({
  open,
  onClose,
  title,
  description,
  icon,
  children,
  footer,
  size = "md",
  dismissible = true,
  initialFocus,
  bodyClassName,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  /** Shown before the title, in a hairline circle (a warning, a key). */
  icon?: ReactNode;
  children?: ReactNode;
  /** The actions, right-aligned on the tinted strip. Put the safe one first: the keyboard starts there. */
  footer?: ReactNode;
  size?: keyof typeof widthCls;
  dismissible?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  bodyClassName?: string;
  className?: string;
}) {
  return (
    <Dialog open={open} onClose={dismissible ? onClose : () => {}} initialFocus={initialFocus} className="relative z-[80]">
      <DialogBackdrop
        transition
        className="fixed inset-0 bg-gray-900/50 backdrop-blur-sm transition-opacity ease-out data-closed:opacity-0 data-enter:duration-280 data-leave:duration-200"
      />
      <div className="fixed inset-0 z-10 w-screen overflow-y-auto">
        <div className="flex min-h-full items-end justify-center p-4 sm:items-center sm:p-6">
          <DialogPanel
            transition
            className={cn(
              "relative flex max-h-[calc(100svh-2rem)] w-full flex-col overflow-hidden rounded-2xl bg-page text-left shadow-2xl ring-1 ring-gray-900/10",
              "transition-[opacity,translate,scale] ease-out data-closed:translate-y-4 data-closed:opacity-0 data-enter:duration-280 data-leave:duration-200 data-closed:sm:translate-y-0 data-closed:sm:scale-95",
              widthCls[size],
              className,
            )}
          >
            <div className="flex items-start gap-4 px-6 pt-6 sm:px-8">
              {icon && (
                <div aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full border border-gray-900/10 text-gray-700 [&_svg]:size-5">
                  {icon}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <DialogTitle as="h2" className={cardTitleCls}>{title}</DialogTitle>
                {description && <Description className={cardDescriptionCls}>{description}</Description>}
              </div>
              {dismissible && <IconButton label="Close" icon={<X />} motion="close" size="sm" onClick={onClose} className="-mr-2 -mt-1" />}
            </div>
            <div className={cn("min-h-0 flex-1 overflow-y-auto px-6 pb-6 sm:px-8", children ? "pt-4" : "pt-2", bodyClassName)}>
              {children}
            </div>
            {footer && (
              <div className={cn("flex flex-wrap items-center justify-end gap-3 px-6 py-4 sm:px-8", cardFooterCls)}>{footer}</div>
            )}
          </DialogPanel>
        </div>
      </div>
    </Dialog>
  );
}
