"use client";

// ResumeProfileSection — the "Your resume" card on the Profile page.
//
// One thing on screen at a time:
//   empty    → "Add your resume" (drop a file, or paste LaTeX)
//   reading  → spinner while a PDF/Word file is read
//   saved    → a short preview + Edit / Download / Replace
//   editing  → the resume as a form, saved with one button
//
// The card is drawn here, with the page's own parts (the owner, 2026-12-13: "just like the Education section and
// the remaining sections"): the card and its footer strip (kit/SectionCard), a heading and hairline per group
// (kit/GroupHeader: Summary, Experience, Skills, Projects, Education on your resume, Anything else), and inside a
// list each job, project or school as a block under a solid tag ("Job 1 of 3", "Current"), with arrows to change
// the order and Remove, its boxes as labelled fields, and Start and End picked as a month of a year
// (kit/MonthField; a job's End can be "Present"). "Add" is at the foot of each list and the new block takes the
// cursor; only one empty block at a time. Before, the editor had its own section, row and field pieces: grey
// crosses that turned red, link-style Add buttons in the headings, dates typed as text, and a white Save bar on a
// page that is not white.
//
// Persistence lives in the parent: onReadFile (PDF/Word → fields),
// onSave (fields → Firestore), onDownload(saved, "pdf" | "tex"). LaTeX is
// parsed right here, so pasting it needs no server round-trip.
import { useRef, useState, type ChangeEventHandler, type KeyboardEventHandler, type ReactNode } from "react";
import { looksLikeLatexResume, parseLatexResume } from "../../lib/latexResume";
import DownloadMenu from "./DownloadMenu";
import { ChevronDown, ChevronUp, Info, Loader2, Plus, Upload, X } from "lucide-react";
import { ActionButton, Badge, FormField, GroupHeader, SectionCard, TextInput, Textarea, cardDividerCls, cn, groupDescriptionCls, groupTitleCls, hintCls, labelCls } from "../kit";
// (Not part of "../kit": see the note at the top of its index.ts.)
import { ConfirmDialog } from "../kit/ConfirmDialog";
import { MonthField } from "../kit/MonthField";
import type { ResumeContact, ResumeEducation, ResumeProject, ResumeRole } from "../../types";
import { hasToDate, type EditableSkillGroup, type Notify, type ResumeFileFormat, type SavedResume } from "../../types/profile";
import { placeText, prose, tidy, tidyLines, titleIfLower } from "../../lib/normalize";

type View = "idle" | "reading" | "editing";
type Origin = "edit" | "import";

/** The resume's lists of rows the editor adds to, edits and removes from. */
interface ListItems {
  roles: ResumeRole;
  projects: ResumeProject;
  education: ResumeEducation;
}
type ListField = keyof ListItems;

interface ResumeProfileSectionProps {
  /** The saved resume, or null when there is none yet. */
  saved: SavedResume | null;
  contact?: ResumeContact;
  /** PDF / Word file → resume fields (server). Rejects with a message for the user. */
  onReadFile: (file: File) => Promise<Partial<SavedResume>>;
  /** Saves the resume. Rejects after telling the user, so the editor stays open. */
  onSave: (resume: SavedResume) => Promise<void>;
  onDownload: (saved: SavedResume, format: ResumeFileFormat) => void | Promise<void>;
  notify?: Notify;
}

const ACCEPT = ".pdf,.docx,.txt,.tex";
const MAX_BYTES = 10 * 1024 * 1024;
const TITLE = "Your resume";
const ABOUT = "We use it to rank jobs for you and to make a version for each job you apply to.";

function emptyResume(): SavedResume {
  return { header: {}, summary: "", skills: [], skillGroups: [], roles: [], education: [], projects: [], certifications: [], extraExperience: "", rawText: "", fileName: "" };
}

// Skills are edited as groups; a profile that only has the flat list becomes one group.
function skillGroupsOf(data: SavedResume | null | undefined): EditableSkillGroup[] {
  const groups: EditableSkillGroup[] = Array.isArray(data?.skillGroups) ? data.skillGroups : [];
  if (groups.length) return groups;
  return data?.skills?.length ? [{ label: "Skills", skills: data.skills }] : [];
}

/** A row of a list with nothing typed in it (a job, a project or a school just added and left alone). */
const isBlankRow = (row: object): boolean => Object.values(row).every((v) => !String(v ?? "").trim());
/** The lists without their empty rows: an empty job or school is never saved, and never printed. */
function withoutBlankRows(data: SavedResume): SavedResume {
  return {
    ...data,
    roles: (data.roles || []).filter((r) => !isBlankRow(r)),
    projects: (data.projects || []).filter((p) => !isBlankRow(p)),
    education: (data.education || []).filter((e) => !isBlankRow(e)),
  };
}

/**
 * The resume as it is written down (lib/normalize.ts): no stray spaces, capitals for a company, title, school,
 * degree or date typed with none ("jan 2022" is "Jan 2022", "present" is "Present"), "san francisco, ca" as
 * "San Francisco, CA". The person's own capitals and every word they wrote are kept.
 */
function writtenDown(data: SavedResume): SavedResume {
  return {
    ...data,
    summary: prose(data.summary),
    roles: (data.roles || []).map((r) => ({ ...r, company: titleIfLower(r.company), title: titleIfLower(r.title), location: placeText(r.location), startDate: titleIfLower(r.startDate), endDate: titleIfLower(r.endDate), description: tidyLines(r.description) })),
    projects: (data.projects || []).map((p) => ({ ...p, name: tidy(p.name), link: tidy(p.link).replace(/ /g, ""), description: tidyLines(p.description) })),
    education: (data.education || []).map((e) => ({ ...e, institution: titleIfLower(e.institution), degree: titleIfLower(e.degree), location: placeText(e.location), startDate: titleIfLower(e.startDate), endDate: titleIfLower(e.endDate) })),
    extraExperience: prose(data.extraExperience),
  };
}

const lines = (text: unknown): string[] => String(text || "").split("\n").map((s) => s.trim()).filter(Boolean);
const plain = (text: unknown): string => String(text || "").replace(/\*\*/g, "");
/** A job the person is in now: its End says so ("Present", "Current", "Now"). */
const isCurrent = (r: ResumeRole): boolean => /^(present|current|now)$/i.test(String(r.endDate || "").trim());

// Bold terms are stored as **markers** but never shown in the editor. On save,
// a line the user didn't change gets its original (bold) version back; a line
// they did change is kept as typed. Tailored resumes re-bold per job anyway.
function boldIndex(data: SavedResume): Map<string, string> {
  const map = new Map<string, string>();
  const add = (text: unknown) => String(text || "").split("\n").forEach((l) => { if (l.includes("**")) map.set(plain(l).trim(), l.trim()); });
  add(data.summary);
  (data.roles || []).forEach((r) => add(r.description));
  (data.projects || []).forEach((p) => add(p.description));
  return map;
}
function toPlainDraft(data: SavedResume): SavedResume {
  return {
    ...data,
    summary: plain(data.summary),
    roles: (data.roles || []).map((r) => ({ ...r, description: plain(r.description) })),
    projects: (data.projects || []).map((p) => ({ ...p, description: plain(p.description) })),
  };
}
function restoreBold(data: SavedResume, index: Map<string, string>): SavedResume {
  const fix = (text: unknown) => String(text || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => index.get(l) || l).join("\n");
  return {
    ...data,
    summary: fix(data.summary),
    roles: (data.roles || []).map((r) => ({ ...r, description: fix(r.description) })),
    projects: (data.projects || []).map((p) => ({ ...p, description: fix(p.description) })),
  };
}

// ─── Small building blocks ───────────────────────────────────────────────────
// The round, quiet button of a row: the Education card's arrows. Ink on hover, never red.
const roundBtnCls =
  "flex size-8 shrink-0 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-900/5 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-gray-900/50 disabled:pointer-events-none disabled:opacity-30";
/** The field grid inside a block, as a school's on the Education card. */
const blockGridCls = "mt-5 grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-12";
const countCls = "text-sm/6 tabular-nums text-gray-500";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface AutoTextareaProps {
  id?: string;
  value?: string;
  onChange: ChangeEventHandler<HTMLTextAreaElement>;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
  placeholder?: string;
  className?: string;
  rows?: number;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
  "aria-label"?: string;
}

function AutoTextarea({ id, value, onChange, onKeyDown, placeholder, className = "", rows = 1, inputRef, "aria-label": ariaLabel }: AutoTextareaProps) {
  return (
    <Textarea
      id={id}
      ref={inputRef}
      autoGrow
      minHeight="min-h-0"
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      rows={rows}
      className={className}
      aria-label={ariaLabel}
    />
  );
}

// One row per bullet, so there's no "one line per bullet" rule to learn.
// Stored as newline-separated text (the profile's `description`).
interface BulletListProps {
  /** Newline-separated bullets. */
  value?: string;
  onChange: (value: string) => void;
  /** What the list is, for its heading and for a screen reader ("What you did"). */
  label: string;
  addLabel?: string;
  placeholder?: string;
}

function BulletList({ value, onChange, label, addLabel = "Add a bullet", placeholder = "What you did and the result" }: BulletListProps) {
  const items = String(value || "").split("\n");
  const list = items.length ? items : [""];
  const emit = (next: string[]) => onChange(next.join("\n"));
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const focusAt = (i: number) => setTimeout(() => refs.current[i]?.focus(), 0);
  const written = list.filter((b) => b.trim()).length;
  return (
    <div className="col-span-full">
      <div className="flex items-baseline justify-between gap-3">
        <p className={labelCls}>{label}</p>
        <span className="shrink-0 text-xs tabular-nums text-gray-500">{plural(written, "bullet")}</span>
      </div>
      <div className="mt-2 space-y-2">
        {list.map((b, i) => (
          <div key={i} className="flex items-start gap-2">
            <span className="mt-5 size-1.5 shrink-0 rounded-full bg-gray-900/40" aria-hidden="true" />
            <AutoTextarea
              inputRef={(el) => { refs.current[i] = el; }}
              aria-label={`${label}, bullet ${i + 1}`}
              value={b}
              placeholder={placeholder}
              onChange={(e) => emit(list.map((x, j) => (j === i ? e.target.value.replace(/\n/g, " ") : x)))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  emit([...list.slice(0, i + 1), "", ...list.slice(i + 1)]);
                  focusAt(i + 1);
                } else if (e.key === "Backspace" && !b && list.length > 1) {
                  e.preventDefault();
                  emit(list.filter((_, j) => j !== i));
                  focusAt(Math.max(0, i - 1));
                }
              }}
            />
            <button type="button" onClick={() => emit(list.length > 1 ? list.filter((_, j) => j !== i) : [""])} className={cn(roundBtnCls, "mt-[7px]")} aria-label={`Remove bullet ${i + 1}`} title="Remove bullet">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ))}
      </div>
      <ActionButton variant="ghost" size="sm" icon={<Plus className="size-4 shrink-0" aria-hidden />} onClick={() => { emit([...list, ""]); focusAt(list.length); }} className="mt-2">
        {addLabel}
      </ActionButton>
    </div>
  );
}

/**
 * One job, project or school in its list: the tag that says which one it is, the arrows that change the order and
 * Remove on one line, then its boxes. The same block as a school on the Education card.
 */
function Block({ id, tag, extra, name, noun, blank, canMove, first, last, onMove, onRemove, children }: {
  /** Prefix of the ids of its arrows (`${id}-up`, `${id}-down`). */
  id: string;
  /** "Job 1 of 3", or "New job" for one with nothing in it yet. */
  tag: string;
  /** A second, outlined tag ("Current"). */
  extra?: string;
  /** What it is called, for the buttons' names ("Senior Analyst at Acme"). */
  name: string;
  noun: string;
  blank: boolean;
  canMove: boolean;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const called = name || `this ${noun}`;
  return (
    <div className="col-span-full scroll-my-24" data-resume-row="">
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge tone="dark" className="font-semibold uppercase tracking-widest">{tag}</Badge>
          {extra && <Badge className="uppercase tracking-widest">{extra}</Badge>}
        </p>
        <div className="-my-1 flex shrink-0 items-center gap-1">
          {canMove && !blank && (
            <>
              <button type="button" id={`${id}-up`} className={roundBtnCls} aria-label={`Move ${called} up`} title="Move up" disabled={first} onClick={() => onMove(-1)}>
                <ChevronUp className="size-4" aria-hidden />
              </button>
              <button type="button" id={`${id}-down`} className={roundBtnCls} aria-label={`Move ${called} down`} title="Move down" disabled={last} onClick={() => onMove(1)}>
                <ChevronDown className="size-4" aria-hidden />
              </button>
            </>
          )}
          <ActionButton variant="ghost" size="sm" aria-label={`Remove ${called}`} title="Remove" icon={<X className="size-4 shrink-0" aria-hidden />} className="max-sm:px-2" onClick={onRemove}>
            <span className="max-sm:sr-only">Remove</span>
          </ActionButton>
        </div>
      </div>
      {blank && <p className="mt-2 text-sm/5 text-gray-500">Left empty, it is not saved.</p>}
      <div className={blockGridCls}>{children}</div>
    </div>
  );
}

/** "Add job" at the foot of its list, as "Add school" on the Education card. */
function AddRow({ onClick, children, empty }: { onClick: () => void; children: ReactNode; empty?: string }) {
  return (
    <div className="col-span-full -mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
      <ActionButton variant="secondary" size="sm" icon={<Plus className="size-4 shrink-0" aria-hidden />} onClick={onClick}>{children}</ActionButton>
      {empty && <p className={cn(hintCls, "mt-0")}>{empty}</p>}
    </div>
  );
}

// ─── Main component ──────────────────────────────────────────────────────────
export default function ResumeProfileSection({ saved, contact = {}, onReadFile, onSave, onDownload, notify = () => {} }: ResumeProfileSectionProps) {
  const [view, setView] = useState<View>("idle"); // idle | reading | editing
  const [draft, setDraft] = useState<SavedResume>(emptyResume());
  const [origin, setOrigin] = useState<Origin>("edit"); // edit | import
  const [readingName, setReadingName] = useState("");
  const [pasteOpen, setPasteOpen] = useState(false);
  const [paste, setPaste] = useState("");
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const boldRef = useRef(new Map<string, string>());
  const openEditor = (data: Partial<SavedResume>, from: Origin) => {
    const full: SavedResume = { ...emptyResume(), ...data };
    boldRef.current = boldIndex(full);
    setDraft(toPlainDraft(full));
    setOrigin(from);
    setPasteOpen(false);
    setPaste("");
    setView("editing");
  };

  // Keep what only lives in JobWatch (extra detail, stored file link) when importing again.
  const keepFromSaved = () => ({
    extraExperience: saved?.extraExperience || "",
    resumeUrl: saved?.resumeUrl || null,
  });

  function importLatex(text: string, fileName = "resume.tex") {
    if (!looksLikeLatexResume(text)) {
      notify("That doesn't look like a LaTeX resume we can read. It needs \\resumeSubheading and \\resumeItem lines.", "error");
      return;
    }
    const parsed = parseLatexResume(text);
    if (!parsed.roles.length && !parsed.summary) {
      notify("We couldn't find any experience in that LaTeX. Check the section names.", "error");
      return;
    }
    openEditor({ ...keepFromSaved(), ...parsed, fileName }, "import");
  }

  async function importFile(file: File | null | undefined) {
    if (!file) return;
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!ACCEPT.split(",").includes(`.${ext}`)) return notify("Please use a PDF, Word, text or .tex file.", "error");
    if (file.size > MAX_BYTES) return notify("That file is over 10 MB.", "error");
    if (ext === "tex") return importLatex(await file.text(), file.name);
    setReadingName(file.name);
    setView("reading");
    try {
      const parsed = await onReadFile(file);
      openEditor({ ...keepFromSaved(), ...parsed, fileName: file.name }, "import");
    } catch (err) {
      notify((err as Error | null | undefined)?.message || "We couldn't read that file.", "error");
      setView("idle");
    }
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(writtenDown(restoreBold(withoutBlankRows(draft), boldRef.current)));
      setView("idle");
    } catch {
      // The parent already told the user; stay in the editor so nothing is lost.
    } finally {
      setSaving(false);
    }
  }

  const set = (patch: Partial<SavedResume>) => setDraft((d) => ({ ...d, ...patch }));
  const listOf = <F extends ListField>(d: SavedResume, field: F): ListItems[F][] => (d[field] || []) as ListItems[F][];
  const setIn = <F extends ListField>(field: F, idx: number, patch: Partial<ListItems[F]>) =>
    setDraft((d) => ({ ...d, [field]: listOf(d, field).map((x, i) => (i === idx ? { ...x, ...patch } : x)) }));
  const removeRow = (field: ListField, row: object) => setDraft((d) => ({ ...d, [field]: listOf(d, field).filter((x) => x !== row) }));
  // Removing a row with something in it asks first (the owner, 2026-12-12); an empty one just goes.
  const [removing, setRemoving] = useState<{ field: ListField; row: object; name: string; open: boolean } | null>(null);
  const NOUN: Record<ListField, string> = { roles: "job", projects: "project", education: "school" };
  const askRemove = <F extends ListField>(field: F, row: ListItems[F], name?: string) =>
    (isBlankRow(row) ? removeRow(field, row) : setRemoving({ field, row, name: String(name || "").trim() || `this ${NOUN[field]}`, open: true }));
  const groups = skillGroupsOf(draft);
  const setGroups = (next: EditableSkillGroup[]) => set({ skillGroups: next });

  // A block's ids: `res-roles-0-company`, `res-roles-0-up`.
  const rowId = (field: ListField, i: number) => `res-${field}-${i}`;
  const focusBox = (id: string) => setTimeout(() => {
    const el = document.getElementById(id);
    el?.focus({ preventScroll: true });
    el?.closest("[data-resume-row]")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, 0);
  // "Add" opens a new block at the foot of its list with the cursor in its first box. Only one empty block at a
  // time: with one there already, the button goes to it.
  const addRow = <F extends ListField>(field: F, item: ListItems[F], firstBox: string) => {
    const list = listOf(draft, field);
    const empty = list.findIndex(isBlankRow);
    if (empty >= 0) { focusBox(`${rowId(field, empty)}-${firstBox}`); return; }
    setDraft((d) => ({ ...d, [field]: [...listOf(d, field), item] }));
    focusBox(`${rowId(field, list.length)}-${firstBox}`);
  };
  // The arrows change the order (the first job is the one a resume opens with). The keyboard stays with the block
  // that moved: its same arrow, or the other one at the end of the list.
  const moveRow = (field: ListField, index: number, by: -1 | 1) => {
    const list = listOf(draft, field);
    const to = index + by;
    if (to < 0 || to >= list.length) return;
    setDraft((d) => {
      const next = [...listOf(d, field)];
      [next[index], next[to]] = [next[to], next[index]];
      return { ...d, [field]: next };
    });
    const edge = by < 0 ? to === 0 : to === list.length - 1;
    focusBox(`${rowId(field, to)}-${(by < 0) !== edge ? "up" : "down"}`);
  };
  /** What a list's blocks need to know of their place: numbered among the filled ones, movable among them. */
  const placeIn = <F extends ListField>(field: F) => {
    const list = listOf(draft, field);
    const filled = list.filter((x) => !isBlankRow(x)).length;
    let shown = 0;
    return {
      filled,
      of: (row: ListItems[F], i: number) => {
        const blank = isBlankRow(row);
        const n = blank ? 0 : ++shown;
        const noun = NOUN[field];
        return {
          blank,
          n,
          tag: blank ? `New ${noun}` : `${noun} ${n} of ${filled}`,
          canMove: filled > 1,
          first: i === 0,
          last: i >= list.length - 1 || isBlankRow(list[i + 1]),
        };
      },
    };
  };

  const fileInput = (
    <input ref={fileRef} type="file" className="sr-only" accept={ACCEPT} onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ""; }} />
  );

  const pasteBox = pasteOpen && (
    <div className="mt-6 space-y-3 text-left">
      <Textarea
        aria-label="LaTeX resume"
        className="font-mono"
        minHeight="min-h-[180px]"
        value={paste}
        onChange={(e) => setPaste(e.target.value)}
        placeholder="Paste your full .tex resume here"
        spellCheck={false}
        autoFocus
      />
      <div className="flex justify-end gap-3">
        <ActionButton variant="secondary" onClick={() => { setPasteOpen(false); setPaste(""); }}>Cancel</ActionButton>
        <ActionButton onClick={() => importLatex(paste)} disabled={!paste.trim()}>Continue</ActionButton>
      </div>
    </div>
  );

  // ── Reading a PDF/Word file ──
  if (view === "reading") {
    return (
      <SectionCard title={TITLE} description={ABOUT}>
        <div className="flex flex-col items-center gap-3 py-10 text-center" role="status">
          <Loader2 className="size-7 animate-spin text-gray-900" aria-hidden />
          <p className={groupTitleCls}>Reading your resume…</p>
          <p className={cn(hintCls, "mt-0")}>{readingName} · this takes about 15 seconds</p>
        </div>
      </SectionCard>
    );
  }

  // ── Editing ──
  if (view === "editing") {
    const jobs = placeIn("roles"), projects = placeIn("projects"), schools = placeIn("education");
    const skillCount = groups.reduce((n, g) => n + g.skills.length, 0);
    return (
      <>
        {/* overflow-visible, so the footer strip can stay at the foot of the window while the long form scrolls. */}
        <SectionCard
          title={origin === "import" ? "Check your resume" : "Edit your resume"}
          description={origin === "import"
            ? "Here's what we read from your file. Fix anything that looks off, then save."
            : "Changes are used for job matching and every tailored resume from now on."}
          className="overflow-visible!"
          bodyClassName="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-6"
          stickyFooter
          footer={
            <div className="flex items-center gap-3">
              <ActionButton variant="secondary" onClick={() => setView("idle")}>Cancel</ActionButton>
              <ActionButton onClick={save} loading={saving} loadingLabel="Saving…">Save resume</ActionButton>
            </div>
          }
        >
          <GroupHeader title="Summary" description="Two or three sentences about you, at the top of your resume." />
          <div className="col-span-full -mt-2">
            <AutoTextarea aria-label="Summary" value={draft.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="Two or three sentences about you" rows={3} />
          </div>

          <GroupHeader title="Experience" description="Keep your latest job first: a resume opens with it." action={<span className={countCls}>{plural(jobs.filled, "job")}</span>} />
          {(draft.roles || []).map((r, i) => {
            const at = jobs.of(r, i), id = rowId("roles", i);
            const name = [r.title, r.company].filter(Boolean).join(" at ");
            return (
              <Block key={i} id={id} tag={at.tag} extra={!at.blank && isCurrent(r) ? "Current" : undefined} name={name} noun="job" blank={at.blank} canMove={at.canMove} first={at.first} last={at.last} onMove={(by) => moveRow("roles", i, by)} onRemove={() => askRemove("roles", r, name)}>
                <FormField id={`${id}-company`} label="Company" span="sm:col-span-6">
                  <TextInput id={`${id}-company`} type="text" value={r.company || ""} onChange={(e) => setIn("roles", i, { company: e.target.value })} placeholder="e.g. Acme Corporation" />
                </FormField>
                <FormField id={`${id}-title`} label="Job title" span="sm:col-span-6">
                  <TextInput id={`${id}-title`} type="text" value={r.title || ""} onChange={(e) => setIn("roles", i, { title: e.target.value })} placeholder="e.g. Senior Analyst" />
                </FormField>
                {/* Start and End are as wide as what they hold ("Sep 2024", "Present"); the place takes the rest. */}
                <div className="col-span-full flex flex-col gap-6 sm:flex-row">
                  <FormField id={`${id}-location`} label="Location" span="min-w-0 sm:flex-1">
                    <TextInput id={`${id}-location`} type="text" value={r.location || ""} onChange={(e) => setIn("roles", i, { location: e.target.value })} placeholder="City, State" />
                  </FormField>
                  <FormField id={`${id}-start`} label="Start" span="sm:w-36 sm:shrink-0">
                    <MonthField id={`${id}-start`} value={r.startDate || ""} onChange={(v) => setIn("roles", i, { startDate: v })} placeholder="Month, year" />
                  </FormField>
                  <FormField id={`${id}-end`} label="End" span="sm:w-36 sm:shrink-0">
                    <MonthField id={`${id}-end`} value={r.endDate || ""} onChange={(v) => setIn("roles", i, { endDate: v })} placeholder="Month, year" present />
                  </FormField>
                </div>
                <BulletList label="What you did" value={r.description} onChange={(v) => setIn("roles", i, { description: v })} />
              </Block>
            );
          })}
          <AddRow onClick={() => addRow("roles", { company: "", title: "", startDate: "", endDate: "", location: "", description: "" }, "company")} empty={draft.roles?.length ? undefined : "No jobs yet."}>
            {jobs.filled ? "Add another job" : "Add job"}
          </AddRow>

          <GroupHeader
            title="Skills"
            description="Group them the way you'd like them shown, e.g. Languages, Cloud. Skills in a group are separated by commas."
            action={<span className={countCls}>{plural(skillCount, "skill")}</span>}
          />
          {groups.length > 0 && (
            <div className="col-span-full -mt-2 space-y-3">
              {groups.map((g, gi) => (
                <div key={gi} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <TextInput
                    id={`res-skills-${gi}-label`}
                    type="text"
                    aria-label={`Name of skill group ${gi + 1}`}
                    className="sm:w-48 sm:shrink-0"
                    placeholder="Group name"
                    value={g.label}
                    onChange={(e) => setGroups(groups.map((x, i) => (i === gi ? { ...x, label: e.target.value } : x)))}
                  />
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <TextInput
                      type="text"
                      aria-label={`Skills in ${g.label || `group ${gi + 1}`}`}
                      className="min-w-0 flex-1"
                      placeholder="Python, TypeScript, SQL"
                      value={g.text ?? g.skills.join(", ")}
                      onChange={(e) => setGroups(groups.map((x, i) => (i === gi ? { ...x, text: e.target.value, skills: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) } : x)))}
                    />
                    <button type="button" onClick={() => setGroups(groups.filter((_, i) => i !== gi))} className={roundBtnCls} aria-label={`Remove ${g.label || `group ${gi + 1}`}`} title="Remove group">
                      <X className="size-4" aria-hidden />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <AddRow
            onClick={() => {
              const empty = groups.findIndex((g) => !g.label.trim() && !g.skills.length);
              if (empty < 0) setGroups([...groups, { label: "", skills: [] }]);
              focusBox(`res-skills-${empty < 0 ? groups.length : empty}-label`);
            }}
            empty={groups.length ? undefined : "No skills yet."}
          >
            {groups.length ? "Add another group" : "Add group"}
          </AddRow>

          <GroupHeader title="Projects" description="Optional. Things you built outside a job." action={<span className={countCls}>{plural(projects.filled, "project")}</span>} />
          {(draft.projects || []).map((p, i) => {
            const at = projects.of(p, i), id = rowId("projects", i);
            return (
              <Block key={i} id={id} tag={at.tag} name={String(p.name || "").trim()} noun="project" blank={at.blank} canMove={at.canMove} first={at.first} last={at.last} onMove={(by) => moveRow("projects", i, by)} onRemove={() => askRemove("projects", p, p.name)}>
                <FormField id={`${id}-name`} label="Name" span="sm:col-span-6">
                  <TextInput id={`${id}-name`} type="text" value={p.name || ""} onChange={(e) => setIn("projects", i, { name: e.target.value })} placeholder="e.g. Open-source job tracker" />
                </FormField>
                <FormField id={`${id}-link`} label="Link" span="sm:col-span-6" aside="Optional">
                  <TextInput id={`${id}-link`} type="text" value={p.link || ""} onChange={(e) => setIn("projects", i, { link: e.target.value })} placeholder="github.com/you/project" />
                </FormField>
                <BulletList label="What it does" value={p.description} onChange={(v) => setIn("projects", i, { description: v })} placeholder="What it does and what you built" />
              </Block>
            );
          })}
          <AddRow onClick={() => addRow("projects", { name: "", link: "", techStack: "", description: "" }, "name")} empty={draft.projects?.length ? undefined : "No projects yet."}>
            {projects.filled ? "Add another project" : "Add project"}
          </AddRow>

          <GroupHeader
            title="Education on your resume"
            description="What your resume prints, as written here. Application forms are filled from the Education card on this page, and from this list only while that card has no schools."
            action={<span className={countCls}>{plural(schools.filled, "school")}</span>}
          />
          {(draft.education || []).map((ed, i) => {
            const at = schools.of(ed, i), id = rowId("education", i);
            return (
              <Block key={i} id={id} tag={at.tag} name={String(ed.institution || "").trim()} noun="school" blank={at.blank} canMove={at.canMove} first={at.first} last={at.last} onMove={(by) => moveRow("education", i, by)} onRemove={() => askRemove("education", ed, ed.institution)}>
                <FormField id={`${id}-institution`} label="School" span="sm:col-span-6">
                  <TextInput id={`${id}-institution`} type="text" value={ed.institution || ""} onChange={(e) => setIn("education", i, { institution: e.target.value })} placeholder="e.g. San Jose State University" />
                </FormField>
                <FormField id={`${id}-degree`} label="Degree" span="sm:col-span-6">
                  <TextInput id={`${id}-degree`} type="text" value={ed.degree || ""} onChange={(e) => setIn("education", i, { degree: e.target.value })} placeholder="e.g. Master of Science in Computer Science" />
                </FormField>
                <div className="col-span-full flex flex-col gap-6 sm:flex-row">
                  <FormField id={`${id}-location`} label="Location" span="min-w-0 sm:flex-1" aside="Optional">
                    <TextInput id={`${id}-location`} type="text" value={ed.location || ""} onChange={(e) => setIn("education", i, { location: e.target.value })} placeholder="City, State" />
                  </FormField>
                  <FormField id={`${id}-start`} label="Start" span="sm:w-36 sm:shrink-0">
                    <MonthField id={`${id}-start`} value={ed.startDate || ""} onChange={(v) => setIn("education", i, { startDate: v })} placeholder="Month, year" />
                  </FormField>
                  <FormField id={`${id}-end`} label="End" span="sm:w-36 sm:shrink-0">
                    <MonthField id={`${id}-end`} value={ed.endDate || ""} onChange={(v) => setIn("education", i, { endDate: v })} placeholder="Month, year" />
                  </FormField>
                </div>
              </Block>
            );
          })}
          <AddRow onClick={() => addRow("education", { institution: "", degree: "", startDate: "", endDate: "", location: "" }, "institution")} empty={draft.education?.length ? undefined : "No schools yet."}>
            {schools.filled ? "Add another school" : "Add school"}
          </AddRow>

          <GroupHeader title="Anything else you've done" description="Optional. Things that didn't fit on your resume. Tailored resumes can use them; nothing is ever made up." />
          <div className="col-span-full -mt-2">
            <AutoTextarea aria-label="Anything else you've done" value={draft.extraExperience} onChange={(e) => set({ extraExperience: e.target.value })} placeholder="Tools, projects, results you left out for space" rows={3} />
          </div>
        </SectionCard>

        <ConfirmDialog
          open={!!removing?.open}
          title={`Remove ${removing?.name || "this"}?`}
          confirmLabel={`Remove ${removing ? NOUN[removing.field] : ""}`.trim()}
          cancelLabel="Keep it"
          onCancel={() => setRemoving((r) => (r ? { ...r, open: false } : r))}
          onConfirm={() => {
            if (removing) removeRow(removing.field, removing.row);
            setRemoving((r) => (r ? { ...r, open: false } : r));
          }}
        >
          <p>It leaves your resume when you press Save resume. Cancel at the bottom of the editor brings it back.</p>
        </ConfirmDialog>
      </>
    );
  }

  // ── No resume yet ──
  if (!saved) {
    return (
      <SectionCard title={TITLE} description={ABOUT}>
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); importFile(e.dataTransfer.files?.[0]); }}
          onClick={() => fileRef.current?.click()}
          className="cursor-pointer rounded-sm border border-dashed border-gray-900/25 px-6 py-10 text-center transition-colors hover:border-gray-900/50 hover:bg-gray-900/[0.02]"
        >
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full border border-gray-900/15 text-gray-900">
            <Upload className="size-5" aria-hidden />
          </div>
          <p className={groupTitleCls}>Add your resume</p>
          <p className={groupDescriptionCls}>Drop a PDF or Word file here, or click to choose one</p>
          {fileInput}
        </div>
        {!pasteOpen && (
          <p className="mt-4 text-center text-sm/6 text-gray-500">
            Have it in LaTeX?{" "}
            <ActionButton variant="link" onClick={() => setPasteOpen(true)}>Paste it instead</ActionButton>
          </p>
        )}
        {pasteBox}
      </SectionCard>
    );
  }

  // ── Saved resume ──
  const name = contact.name || saved.header?.name;
  const roles = saved.roles || [];
  const thinRoles = roles.filter((r) => lines(r.description).length < 3);
  const savedGroups = skillGroupsOf(saved);
  const skillCount = savedGroups.reduce((n, g) => n + g.skills.length, 0);
  const savedSchools = saved.education || [];
  const updated = hasToDate(saved.updatedAt) ? saved.updatedAt.toDate() : (saved.savedAt instanceof Date ? saved.savedAt : null);

  return (
    <SectionCard title={TITLE} description={ABOUT} bodyClassName="grid max-w-3xl grid-cols-1 gap-x-6 gap-y-8 sm:grid-cols-6">
      {/* Whose resume it is and what is in it, with what can be done with it. */}
      <div className="col-span-full flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className={cn(groupTitleCls, "sm:truncate")}>{name || "Your resume"}</p>
          <p className={groupDescriptionCls}>
            {plural(roles.length, "job")} · {plural(skillCount, "skill")} · {plural((saved.projects || []).length, "project")} · {plural(savedSchools.length, "school")}
            {updated ? ` · updated ${updated.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DownloadMenu onPdf={() => onDownload(saved, "pdf")} onTex={() => onDownload(saved, "tex")} />
          <ActionButton onClick={() => openEditor(saved, "edit")}>Edit</ActionButton>
        </div>
      </div>

      {saved.summary && (
        <>
          <GroupHeader title="Summary" />
          <p className="col-span-full -mt-2 line-clamp-3 text-sm/6 text-gray-600">{plain(saved.summary)}</p>
        </>
      )}

      {roles.length > 0 && (
        <>
          <GroupHeader title="Experience" action={<span className={countCls}>{plural(roles.length, "job")}</span>} />
          <ul className="col-span-full -mt-2 divide-y divide-gray-900/10">
            {roles.map((r, i) => (
              <li key={i} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm/6">
                  <span className="font-medium text-gray-900">{r.title}</span>
                  <span className="text-gray-500">{r.company}</span>
                  {isCurrent(r) && <Badge className="uppercase tracking-widest">Current</Badge>}
                </span>
                <span className="shrink-0 whitespace-nowrap text-sm/6 tabular-nums text-gray-500">{[r.startDate, r.endDate].filter(Boolean).join(" – ")}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {savedSchools.length > 0 && (
        <>
          <GroupHeader title="Education on your resume" action={<span className={countCls}>{plural(savedSchools.length, "school")}</span>} />
          <ul className="col-span-full -mt-2 divide-y divide-gray-900/10">
            {savedSchools.map((ed, i) => (
              <li key={i} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <span className="min-w-0 text-sm/6">
                  <span className="font-medium text-gray-900">{ed.institution}</span>
                  {ed.degree && <span className="text-gray-500"> · {ed.degree}</span>}
                </span>
                <span className="shrink-0 whitespace-nowrap text-sm/6 tabular-nums text-gray-500">{[ed.startDate, ed.endDate].filter(Boolean).join(" – ")}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      {thinRoles.length > 0 && (
        <div className={cn("col-span-full flex flex-col gap-3 border-t pt-8 sm:flex-row sm:items-center sm:justify-between sm:gap-4", cardDividerCls)}>
          <p className="flex items-start gap-2 text-sm/6 text-gray-600">
            <Info className="mt-1 size-4 shrink-0 text-gray-900" aria-hidden />
            <span>
              {thinRoles.length === 1
                ? <><span className="font-medium text-gray-900">{thinRoles[0].company}</span> has only a line or two.</>
                : <><span className="font-medium text-gray-900">{thinRoles.length} jobs</span> have only a line or two.</>}{" "}
              More detail means better matches.
            </span>
          </p>
          <ActionButton variant="secondary" size="sm" className="self-start whitespace-nowrap sm:self-auto" onClick={() => openEditor(saved, "edit")}>Add detail</ActionButton>
        </div>
      )}

      <div className={cn("col-span-full border-t pt-8", cardDividerCls)}>
        {!pasteOpen && (
          <p className="text-sm/6 text-gray-500">
            Replace with a new version:{" "}
            <ActionButton variant="link" onClick={() => fileRef.current?.click()}>upload a file</ActionButton>
            {" or "}
            <ActionButton variant="link" onClick={() => setPasteOpen(true)}>paste LaTeX</ActionButton>
          </p>
        )}
        {fileInput}
        {pasteOpen && <p className={groupTitleCls}>Paste your LaTeX resume</p>}
        {pasteBox}
      </div>
    </SectionCard>
  );
}
