"use client";

import type { ComponentProps } from "react";
import { Avatar } from "@astryxdesign/core/Avatar";
import { diceBearUrl, getCachedAvatarUrl } from "../utils/avatar";

export type AvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

type AstryxAvatarProps = ComponentProps<typeof Avatar>;

interface UserAvatarProps
  extends Omit<AstryxAvatarProps, "src" | "fallbackSrc" | "name" | "alt" | "size" | "shape" | "className"> {
  uid?: string | null;
  avatarUrl?: string | null;
  name?: string | null;
  email?: string | null;
  size?: AvatarSize;
  /** A `rounded-*` class gives the avatar rounded corners instead of a circle. */
  className?: string;
  alt?: string;
}

// Astryx avatars come in fixed pixel sizes.
const PIXELS: Record<AvatarSize, AstryxAvatarProps["size"]> = {
  xs: 20,
  sm: 32,
  md: 40,
  lg: 48,
  xl: 64,
};

/**
 * Renders the user's avatar. Resolution order:
 *   1. avatarUrl prop (e.g. from Firestore userMeta)
 *   2. localStorage cache for this uid
 *   3. Deterministic DiceBear URL fallback (also the image used when 1 or 2 fails to load)
 * Extra Avatar props (onClick, href, ref, aria-*) pass through, so it can be a menu trigger.
 */
export default function UserAvatar({
  uid,
  avatarUrl,
  name,
  email,
  size = "sm",
  className = "",
  alt,
  tooltip = false,
  ...rest
}: UserAvatarProps) {
  const seed = uid || email || name || "anon";
  const fallback = diceBearUrl(seed);
  const src = avatarUrl || getCachedAvatarUrl(uid) || fallback;

  return (
    <Avatar
      {...rest}
      src={src}
      fallbackSrc={fallback}
      name={name || email || undefined}
      alt={alt || name || email || "User avatar"}
      size={PIXELS[size] ?? PIXELS.sm}
      shape={className.includes("rounded-") ? "rounded" : "circle"}
      tooltip={tooltip}
      className={className || undefined}
    />
  );
}
