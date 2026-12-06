"use client";

// Applications — the ledger of every application form the extension touched.
// One row per form: what was filled, what still needs you, and whether it
// was submitted. Rows come from users/{uid}/applications (written by the
// recordApplication function); the only writes here are the manual
// resolutions: mark submitted, dismiss, reopen.
//
// Layout follows the other signed-in pages (Jobs, History): a page heading,
// tabs with counts, a search field, and one table of rows with dividers;
// a row opens in place to show what was filled and what is left.
import React, { useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, doc, updateDoc, setDoc } from "firebase/firestore";
import { Check, ChevronDown, ExternalLink, RotateCcw, Search, X } from "lucide-react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { VStack } from "@astryxdesign/core/VStack";
import { db } from "../firebase";
import { useToast } from "../components/Toast/ToastProvider";
import type { AuthUser, FirestoreDate } from "../types";
import type { ApplicationRow, ApplicationStatus } from "../types/jobs";

interface StatusStyle {
  label: string;
  /** StatusDot variant; the label always shows beside it. */
  dot: "success" | "warning" | "error" | "accent" | "neutral";
}

type TabKey = "attention" | "retrying" | "ready" | "submitted" | "all";

interface Tab {
  key: TabKey;
  label: string;
  match: (a: ApplicationRow) => boolean;
}

/** Submitted applications on one day, split by board. */
interface DayCount {
  key: string;
  total: number;
  boards: Record<string, number>;
}

const STATUS: Record<ApplicationStatus, StatusStyle> = {
  needs_attention: { label: "Needs attention", dot: "warning" },
  error: { label: "Fill failed", dot: "error" },
  in_progress: { label: "In progress", dot: "neutral" },
  ready: { label: "Ready to submit", dot: "accent" },
  submitted: { label: "Submitted", dot: "success" },
  dismissed: { label: "Dismissed", dot: "neutral" },
};
// Marked for auto-apply to try again (the sweep, functions/lib/apply/sweep.cjs) and
// not started since: waiting in the queue, not waiting on the person. A retry
// that stops again, or that was not started within two days, is back under
// Needs attention (or Ready). Same rule as awaitingRetry in sweep.cjs.
/** The style for a stored status; undefined for a status this page does not know. */
const statusStyle = (status: string | undefined): StatusStyle | undefined => (STATUS as Record<string, StatusStyle | undefined>)[status ?? ""];
const RETRY_WAIT_MS = 2 * 24 * 60 * 60 * 1000;
const awaitingRetry = (a: ApplicationRow): boolean => {
  if (!a.retryRequested || a.status === "submitted" || a.status === "dismissed") return false;
  const asked = Date.parse(a.retryRequested) || 0;
  const started = Date.parse(toDate(a.lastStartedAt)?.toISOString() || "") || 0;
  return asked > started && Date.now() - asked < RETRY_WAIT_MS;
};
const TABS: Tab[] = [
  { key: "attention", label: "Needs attention", match: (a) => ["needs_attention", "error", "in_progress"].includes(a.status ?? "") && !awaitingRetry(a) },
  { key: "retrying", label: "Retrying", match: awaitingRetry },
  { key: "ready", label: "Ready", match: (a) => a.status === "ready" && !awaitingRetry(a) },
  { key: "submitted", label: "Submitted", match: (a) => a.status === "submitted" },
  { key: "all", label: "All", match: () => true },
];

/** A stored date as a Date: a Firestore Timestamp, or anything `new Date` reads. null when empty. */
function toDate(v: FirestoreDate | null | undefined): Date | null {
  if (!v) return null;
  if (typeof v === "object" && "toDate" in v) return v.toDate();
  return new Date(v);
}
// The daily count starts here (local midnight, the day tracking began).
const DAILY_FROM = "2026-11-03T00:00:00";
const BOARD_NAME: Record<string, string> = { ashby: "Ashby", greenhouse: "Greenhouse", lever: "Lever", workday: "Workday", rippling: "Rippling" };
const when = (a: ApplicationRow): Date => toDate(a.updatedAt) || toDate(a.submittedAt) || toDate(a.appliedAt) || toDate(a.startedAt) || new Date(0);
/** A stored date as epoch milliseconds for Timestamp; null when empty or unreadable. */
function millis(v: FirestoreDate | null | undefined): number | null {
  const t = toDate(v)?.getTime();
  return t === undefined || Number.isNaN(t) ? null : t;
}
/** A stored date, shown with its date and time; "N/A" when there is none. */
function When({ value, format = "date_time" }: { value: FirestoreDate | null | undefined; format?: "date_time" | "relative" }) {
  const ms = millis(value);
  return ms === null ? <Text type="supporting">N/A</Text> : <Timestamp value={ms} format={format} className="tabular-nums" />;
}

export default function Applications({ user }: { user: AuthUser }) {
  const [rows, setRows] = useState<ApplicationRow[] | null>(null);
  const [tab, setTab] = useState<TabKey>("attention");
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [loadError, setLoadError] = useState("");
  const { showToast } = useToast();

  useEffect(() => {
    if (!user?.uid) return undefined;
    const unsub = onSnapshot(collection(db, "users", user.uid, "applications"), (snap) => {
      setLoadError("");
      setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ApplicationRow));
    }, (err) => { console.error(err); showToast("Could not load applications", "error"); setLoadError("Could not load applications. Check your connection and reload the page."); });
    return unsub;
  }, [user?.uid, showToast]);

  // users/{uid}.applicationsSince: the page lists only activity from then on.
  // Older records stay in the database (they are what stops a second
  // application to the same job), just not on this page.
  const [since, setSince] = useState(0);
  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(doc(db, "users", user.uid), (snap) => setSince(toDate(snap.data()?.applicationsSince as FirestoreDate | undefined)?.getTime() || 0), () => setSince(0));
  }, [user?.uid]);
  const shown = useMemo(() => (rows || []).filter((a) => when(a).getTime() >= since), [rows, since]);
  async function startFresh() {
    if (!window.confirm("Start this page fresh? Applications so far are hidden here (they still stop JobWatch from applying to the same job twice).")) return;
    try { await setDoc(doc(db, "users", user.uid), { applicationsSince: new Date().toISOString() }, { merge: true }); showToast("Starting fresh from now", "success"); }
    catch (e) { console.error(e); showToast("Could not start fresh", "error"); }
  }

  // Submitted per day (this browser's time zone), from DAILY_FROM on, newest
  // first, each split by board.
  const daily = useMemo(() => {
    const from = new Date(DAILY_FROM).getTime();
    const byDay = new Map<string, DayCount>();
    for (const a of rows || []) {
      if (a.status !== "submitted") continue;
      const t = toDate(a.submittedAt) || toDate(a.appliedAt) || toDate(a.updatedAt);
      if (!t || t.getTime() < from) continue;
      const key = t.toLocaleDateString("en-CA");
      const d = byDay.get(key) || { key, total: 0, boards: {} };
      d.total++;
      const b = String(a.source || "other").toLowerCase().replace("ashbyhq", "ashby");
      d.boards[b] = (d.boards[b] || 0) + 1;
      byDay.set(key, d);
    }
    return [...byDay.values()].sort((x, y) => y.key.localeCompare(x.key));
  }, [rows]);

  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, shown.filter(t.match).length])), [shown]);
  const list = useMemo(() => {
    const t = TABS.find((x) => x.key === tab) || TABS[0];
    const needle = q.trim().toLowerCase();
    return shown.filter(t.match)
      .filter((a) => !needle || `${a.companyName} ${a.jobTitle} ${a.org}`.toLowerCase().includes(needle))
      .sort((a, b) => when(b).getTime() - when(a).getTime());
  }, [shown, tab, q]);

  async function setStatus(a: ApplicationRow, status: ApplicationStatus) {
    const now = new Date().toISOString();
    const patch: Record<string, FirestoreDate> = { status, updatedAt: now };
    if (status === "submitted") { patch.submittedAt = a.submittedAt || now; patch.appliedAt = a.appliedAt || now; if (a.needsAttention?.length) patch.attentionResolvedAt = now; }
    if (status === "dismissed") patch.dismissedAt = now;
    try { await updateDoc(doc(db, "users", user.uid, "applications", a.id), patch); showToast(`Marked ${STATUS[status]?.label.toLowerCase() || status}`, "success"); }
    catch (e) { console.error(e); showToast("Update failed", "error"); }
  }

  const stop = (fn: () => unknown) => (e: React.MouseEvent) => { e.stopPropagation(); fn(); };
  const tabLabel = TABS.find((t) => t.key === tab)?.label || "All";

  const renderStatus = (st: StatusStyle) => (
    <HStack gap={1.5} vAlign="center">
      <StatusDot variant={st.dot} label={st.label} />
      <Text type="supporting" color="primary">{st.label}</Text>
    </HStack>
  );

  const renderProgress = (a: ApplicationRow, attention: number) => (
    <HStack gap={3} vAlign="center" wrap="wrap">
      {Number.isFinite(a.filledCount) && (
        <Text type="supporting" className="tabular-nums">
          <Text type="supporting" weight="semibold" color="primary">{a.filledCount}{a.totalFields ? ` / ${a.totalFields}` : ""}</Text> filled
        </Text>
      )}
      {attention > 0 && a.status !== "submitted" && (
        <Text type="supporting" weight="semibold" className="tabular-nums text-warning">{attention} to do</Text>
      )}
      {(a.attempts ?? 0) > 1 && <Text type="supporting" className="tabular-nums">{a.attempts} attempts</Text>}
    </HStack>
  );

  const renderDetails = (a: ApplicationRow, attention: NonNullable<ApplicationRow["needsAttention"]>, canResolve: boolean) => {
    const answers = a.answersLog && typeof a.answersLog === "object" ? Object.values(a.answersLog) : [];
    const timing = ([
      ["Started", a.startedAt ? <When value={a.startedAt} /> : null],
      ["Filled", a.filledAt ? <When value={a.filledAt} /> : null],
      ["Submitted", a.submittedAt ? <When value={a.submittedAt} /> : null],
      ["Extension", a.extensionVersion ? <Text type="code">{a.extensionVersion}</Text> : null],
    ] as [string, React.ReactNode][]).filter(([, v]) => v);
    return (
      <VStack gap={5} paddingBlock={2}>
        {timing.length > 0 ? (
          <MetadataList orientation="horizontal">
            {timing.map(([k, v]) => <MetadataListItem key={k} label={k}>{v}</MetadataListItem>)}
          </MetadataList>
        ) : (
          <Text type="supporting">No timing recorded.</Text>
        )}

        <Grid columns={{ minWidth: 280, max: 2 }} gap={6}>
          <VStack gap={2}>
            <Heading level={3}>Needs you{attention.length ? ` (${attention.length})` : ""}</Heading>
            {attention.length === 0 ? (
              <Text type="supporting">Nothing left. {a.status === "submitted" ? "Submitted." : "Review the form and click Submit."}</Text>
            ) : (
              <List hasDividers density="compact" edge="flush">
                {attention.map((n, i) => (
                  <ListItem
                    key={`${n.path}-${i}`}
                    label={n.label || n.path || "Field"}
                    description={n.note ? <Text type="supporting">{n.note}</Text> : undefined}
                  />
                ))}
              </List>
            )}
            {a.lastError && (
              <Banner
                status="error"
                title="Last error"
                description={<Text type="code" wordBreak="break-all" className="whitespace-pre-wrap">{a.lastError}</Text>}
              />
            )}
            {Array.isArray(a.gateReasons) && a.gateReasons.length > 0 && (
              <Text type="supporting">Gate: {a.gateReasons.join("; ")}</Text>
            )}
          </VStack>

          <VStack gap={2}>
            <Heading level={3}>Filled <Text type="supporting" className="tabular-nums">({answers.length})</Text></Heading>
            {answers.length === 0 ? (
              <Text type="supporting">No answers recorded.</Text>
            ) : (
              <VStack isScrollable className="max-h-80">
                <List hasDividers density="compact" edge="flush">
                  {answers.map((v, i) => (
                    <ListItem
                      key={i}
                      label={<Text type="supporting">{v.label}</Text>}
                      description={<Text wordBreak="break-word">{String(v.answer ?? "").slice(0, 300)}</Text>}
                      endContent={v.source ? <Text type="supporting">{v.source}</Text> : undefined}
                    />
                  ))}
                </List>
              </VStack>
            )}
          </VStack>
        </Grid>

        {/* Below sm the resolve buttons live here instead of in the row. */}
        {(canResolve || a.status === "dismissed") && (
          <HStack gap={2} wrap="wrap" className="sm:hidden">
            {canResolve && (
              <>
                <Button size="sm" label="Mark submitted" icon={<Check size={16} aria-hidden />} onClick={() => setStatus(a, "submitted")} />
                <Button size="sm" variant="ghost" label="Dismiss" onClick={() => setStatus(a, "dismissed")} />
              </>
            )}
            {a.status === "dismissed" && (
              <Button size="sm" variant="ghost" label="Reopen" onClick={() => setStatus(a, attention.length ? "needs_attention" : "ready")} />
            )}
          </HStack>
        )}
      </VStack>
    );
  };

  const renderRow = (a: ApplicationRow) => {
    const st = statusStyle(a.status) || STATUS.in_progress;
    const isOpen = open === a.id;
    const attention = Array.isArray(a.needsAttention) ? a.needsAttention : [];
    const stamp = a.status === "submitted" ? (a.submittedAt || a.appliedAt) : a.updatedAt;
    const canResolve = a.status !== "submitted" && a.status !== "dismissed";
    const toggle = () => setOpen(isOpen ? null : a.id);
    const stampLabel = a.status === "submitted" ? "Submitted" : "Updated";

    return (
      <React.Fragment key={a.id}>
        {/* A click anywhere on the row opens it; the chevron button does the same from the keyboard. */}
        <TableRow onClick={toggle} className="cursor-pointer">
          <TableCell>
            <VStack gap={1}>
              <Text type="supporting">
                <Text type="supporting" weight="medium" color="primary">{a.companyName || a.org || "Unknown company"}</Text>
                {a.source ? ` · ${a.source}` : ""}
              </Text>
              <Text weight="semibold">{a.jobTitle || "Untitled role"}</Text>
              {/* Below md, status and progress sit under the title. */}
              <VStack gap={1} className="md:hidden">
                {renderStatus(st)}
                {renderProgress(a, attention.length)}
                <Text type="supporting">{stampLabel} <When value={stamp} format="relative" /></Text>
              </VStack>
            </VStack>
          </TableCell>
          <TableCell className="hidden md:table-cell">{renderStatus(st)}</TableCell>
          <TableCell className="hidden lg:table-cell">{renderProgress(a, attention.length)}</TableCell>
          <TableCell className="hidden md:table-cell">
            <Text type="supporting">{stampLabel} <When value={stamp} format="relative" /></Text>
          </TableCell>
          <TableCell>
            <HStack gap={1} hAlign="end" vAlign="center" wrap="wrap">
              {a.jobUrl && (
                <Button
                  size="sm"
                  label="Open form"
                  href={a.jobUrl}
                  target="_blank"
                  rel="noreferrer"
                  icon={<ExternalLink size={16} aria-hidden />}
                  onClick={(e) => e.stopPropagation()}
                />
              )}
              {canResolve && (
                <HStack gap={1} className="hidden sm:flex">
                  <Button size="sm" variant="ghost" label="Mark submitted" icon={<Check size={16} aria-hidden />} onClick={stop(() => setStatus(a, "submitted"))} />
                  <Button size="sm" variant="ghost" label="Dismiss" icon={<X size={16} aria-hidden />} onClick={stop(() => setStatus(a, "dismissed"))} />
                </HStack>
              )}
              {a.status === "dismissed" && (
                <HStack className="hidden sm:flex">
                  <Button size="sm" variant="ghost" label="Reopen" icon={<RotateCcw size={16} aria-hidden />} onClick={stop(() => setStatus(a, attention.length ? "needs_attention" : "ready"))} />
                </HStack>
              )}
              <IconButton
                size="sm"
                variant="ghost"
                label={isOpen ? "Hide details" : "Show details"}
                aria-expanded={isOpen}
                icon={<ChevronDown size={16} aria-hidden className={isOpen ? "rotate-180" : undefined} />}
                onClick={stop(toggle)}
              />
            </HStack>
          </TableCell>
        </TableRow>
        {isOpen && (
          <TableRow className="bg-muted">
            <TableCell colSpan={5}>{renderDetails(a, attention, canResolve)}</TableCell>
          </TableRow>
        )}
      </React.Fragment>
    );
  };

  const skeletonRows = Array.from({ length: 4 }).map((_, i) => (
    <TableRow key={`skeleton-${i}`}>
      <TableCell>
        <VStack gap={2}>
          <Skeleton width={100} height={12} index={i} />
          <Skeleton width="65%" height={16} index={i} />
        </VStack>
      </TableCell>
      <TableCell className="hidden md:table-cell"><Skeleton width={110} height={12} index={i} /></TableCell>
      <TableCell className="hidden lg:table-cell"><Skeleton width={80} height={12} index={i} /></TableCell>
      <TableCell className="hidden md:table-cell"><Skeleton width={90} height={12} index={i} /></TableCell>
      <TableCell><Skeleton width={100} height={28} index={i} /></TableCell>
    </TableRow>
  ));

  const submittedSince = daily.reduce((n, d) => n + d.total, 0);

  return (
    <VStack gap={6} paddingBlock={6}>
      <VStack gap={1}>
        <Heading level={1}>Applications</Heading>
        <Text type="supporting">Every form the extension touched. Rows that need you list exactly what is left to do.</Text>
        <HStack gap={2} vAlign="center" wrap="wrap">
          {since ? (
            <Text type="supporting">
              Showing activity since <Timestamp value={since} format="date_time" className="tabular-nums" />.
            </Text>
          ) : null}
          <Button size="sm" variant="ghost" label="Start fresh" onClick={startFresh} />
        </HStack>
      </VStack>

      {/* Submitted per day, from Nov 3 on. */}
      <VStack gap={2}>
        <HStack gap={2} vAlign="center" hAlign="between" wrap="wrap">
          <Heading level={2}>Submitted per day</Heading>
          <Text type="supporting" className="tabular-nums">{submittedSince} since Nov 3</Text>
        </HStack>
        {rows === null && !loadError ? (
          <Skeleton width="100%" height={40} />
        ) : daily.length === 0 ? (
          <Text type="supporting">Nothing submitted since Nov 3 yet.</Text>
        ) : (
          <List hasDividers density="compact" edge="flush">
            {daily.map((d) => (
              <ListItem
                key={d.key}
                label={<Timestamp value={new Date(`${d.key}T12:00:00`).getTime()} format="date_weekday" type="body" color="primary" hasTooltip={false} />}
                description={<Text type="supporting">{Object.entries(d.boards).map(([b, n]) => `${BOARD_NAME[b] || b} ${n}`).join(" · ")}</Text>}
                endContent={<Text weight="semibold" hasTabularNumbers>{d.total}</Text>}
              />
            ))}
          </List>
        )}
      </VStack>

      <VStack gap={3}>
        <VisuallyHidden as="h2">Applications by status</VisuallyHidden>
        <TabList value={tab} onChange={(v) => setTab(v as TabKey)} hasDivider>
          {TABS.map((t) => (
            <Tab
              key={t.key}
              value={t.key}
              label={t.label}
              endContent={<Badge label={String(counts[t.key] ?? 0)} className="tabular-nums" />}
            />
          ))}
        </TabList>

        <HStack gap={3} vAlign="end" hAlign="between" wrap="wrap">
          <TextInput
            label="Search"
            placeholder="e.g. Stripe or Software Engineer"
            startIcon={<Search size={16} aria-hidden />}
            value={q}
            onChange={(v) => setQ(v)}
            hasClear
            containerClassName="min-w-0 flex-1 basis-64 max-w-xl"
          />
          <HStack gap={3} vAlign="center">
            {rows !== null && (
              <Text type="supporting" className="tabular-nums">{tabLabel}: {list.length}</Text>
            )}
            <HStack gap={1.5} vAlign="center">
              <StatusDot variant="success" label="Live" />
              <Text type="supporting">Live</Text>
            </HStack>
          </HStack>
        </HStack>

        {loadError && <Banner status="error" title={loadError} />}

        {rows === null && loadError ? null : rows !== null && list.length === 0 ? (
          <EmptyState
            title="Nothing here"
            description={q.trim() ? "No applications match your search." : "Open a job form with the extension and it will show up here."}
            actions={q.trim()
              ? <Button label="Clear search" onClick={() => setQ("")} />
              : <Button label="Browse jobs" href="/jobs" />}
          />
        ) : (
          <Table hasHover verticalAlign="top" aria-busy={rows === null || undefined}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Application</TableHeaderCell>
                <TableHeaderCell className="hidden md:table-cell">Status</TableHeaderCell>
                <TableHeaderCell className="hidden lg:table-cell">Progress</TableHeaderCell>
                <TableHeaderCell className="hidden md:table-cell">Last activity</TableHeaderCell>
                <TableHeaderCell><VisuallyHidden>Actions</VisuallyHidden></TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>{rows === null ? skeletonRows : list.map(renderRow)}</TableBody>
          </Table>
        )}
      </VStack>
    </VStack>
  );
}
