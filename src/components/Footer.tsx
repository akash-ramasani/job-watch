import { FooterSection } from "./landing/optimus";

// The signed-in footer: the landing page's (v0-optimus-delta.vercel.app's footer, components/landing/optimus.js),
// with the pages this person can open, so both footers look the same. Its wave is drawn once and left (`still`):
// these pages stay open for hours, and the moving wave redrew 900 characters a frame under every one of them.
const PAGES = [
  { name: "Dashboard", href: "/" },
  { name: "Jobs", href: "/jobs" },
  { name: "Applications", href: "/applications" },
  { name: "Profile", href: "/profile" },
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
        still
      />
    </div>
  );
}
