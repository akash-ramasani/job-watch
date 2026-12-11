"use client";

import { useEffect } from "react";
import { keepWarm, releaseWarm } from "../../lib/liveStore";

/** Opens the signed-in person's live data on any signed-in page, before the page that shows it (lib/liveStore). */
export default function KeepWarm({ uid }: { uid: string }) {
  useEffect(() => {
    keepWarm(uid);
    return releaseWarm;
  }, [uid]);
  return null;
}
