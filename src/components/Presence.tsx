"use client";

import type { UserPresence } from "../types/admin";

// Who is around, as RunnSmart's admin shows it (the owner, 2026-12-12): a green dot with a slow pulse and "Online",
// or "Active 3h ago", and under it where they last signed in.

/** How recently somebody must have been seen to count as online. Wider than the heartbeat (hooks/usePresence). */
export const ONLINE_WINDOW_MS = 10 * 60 * 1000;

export function isOnline(p: UserPresence | undefined, nowMs: number): boolean {
  return !!p && p.hasLiveSession && p.lastSeenAt !== null && nowMs - p.lastSeenAt < ONLINE_WINDOW_MS;
}

/** "3h ago", from a time. */
export function relativeTime(ms: number, nowMs: number): string {
  const minutes = Math.max(0, Math.round((nowMs - ms) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

/** "San Francisco, California, United States" -> "San Francisco, California" (the country only when it is not the US). */
export function shortLocation(location: string | null | undefined): string {
  return String(location || "").replace(/,\s*(United States|USA|US)$/i, "").trim();
}

export default function Presence({ presence, nowMs, className = "" }: { presence: UserPresence | undefined; nowMs: number; className?: string }) {
  const place = shortLocation(presence?.location);
  const seen = presence?.lastSeenAt ?? null;
  return (
    <div className={`min-w-0 ${className}`}>
      {seen === null ? (
        <p className="text-sm text-gray-400">Never signed in</p>
      ) : isOnline(presence, nowMs) ? (
        <p className="inline-flex items-center gap-x-1.5 text-sm font-medium text-gray-900">
          {/* Three layers, only the middle one moves: the still halo keeps the footprint, the ring grows out of it,
              the dot on top stays solid. Hidden from screen readers: "Online" beside it says the same. */}
          <span aria-hidden className="relative flex-none rounded-full bg-emerald-500/20 p-1">
            <span className="presence-pulse absolute inset-0 rounded-full bg-emerald-500/40" />
            <span className="relative block size-1.5 rounded-full bg-emerald-500" />
          </span>
          Online
        </p>
      ) : (
        <p className="text-sm text-gray-900">
          Active <time dateTime={new Date(seen).toISOString()} title={new Date(seen).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}>{relativeTime(seen, nowMs)}</time>
        </p>
      )}
      {place && <p className="mt-0.5 truncate text-xs text-gray-500" title={`Last signed in from ${place}`}>{place}</p>}
    </div>
  );
}
