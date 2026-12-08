"use client";

import { forwardRef, useLayoutEffect, useRef, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn, inputCls, readOnlyInputCls, textareaCls } from "./tokens";

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { readOnlyStyle?: boolean }>(
  function TextInput({ className, readOnlyStyle, ...props }, ref) {
    return <input ref={ref} {...props} className={cn(readOnlyStyle ? readOnlyInputCls : inputCls, className)} />;
  },
);

/** A textarea; with autoGrow it is exactly as tall as its text (minHeight is the floor). */
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { minHeight?: string; autoGrow?: boolean }>(
  function Textarea({ className, minHeight = "min-h-28", autoGrow = false, ...props }, ref) {
    const innerRef = useRef<HTMLTextAreaElement | null>(null);
    useLayoutEffect(() => {
      const node = innerRef.current;
      if (!autoGrow || !node) return;
      // As tall as the text: on every change, and again when the box gets narrower or wider (the text rewraps).
      const fit = () => { node.style.height = "auto"; node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`; };
      fit();
      let width = node.clientWidth;
      const ro = new ResizeObserver(() => { if (node.clientWidth !== width) { width = node.clientWidth; fit(); } });
      ro.observe(node);
      return () => ro.disconnect();
    }, [autoGrow, props.value]);
    return (
      <textarea
        ref={(node) => {
          innerRef.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        {...props}
        className={cn(textareaCls, autoGrow ? "resize-none overflow-hidden" : "resize-y", minHeight, className)}
      />
    );
  },
);

/** A native select in the input box. Pass <option>s as children, or `options` for plain strings. */
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { options?: string[]; placeholder?: string }>(
  function Select({ className, children, options, placeholder = "Select…", ...props }, ref) {
    return (
      <div className="relative">
        <select ref={ref} {...props} className={cn(inputCls, "h-[38px] appearance-none pr-10", className)}>
          {options ? (
            <>
              <option value="">{placeholder}</option>
              {options.map((o) => <option key={o} value={o}>{o}</option>)}
            </>
          ) : children}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
      </div>
    );
  },
);
