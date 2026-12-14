import type { ReactNode } from "react";
import { cn } from "./tokens";

// What a list or a card shows when it has nothing yet: an optional icon in a hairline circle, one plain line saying
// what is missing, a muted line saying why or what to do, and at most one action. The same everywhere, so "nothing
// here" never reads as an error. `compact` is for a row-sized space inside a card, `spacious` for a whole list's
// place (it keeps the card about as tall as a few rows would).
export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  spacious = false,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  spacious?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 text-center", compact ? "py-8" : spacious ? "py-24" : "py-14", className)}>
      {icon && !compact && (
        <div aria-hidden className="mb-4 flex size-10 items-center justify-center rounded-full border border-gray-900/10 text-gray-500 [&_svg]:size-5">
          {icon}
        </div>
      )}
      <p className="text-base/6 font-medium text-gray-900">{title}</p>
      {description && <p className="mt-1 max-w-md text-sm/6 text-gray-500">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap items-center justify-center gap-3">{action}</div>}
    </div>
  );
}
