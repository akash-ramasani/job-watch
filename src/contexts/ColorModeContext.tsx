"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/** The person's choice of color mode. "system" follows the device. */
export type ColorMode = "system" | "light" | "dark";

const STORAGE_KEY = "jw-color-mode";

interface ColorModeValue {
  mode: ColorMode;
  setMode: (mode: ColorMode) => void;
}

const ColorModeContext = createContext<ColorModeValue>({ mode: "system", setMode: () => {} });

function stored(): ColorMode {
  if (typeof window === "undefined") return "system";
  const v = window.localStorage.getItem(STORAGE_KEY);
  return v === "light" || v === "dark" ? v : "system";
}

export function ColorModeProvider({ children }: { children: (mode: ColorMode) => ReactNode }) {
  // "system" on the server and the first client render (so hydration matches),
  // then the saved choice.
  const [mode, setModeState] = useState<ColorMode>("system");
  useEffect(() => {
    const saved = stored();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of the saved choice after hydration
    if (saved !== "system") setModeState(saved);
  }, []);

  const setMode = useCallback((next: ColorMode) => {
    setModeState(next);
    try {
      if (next === "system") window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  }, []);

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode]);
  return <ColorModeContext.Provider value={value}>{children(mode)}</ColorModeContext.Provider>;
}

export function useColorMode(): ColorModeValue {
  return useContext(ColorModeContext);
}
