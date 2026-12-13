import type { ReactNode } from "react";
import { cardDividerCls, cn, groupDescriptionCls, groupTitleCls } from "./tokens";

// A titled group inside a FormCard: a hairline above (not on the card's first group), never a box. `action` sits on
// the right of the title ("3 schools", a link).
export function GroupHeader({ title, description, action }: { title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cn("col-span-full flex items-start justify-between gap-4 border-t pt-8 first:border-t-0 first:pt-0", cardDividerCls)}>
      <div className="min-w-0">
        <h3 className={groupTitleCls}>{title}</h3>
        {description && <p className={groupDescriptionCls}>{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
