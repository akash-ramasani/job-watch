"use client";

import { Divider } from "@astryxdesign/core/Divider";
import { HStack } from "@astryxdesign/core/HStack";
import { Link } from "@astryxdesign/core/Link";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { LogoMark } from "./brand/Logo";

const NAV_LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/jobs", label: "Jobs" },
  { href: "/feeds", label: "Feeds" },
  { href: "/history", label: "History" },
  { href: "/profile", label: "Profile" },
];

const RESOURCE_LINKS = [
  { href: "https://boards-api.greenhouse.io", label: "Greenhouse API" },
  { href: "https://developers.ashbyhq.com", label: "Ashby docs" },
  { href: "https://firebase.google.com", label: "Firebase" },
];

/** The signed-in app's footer: brand, links and the copyright line. */
export default function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <VStack as="footer" gap={4} paddingBlock={6} className="mt-auto">
      <Divider />
      <HStack gap={6} wrap="wrap" justify="between" align="start">
        <VStack gap={1}>
          <HStack gap={2} align="center">
            <LogoMark size={20} />
            <Text weight="semibold">JobWatch</Text>
          </HStack>
          <Text type="supporting">Your job tracking dashboard.</Text>
        </VStack>

        <HStack gap={10} wrap="wrap" align="start">
          <VStack as="nav" aria-label="Footer" gap={1}>
            <Text type="label" color="secondary">
              Navigation
            </Text>
            {NAV_LINKS.map((l) => (
              <Link key={l.href} href={l.href} type="supporting" color="secondary">
                {l.label}
              </Link>
            ))}
          </VStack>
          <VStack gap={1}>
            <Text type="label" color="secondary">
              Resources
            </Text>
            {RESOURCE_LINKS.map((l) => (
              <Link key={l.href} href={l.href} type="supporting" color="secondary" isExternalLink>
                {l.label}
              </Link>
            ))}
          </VStack>
        </HStack>
      </HStack>
      <HStack gap={4} wrap="wrap" justify="between">
        <Text type="supporting">&copy; {currentYear} JobWatch. All rights reserved.</Text>
        <Text type="supporting">Built with React and Firebase</Text>
      </HStack>
    </VStack>
  );
}
