export const toastTypes = {
  SUCCESS: "success",
  ERROR: "error",
  INFO: "info",
} as const;

export type ToastType = (typeof toastTypes)[keyof typeof toastTypes];

/** How long a toast stays up, in milliseconds. */
export const defaultToastDuration = 3000;
