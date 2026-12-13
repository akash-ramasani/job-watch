"use client";

// ResumeProfileSection — the "Your resume" card on the Profile page.
//
// One thing on screen at a time:
//   empty    → "Add your resume" (drop a file, or paste LaTeX)
//   reading  → spinner while a PDF/Word file is read
//   saved    → a short preview + Edit / Download / Replace
//   editing  → a plain form with one Save button
//
// Persistence lives in the parent: onReadFile (PDF/Word → fields),
// onSave (fields → Firestore), onDownload(saved, "pdf" | "tex"). LaTeX is
// parsed right here, so pasting it needs no server round-trip.
import { useRef, useState, type ChangeEventHandler, type KeyboardEventHandler, type ReactNode } from "react";
import { looksLikeLatexResume, parseLatexResume } from "../../lib/latexResume";
import DownloadMenu from "./DownloadMenu";
import { Loader2, Plus, TriangleAlert, Upload, X } from "lucide-react";
import { ActionButton, TextInput, Textarea, cardDividerCls, cn, groupDescriptionCls, groupTitleCls, labelCls } from "../kit";
// (Not part of "../kit": see the note at the top of its index.ts.)
import { ConfirmDialog } from "../kit/ConfirmDialog";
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
interface AutoTextareaProps {
  value?: string;
  onChange: ChangeEventHandler<HTMLTextAreaElement>;
  onKeyDown?: KeyboardEventHandler<HTMLTextAreaElement>;
  placeholder?: string;
  className?: string;
  rows?: number;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
}

function AutoTextarea({ value, onChange, onKeyDown, placeholder, className = "", rows = 1, inputRef }: AutoTextareaProps) {
  return (
    <Textarea
      ref={inputRef}
      autoGrow
      minHeight="min-h-0"
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      rows={rows}
      className={className}
    />
  );
}

// One row per bullet, so there's no "one line per bullet" rule to learn.
// Stored as newline-separated text (the profile's `description`).
interface BulletListProps {
  /** Newline-separated bullets. */
  value?: string;
  onChange: (value: string) => void;
  addLabel?: string;
  placeholder?: string;
}

function BulletList({ value, onChange, addLabel = "Add a bullet", placeholder = "What you did and the result" }: BulletListProps) {
  const items = String(value || "").split("\n");
  const list = items.length ? items : [""];
  const emit = (next: string[]) => onChange(next.join("\n"));
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const focusAt = (i: number) => setTimeout(() => refs.current[i]?.focus(), 0);
  return (
    <div className="space-y-2">
      {list.map((b, i) => (
        <div key={i} className="flex items-start gap-2">
          <span className="mt-2.5 h-1.5 w-1.5 rounded-full bg-gray-400 flex-shrink-0" aria-hidden="true" />
          <AutoTextarea
            inputRef={(el) => { refs.current[i] = el; }}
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
          <button
            type="button"
            onClick={() => emit(list.length > 1 ? list.filter((_, j) => j !== i) : [""])}
            className="mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-500"
            aria-label="Remove bullet"
            title="Remove bullet"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ))}
      <ActionButton variant="link" icon={<Plus className="size-4 shrink-0" aria-hidden />} onClick={() => { emit([...list, ""]); focusAt(list.length); }} className="ml-3.5">
        {addLabel}
      </ActionButton>
    </div>
  );
}

interface FieldProps {
  label: string;
  value?: string;
  onChange: ChangeEventHandler<HTMLInputElement>;
  placeholder?: string;
  className?: string;
}

function Field({ label, value, onChange, placeholder, className = "" }: FieldProps) {
  return (
    <label className={cn("block", className)}>
      <span className={labelCls}>{label}</span>
      <TextInput type="text" value={value || ""} onChange={onChange} placeholder={placeholder} className="mt-2" />
    </label>
  );
}

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={cn("border-t pt-8", cardDividerCls)}>
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h3 className={groupTitleCls}>{title}</h3>
          {hint && <p className={groupDescriptionCls}>{hint}</p>}
        </div>
        {action}
      </div>
      <div className="space-y-6">{children}</div>
    </section>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <ActionButton variant="link" icon={<Plus className="size-4 shrink-0" aria-hidden />} onClick={onClick} className="whitespace-nowrap">
      {children}
    </ActionButton>
  );
}

function Item({ onRemove, children }: { onRemove: () => void; children: ReactNode }) {
  return (
    // No box: rows in a list are split by a hairline.
    <div className="border-t border-gray-100 pt-6 first:border-t-0 first:pt-0">
      <div className="relative pr-10">
        <button
          type="button"
          onClick={onRemove}
          className="absolute right-0 top-0 flex size-7 items-center justify-center rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-500"
          aria-label="Remove"
          title="Remove"
        >
          <X className="size-4" aria-hidden />
        </button>
        {children}
      </div>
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
  const append = <F extends ListField>(field: F, item: ListItems[F]) => setDraft((d) => ({ ...d, [field]: [...listOf(d, field), item] }));
  const groups = skillGroupsOf(draft);
  const setGroups = (next: EditableSkillGroup[]) => set({ skillGroups: next });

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
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <Loader2 className="size-7 animate-spin text-neutral-900" aria-hidden />
        <p className={groupTitleCls}>Reading your resume…</p>
        <p className="text-xs text-gray-500">{readingName} · this takes about 15 seconds</p>
      </div>
    );
  }

  // ── Editing ──
  if (view === "editing") {
    return (
      <div>
        <div>
          <p className={groupTitleCls}>{origin === "import" ? "Check your resume" : "Edit your resume"}</p>
          <p className={groupDescriptionCls}>
            {origin === "import"
              ? "Here's what we read from your file. Fix anything that looks off, then save."
              : "Changes are used for job matching and every tailored resume from now on."}
          </p>
        </div>

        <div className="mt-8 space-y-8">
          <Section title="Summary">
            <AutoTextarea value={draft.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="Two or three sentences about you" rows={3} />
          </Section>

          <Section
            title="Experience"
            action={<AddButton onClick={() => append("roles", { company: "", title: "", startDate: "", endDate: "", location: "", description: "" })}>Add job</AddButton>}
          >
            {(draft.roles || []).map((r, i) => (
              <Item key={i} onRemove={() => askRemove("roles", r, [r.title, r.company].filter(Boolean).join(" at "))}>
                <div className="grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-2">
                  <Field label="Company" value={r.company} onChange={(e) => setIn("roles", i, { company: e.target.value })} />
                  <Field label="Job title" value={r.title} onChange={(e) => setIn("roles", i, { title: e.target.value })} />
                  <Field label="Start" value={r.startDate} onChange={(e) => setIn("roles", i, { startDate: e.target.value })} placeholder="Jan 2022" />
                  <Field label="End" value={r.endDate} onChange={(e) => setIn("roles", i, { endDate: e.target.value })} placeholder="Present" />
                  <Field label="Location" value={r.location} onChange={(e) => setIn("roles", i, { location: e.target.value })} placeholder="City, State" className="sm:col-span-2" />
                </div>
                <div className="mt-6">
                  <span className={cn(labelCls, "mb-2")}>What you did</span>
                  <BulletList value={r.description} onChange={(v) => setIn("roles", i, { description: v })} />
                </div>
              </Item>
            ))}
            {!draft.roles?.length && <p className="text-xs text-gray-500">No jobs yet.</p>}
          </Section>

          <Section
            title="Skills"
            hint="Group them the way you'd like them shown, e.g. Languages, Cloud."
            action={<AddButton onClick={() => setGroups([...groups, { label: "", skills: [] }])}>Add group</AddButton>}
          >
            {groups.map((g, gi) => (
              <div key={gi} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <TextInput
                  type="text"
                  aria-label="Group name"
                  className="sm:w-44"
                  placeholder="Group name"
                  value={g.label}
                  onChange={(e) => setGroups(groups.map((x, i) => (i === gi ? { ...x, label: e.target.value } : x)))}
                />
                <TextInput
                  type="text"
                  aria-label="Skills in this group"
                  className="flex-1"
                  placeholder="Python, TypeScript, SQL"
                  value={g.text ?? g.skills.join(", ")}
                  onChange={(e) => setGroups(groups.map((x, i) => (i === gi ? { ...x, text: e.target.value, skills: e.target.value.split(",").map((t) => t.trim()).filter(Boolean) } : x)))}
                />
                <button type="button" onClick={() => setGroups(groups.filter((_, i) => i !== gi))} className="flex size-8 shrink-0 items-center justify-center self-end rounded-sm text-gray-400 hover:bg-red-50 hover:text-red-500 sm:self-auto" aria-label="Remove group" title="Remove group"><X className="size-4" aria-hidden /></button>
              </div>
            ))}
            {!groups.length && <p className="text-xs text-gray-500">No skills yet.</p>}
          </Section>

          <Section
            title="Projects"
            action={<AddButton onClick={() => append("projects", { name: "", link: "", techStack: "", description: "" })}>Add project</AddButton>}
          >
            {(draft.projects || []).map((p, i) => (
              <Item key={i} onRemove={() => askRemove("projects", p, p.name)}>
                <div className="grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-2">
                  <Field label="Name" value={p.name} onChange={(e) => setIn("projects", i, { name: e.target.value })} />
                  <Field label="Link (optional)" value={p.link} onChange={(e) => setIn("projects", i, { link: e.target.value })} placeholder="github.com/you/project" />
                </div>
                <div className="mt-6">
                  <span className={cn(labelCls, "mb-2")}>What it does</span>
                  <BulletList value={p.description} onChange={(v) => setIn("projects", i, { description: v })} placeholder="What it does and what you built" />
                </div>
              </Item>
            ))}
            {!draft.projects?.length && <p className="text-xs text-gray-500">No projects yet.</p>}
          </Section>

          <Section
            title="Education on your resume"
            hint="What your resume prints, as written here. Application forms are filled from the Education card on this page, and from this list only while that card has no schools."
            action={<AddButton onClick={() => append("education", { institution: "", degree: "", startDate: "", endDate: "", location: "" })}>Add school</AddButton>}
          >
            {(draft.education || []).map((ed, i) => (
              <Item key={i} onRemove={() => askRemove("education", ed, ed.institution)}>
                <div className="grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-2">
                  <Field label="School" value={ed.institution} onChange={(e) => setIn("education", i, { institution: e.target.value })} />
                  <Field label="Degree" value={ed.degree} onChange={(e) => setIn("education", i, { degree: e.target.value })} />
                  <Field label="Location (optional)" value={ed.location} onChange={(e) => setIn("education", i, { location: e.target.value })} />
                  <Field label="Years (optional)" value={[ed.startDate, ed.endDate].filter(Boolean).join(" - ")} onChange={(e) => { const [a, b] = e.target.value.split(/\s*-\s*/); setIn("education", i, { startDate: a || "", endDate: b || "" }); }} placeholder="2018 - 2022" />
                </div>
              </Item>
            ))}
            {!draft.education?.length && <p className="text-xs text-gray-500">No schools yet.</p>}
          </Section>

          <Section title="Anything else you've done" hint="Optional. Things that didn't fit on your resume. Tailored resumes can use them; nothing is ever made up.">
            <AutoTextarea value={draft.extraExperience} onChange={(e) => set({ extraExperience: e.target.value })} placeholder="Tools, projects, results you left out for space" rows={3} />
          </Section>

        </div>

        {/* Sticks to the bottom of the viewport while the editor scrolls; it
            bleeds to the card's edges so it reads as the card's own strip. */}
        <div className={cn("sticky bottom-0 z-10 -mx-4 mt-8 flex items-center justify-end gap-3 border-t bg-white px-4 py-4 sm:-mx-8 sm:px-8", cardDividerCls)}>
          <ActionButton variant="secondary" onClick={() => setView("idle")}>Cancel</ActionButton>
          <ActionButton onClick={save} loading={saving} loadingLabel="Saving…">Save resume</ActionButton>
        </div>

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
      </div>
    );
  }

  // ── No resume yet ──
  if (!saved) {
    return (
      <div>
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); importFile(e.dataTransfer.files?.[0]); }}
          onClick={() => fileRef.current?.click()}
          className="cursor-pointer rounded-xl border border-dashed border-gray-300 px-6 py-10 text-center transition-colors hover:border-neutral-400 hover:bg-neutral-100/30"
        >
          <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-xl bg-neutral-100 text-neutral-900">
            <Upload className="size-6" aria-hidden />
          </div>
          <p className={groupTitleCls}>Add your resume</p>
          <p className="mt-1 text-xs text-gray-500">Drop a PDF or Word file here, or click to choose one</p>
          {fileInput}
        </div>
        {!pasteOpen && (
          <p className="mt-3 text-center text-sm/6 text-gray-500">
            Have it in LaTeX?{" "}
            <ActionButton variant="link" onClick={() => setPasteOpen(true)}>Paste it instead</ActionButton>
          </p>
        )}
        {pasteBox}
      </div>
    );
  }

  // ── Saved resume ──
  const name = contact.name || saved.header?.name;
  const roles = saved.roles || [];
  const thinRoles = roles.filter((r) => lines(r.description).length < 3);
  const skillCount = skillGroupsOf(saved).reduce((n, g) => n + g.skills.length, 0);
  const updated = hasToDate(saved.updatedAt) ? saved.updatedAt.toDate() : (saved.savedAt instanceof Date ? saved.savedAt : null);

  return (
    <div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p className={cn(groupTitleCls, "sm:truncate")}>{name || "Your resume"}</p>
          <p className="mt-0.5 text-xs text-gray-500">
            {roles.length} {roles.length === 1 ? "job" : "jobs"} · {skillCount} skills · {(saved.projects || []).length} projects
            {updated ? ` · updated ${updated.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <DownloadMenu onPdf={() => onDownload(saved, "pdf")} onTex={() => onDownload(saved, "tex")} />
          <ActionButton onClick={() => openEditor(saved, "edit")}>Edit</ActionButton>
        </div>
      </div>

      {saved.summary && <p className="mt-4 line-clamp-2 text-sm/6 text-gray-600">{plain(saved.summary)}</p>}

      {roles.length > 0 && (
        <ul className="mt-4 space-y-1.5">
          {roles.slice(0, 4).map((r, i) => (
            <li key={i} className="flex flex-col gap-0.5 text-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
              <span className="min-w-0 sm:truncate">
                <span className="font-semibold text-gray-900">{r.title}</span>
                <span className="text-gray-500"> · {r.company}</span>
              </span>
              <span className="whitespace-nowrap text-xs text-gray-500">{[r.startDate, r.endDate].filter(Boolean).join(" – ")}</span>
            </li>
          ))}
          {roles.length > 4 && <li className="text-xs text-gray-500">and {roles.length - 4} more</li>}
        </ul>
      )}

      {thinRoles.length > 0 && (
        <div className={cn("mt-6 flex flex-col gap-2 border-t pt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-4", cardDividerCls)}>
          <p className="flex items-start gap-2 text-sm/6 text-amber-800">
            <TriangleAlert className="mt-1 size-4 shrink-0 text-amber-700" aria-hidden />
            <span>
              {thinRoles.length === 1
                ? <><span className="font-semibold">{thinRoles[0].company}</span> has only a line or two.</>
                : <><span className="font-semibold">{thinRoles.length} jobs</span> have only a line or two.</>}{" "}
              More detail means better matches.
            </span>
          </p>
          <ActionButton variant="link" className="self-start whitespace-nowrap sm:self-auto" onClick={() => openEditor(saved, "edit")}>Add detail</ActionButton>
        </div>
      )}

      {!pasteOpen && (
        <p className={cn("mt-6 border-t pt-6 text-sm/6 text-gray-500", cardDividerCls)}>
          Replace with a new version:{" "}
          <ActionButton variant="link" onClick={() => fileRef.current?.click()}>upload a file</ActionButton>
          {" or "}
          <ActionButton variant="link" onClick={() => setPasteOpen(true)}>paste LaTeX</ActionButton>
          {fileInput}
        </p>
      )}
      {pasteBox}
    </div>
  );
}
