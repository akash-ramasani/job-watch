export const toastTypes = {
  SUCCESS: "success",
  ERROR: "error",
  INFO: "info",
} as const;

export type ToastType = (typeof toastTypes)[keyof typeof toastTypes];

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

export const defaultToastDuration = 3000;

export const generateToastId = (): string => Math.random().toString(36).substr(2, 9);