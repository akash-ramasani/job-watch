import Link from "next/link";
import { LogoMark } from "./brand/Logo";

// The signed-in footer: the brand, the pages this person can open, and where
// the extension lives. Same type and container as the header.

const linkCls = "text-sm text-[rgba(10,10,10,0.6)] transition-colors duration-200 hover:text-[#0a0a0a]";
const headCls = "text-[10px] uppercase tracking-[0.18px] text-[rgba(10,10,10,0.55)]";

const PAGES = [
  { href: "/", label: "Dashboard" },
  { href: "/jobs", label: "Jobs" },
  { href: "/applications", label: "Applications" },
  { href: "/profile", label: "Profile" },
];
const ADMIN_PAGES = [
  { href: "/feeds", label: "Feeds" },
  { href: "/users", label: "Users" },
  { href: "/history", label: "History" },
];

export default function Footer({ isAdmin = false }: { isAdmin?: boolean }) {
  return (
    <footer className="mt-auto border-t border-[rgba(33,33,33,0.1)] bg-white font-ramp text-[#0a0a0a]">
      <div className="ramp-container">
        <div className="grid grid-cols-2 gap-x-8 gap-y-10 py-12 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div className="col-span-2 md:col-span-1">
            <Link href="/" className="inline-flex items-center gap-1.5" aria-label="JobWatch home">
              <LogoMark size={34} />
              <span className="text-[19px] font-medium leading-none tracking-[-0.02em]">JobWatch</span>
            </Link>
            <p className="mt-4 max-w-xs text-sm leading-6 text-[rgba(10,10,10,0.6)]">
              Watches company job boards for new postings, matches each one to your resume and helps you apply first.
            </p>
          </div>

          <nav aria-label="Pages">
            <h3 className={headCls}>Pages</h3>
            <ul className="mt-4 space-y-3">
              {PAGES.map((l) => <li key={l.href}><Link href={l.href} className={linkCls}>{l.label}</Link></li>)}
            </ul>
          </nav>

          {isAdmin && (
            <nav aria-label="Admin">
              <h3 className={headCls}>Admin</h3>
              <ul className="mt-4 space-y-3">
                {ADMIN_PAGES.map((l) => <li key={l.href}><Link href={l.href} className={linkCls}>{l.label}</Link></li>)}
              </ul>
            </nav>
          )}

          <nav aria-label="Extension">
            <h3 className={headCls}>Extension</h3>
            <ul className="mt-4 space-y-3">
              <li><a href="https://github.com/akash-ramasani/job-watch" target="_blank" rel="noopener noreferrer" className={linkCls}>Chrome extension</a></li>
              <li><Link href="/profile" className={linkCls}>Your answers and resume</Link></li>
            </ul>
          </nav>
        </div>

        <div className="flex flex-col items-start justify-between gap-2 border-t border-[rgba(33,33,33,0.1)] py-6 text-xs text-[rgba(10,10,10,0.55)] sm:flex-row sm:items-center">
          <p>&copy; {new Date().getFullYear()} JobWatch</p>
          <p>Greenhouse · Ashby · Lever · Workday · Rippling and more</p>
        </div>
      </div>
    </footer>
  );
}
