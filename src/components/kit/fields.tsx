"use client";

import { forwardRef, useLayoutEffect, useRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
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
