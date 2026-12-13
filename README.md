# 🕵️‍♂️ JobWatch

JobWatch watches company job boards, scores every new posting against your resume, and applies to the good matches through its browser extension. The site is **Next.js 16** (App Router, React 19, TypeScript) on Vercel; the server is **Firebase** (Cloud Functions, Firestore, Auth, Storage).

`docs/STATUS.md` holds the current state, the open tasks and the decisions waiting on the owner. Read it first.

---

## 🚀 Key Features

- **⚡ Job sync, every minute**: reads the job boards (Greenhouse, Ashby, Lever, Workday, Oracle Recruiting Cloud, Rippling, Eightfold, Microsoft and about 20 more career-site platforms) and adds new US postings as they appear. Workday covers 260+ large employers (NVIDIA, Salesforce, Intel, Cisco, …) and Oracle Recruiting Cloud covers Oracle, JPMorgan Chase, Goldman Sachs, Dell, Ford, Texas Instruments and more, both via their public career-site JSON; see `scripts/workday_companies.csv`, `scripts/oracle_companies.csv` and `scripts/seed-workday-feeds.mjs`.
- **🎯 Match scores**: each posting is scored requirement by requirement against your resume, by Claude (`functions/lib/jobFit.cjs`) or by rules with no model call (`functions/lib/ruleScore.cjs`). Postings that require citizenship or a clearance, or that will not sponsor, are kept out for people who need sponsorship.
- **📝 Auto-apply**: the extension fills and submits applications on Ashby, Greenhouse, Lever, Workday, Rippling and Oracle with a resume tailored to the job, and autofills every other board. Answers come from rules over your Profile; the AI writes only the free text. Every attempt is recorded on the Applications page.
- **🤖 AI assistant**: a chat in the app that can query your job data, summarize sync runs and search for you. Conversations are saved to Firestore.
- **🔔 Push notifications** through Firebase Cloud Messaging.
- **📊 Dashboards**: how fast jobs are found and applied to, per job board, and the sync history (Recharts).
- **🌎 Pacific Time** for every job timestamp and sync log.
- **🛠️ MCP server**: the assistant's tools for Claude Desktop, Claude Code or Cursor.

---

## 🤖 AI Assistant (In-App & MCP)

### 1. In-App Assistant
Click the chat bubble in the bottom-right corner.
- *"What are the 5 newest Microsoft jobs?"*
- *"When was the last successful sync?"*
- *"Summarize today's job market trends."*

### 2. Model Context Protocol (MCP)
`mcp-server/` is a standalone MCP server with the same tools as the in-app assistant (`functions/lib/assistantTools.cjs`).

**See [mcp-server/README.md](./mcp-server/README.md) for setup details.**

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion |
| **Backend** | Firebase Cloud Functions (2nd gen), Node.js 22 |
| **Database** | Firebase Firestore |
| **AI** | Anthropic Claude Haiku 5.5 for every AI feature (`functions/lib/claudeClient.cjs`); OpenAI only as the fallback when no Anthropic key is set |
| **Extension** | Manifest V3 (Chrome, Edge) |
| **Charts** | Recharts |
| **Tooling** | Model Context Protocol (MCP) |

---

## Project Structure

- `src/app/`: Next.js routes (one folder per page), the root layout, `robots.ts`, `sitemap.ts` and `manifest.ts`.
- `src/views/`, `src/components/`: the pages and the components they use. `src/components/shell/` is the frame around every page (`AppShell.tsx`, with `TopBar.tsx` and `Footer.tsx` from `src/components/`, and the account gate); `src/components/kit/` is the form and card kit.
- `src/contexts/`, `src/hooks/`, `src/lib/`, `src/utils/`: sign-in state, data cache, session guard, analytics and helpers.
- `functions/`: the Cloud Functions. `index.js` holds every deployed function; `lib/` the rules (boards, scoring, eligibility, locations); `lib/apply/` the application engine; `test/` the tests.
- `extension/`: the JobWatch Auto Apply extension. `background.js` is the service worker; `content/` one script per job board; `lib/` the scripts that run in the page's own world.
- `scripts/`: maintenance and audit scripts, run with the admin's service account through `worker/` (see `worker/README.md`). `scripts/nightly-audit/` is the 3 AM audit of the day's applications.
- `mcp-server/`: standalone MCP server.
- `docs/`: `STATUS.md`, the AWS migration plan, and research notes (job-description structure, Workday fields).
- `public/`: static files served from the site root, including `firebase-messaging-sw.js` and the map data under `geo/`.

---

## Getting Started

The site needs Node.js 20.9 or newer; the functions and the MCP server need Node.js 22.

1. Clone the repo and run `npm install` (and `npm install` in `functions/`).
2. Copy `.env.example` to `.env.local` and fill in the Firebase values. Variables may be named `VITE_<NAME>` or `NEXT_PUBLIC_<NAME>`; `next.config.ts` maps both.
3. Set the server's secrets with `firebase functions:secrets:set <NAME>`: `ANTHROPIC_API_KEY` (the AI), `OPENAI_API_KEY` (the fallback; it must exist, and may hold a placeholder) and `JW_PUSH_VAPID_PRIVATE` (push to the extension).
4. Run the app:

| Command | What it does |
|---|---|
| `npm run dev` | Development server at http://localhost:3000 |
| `npm run build` | Production build into `.next/` |
| `npm run start` | Serve the production build locally |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm test` | The website's tests (`src/**/*.test.ts`) |
| `cd functions && npm test` | The server's tests |

The site deploys to Vercel as a Next.js project (`vercel.json`) when `main` is pushed; the Vercel project must hold the same environment variables. The functions deploy with `cd functions && npx firebase deploy --only functions`. The extension is loaded unpacked from `extension/`.

---

## 📄 License
Proprietary. Copyright (c) 2026 Akash Ramasani. All rights reserved. See [LICENSE](LICENSE).
