"use client";

import { motion } from "framer-motion";
import { menuIn, menuOut } from "../../lib/motion";
import clsx from "clsx";
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  InformationCircleIcon,
} from "@heroicons/react/20/solid";

import type { ReactNode } from "react";
import type { ToastType } from "./toastUtils";

export default function Toast({ message, type }: { message: string; type: ToastType }) {
  const iconMap: Record<ToastType, ReactNode> = {
    success: <CheckCircleIcon className="h-5 w-5 text-white shrink-0" />,
    error: <ExclamationCircleIcon className="h-5 w-5 text-white shrink-0" />,
    info: <InformationCircleIcon className="h-5 w-5 text-white shrink-0" />,
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0, transition: menuIn }}
      exit={{ opacity: 0, y: 20, transition: menuOut }}
      className={clsx(
        "relative flex items-start gap-3 w-full max-w-xs rounded-xl px-4 py-3 text-sm shadow-lg",
        type === "success" && "bg-green-600 text-white",
        type === "error" && "bg-red-600 text-white",
        type === "info" && "bg-blue-600 text-white"
      )}
    >
      {iconMap[type]}
      <span className="flex-1">{message}</span>
    </motion.div>
  );
}