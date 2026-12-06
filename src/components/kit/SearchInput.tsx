"use client";

import { forwardRef, type InputHTMLAttributes } from "react";
import { Search } from "lucide-react";
import { cn, inputCls } from "./tokens";

/** The input box with a magnifier in front: for filtering a list as you type. */
export const SearchInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type">>(
  function SearchInput({ className, ...props }, ref) {
    return (
      <div className={cn("relative", className)}>
        <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
        <input ref={ref} type="search" autoComplete="off" spellCheck={false} {...props} className={cn(inputCls, "pl-10 [&::-webkit-search-cancel-button]:cursor-pointer")} />
      </div>
    );
  },
);
