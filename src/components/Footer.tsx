import { FooterSection } from "./landing/sections";

// The signed-in footer: the landing page's (v0-optimus-delta.vercel.app's footer, components/landing/sections.js),
// with the pages this person can open, so both footers look the same, wave moving as there. The wave draws only while
// it is on screen, 30 times a second (runCanvas), so a page left open for hours with the footer out of view costs nothing.
const PAGES = [
  { name: "Dashboard", href: "/" },
  { name: "Jobs", href: "/jobs" },
  { name: "Applications", href: "/applications" },
  { name: "Profile", href: "/profile" },
  { name: "Settings", href: "/settings" },
];
const ADMIN_PAGES = [
  { name: "Feeds", href: "/feeds" },
  { name: "Users", href: "/users" },
  { name: "History", href: "/history" },
];
const EXTENSION = [
  { name: "Chrome extension", href: "https://github.com/akash-ramasani/job-watch" },
  { name: "Your answers and resume", href: "/profile" },
];

export default function Footer({ isAdmin = false }: { isAdmin?: boolean }) {
  const columns: Record<string, { name: string; href: string }[]> = isAdmin
    ? { Pages: PAGES, Admin: ADMIN_PAGES, Extension: EXTENSION }
    : { Pages: PAGES, Extension: EXTENSION };
  return (
    <div className="mt-auto bg-background text-foreground">
      <FooterSection
        columns={columns}
        tagline="Watches company job boards for new postings, matches each one to your resume and helps you apply first."
      />
    </div>
  );
}
