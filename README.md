# 🕵️‍♂️ JobWatch

JobWatch is a modern, high-performance job tracking and scraping platform built with **Next.js 16** (App Router, React 19, TypeScript) and **Firebase**. It empowers job seekers by automating the monitoring of company job boards, filtering for specific locations/roles, and providing real-time push notifications.

---

## 🚀 Key Features

- **🤖 Native AI Assistant**: An integrated, OpenAI-powered chat assistant that can query your job data, summarize sync runs, and perform smart searches directly in-app.
- **⚡ Automated Scraping**: Periodically monitors job boards (Greenhouse, Ashby, Workday, Eightfold, Microsoft, etc.) for new postings. Workday covers 260+ large employers (NVIDIA, Salesforce, Intel, Cisco, …) and Oracle Recruiting Cloud covers Oracle, JPMorgan Chase, Goldman Sachs, Dell, Ford, Texas Instruments and more, both via their public career-site JSON; see `scripts/workday_companies.csv`, `scripts/oracle_companies.csv` and `scripts/seed-workday-feeds.mjs`.
- **💬 Rich Markdown Support**: Assistant responses include beautifully rendered tables, lists, and formatted text.
- **🌎 Localized Experience**: All job timestamps and sync logs are automatically localized to **Pacific Time (PT)**.
- **🔔 Real-time Notifications**: Native OS-level push notifications via Firebase Cloud Messaging (FCM).
- **📊 Sync Analytics**: Interactive charts powered by **Recharts** to visualize job ingestion trends over time.
- **📜 Persistent AI History**: All conversations are saved to Firestore, allowing you to pick up where you left off across sessions and devices.
- **🛠️ MCP Server**: Includes a Model Context Protocol server to connect your data to external AI tools like Claude Desktop.

---

## 🤖 AI Assistant (In-App & MCP)

JobWatch features a dual-layer AI integration:

### 1. In-App Assistant
Click the floating chat bubble in the bottom-right corner to talk to your data instantly. 
- *"What are the 5 newest Microsoft jobs?"*
- *"When was the last successful sync?"*
- *"Summarize today's job market trends."*

### 2. Model Context Protocol (MCP)
For developers, a standalone MCP server is included in `mcp-server/`. Connect it to **Claude Desktop** to query your Firestore data using natural language from your desktop.

**See [mcp-server/README.md](./mcp-server/README.md) for setup details.**

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion |
| **Backend** | Firebase Cloud Functions (Gen 2), Node.js |
| **Database** | Firebase Firestore |
| **AI Brain** | OpenAI GPT-4o mini |
| **Analytics** | Recharts |
| **Tooling** | Model Context Protocol (MCP) |

---

## Project Structure

- `src/app/`: Next.js routes (one folder per page), the root layout, `robots.ts`, `sitemap.ts` and `manifest.ts`.
- `src/views/`, `src/components/`: the pages and the components they use. `src/components/shell/` is the frame around every page (top bar, footer, account gate).
- `src/contexts/`, `src/hooks/`, `src/lib/`, `src/utils/`: sign-in state, data cache, session guard, analytics and helpers.
- `functions/`: Firebase Cloud Functions for scheduled scraping and the AI backend.
- `extension/`: the JobWatch Chrome extension.
- `mcp-server/`: standalone MCP server for third-party AI integration.
- `public/`: static files served from the site root, including `firebase-messaging-sw.js`.

---

## Getting Started

Requires Node.js 20.9 or newer.

1. Clone the repo and run `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the Firebase values. Variables may be named `VITE_<NAME>` or `NEXT_PUBLIC_<NAME>`; `next.config.ts` maps both.
3. Set `OPENAI_API_KEY` in `functions/.env` or via Firebase Secrets.
4. Run the app:

| Command | What it does |
|---|---|
| `npm run dev` | Development server at http://localhost:3000 |
| `npm run build` | Production build into `.next/` |
| `npm run start` | Serve the production build locally |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |

The site deploys to Vercel as a Next.js project (`vercel.json`); the Vercel project must hold the same environment variables.

---

## 📄 License
Proprietary. Copyright (c) 2026 Akash Ramasani. All rights reserved. See [LICENSE](LICENSE).
