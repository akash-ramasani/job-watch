"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";

// The entrance a stacked card makes on first paint. `index` is the card's place
// in the stack; the delay follows, so inserting a card never needs renumbering.
export function Reveal({ index = 0, className, children }: { index?: number; className?: string; children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: "easeOut", delay: Math.min(index, 8) * 0.05 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
