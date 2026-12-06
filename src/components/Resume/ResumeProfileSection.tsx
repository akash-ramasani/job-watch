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
import { useEffect, useRef, useState, type KeyboardEventHandler, type ReactNode } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { FileInput } from "@astryxdesign/core/FileInput";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { List, ListItem } from "@astryxdesign/core/List";
import { Spinner } from "@astryxdesign/core/Spinner";
import { StackItem } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Timestamp } from "@astryxdesign/core/Timestamp";
import { VStack } from "@astryxdesign/core/VStack";
import { looksLikeLatexResume, parseLatexResume } from "../../lib/latexResume";
import DownloadMenu from "./DownloadMenu";
import type { ResumeContact, ResumeEducation, ResumeProject, ResumeRole } from "../../types";
import { hasToDate, type EditableSkillGroup, type Notify, type ResumeFileFormat, type SavedResume } from "../../types/profile";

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
  label: string;
  isLabelHidden?: boolean;
  value?: string;
  onChange: (value: string) => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  placeholder?: string;
  rows?: number;
  inputRef?: (el: HTMLTextAreaElement | null) => void;
}

// TextArea that grows with its text, so a long bullet is never hidden.
function AutoTextarea({ label, isLabelHidden = false, value, onChange, onKeyDown, placeholder, rows = 1, inputRef }: AutoTextareaProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  const area = (
    <TextArea
      ref={(el) => { ref.current = el; if (inputRef) inputRef(el); }}
      label={label}
      isLabelHidden={isLabelHidden}
      value={value || ""}
      onChange={onChange}
      placeholder={placeholder}
      rows={rows}
      controlClassName="overflow-hidden"
    />
  );
  if (!onKeyDown) return area;
  // TextArea takes no key handler; keydown bubbles up from its <textarea> to this wrapper.
  return <div className="min-w-0 flex-1" onKeyDown={onKeyDown}>{area}</div>;
}

// One row per bullet, so there's no "one line per bullet" rule to learn.
// Stored as newline-separated text (the profile's `description`).
interface BulletListProps {
  /** Label of the whole list, for screen readers. */
  label: string;
  /** Newline-separated bullets. */
  value?: string;
  onChange: (value: string) => void;
  addLabel?: string;
  placeholder?: string;
}

function BulletList({ label, value, onChange, addLabel = "Add a bullet", placeholder = "What you did and the result" }: BulletListProps) {
  const items = String(value || "").split("\n");
  const list = items.length ? items : [""];
  const emit = (next: string[]) => onChange(next.join("\n"));
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);
  const focusAt = (i: number) => setTimeout(() => refs.current[i]?.focus(), 0);
  return (
    <VStack gap={2}>
      <Text type="label">{label}</Text>
      {list.map((b, i) => (
        <HStack key={i} gap={2} vAlign="start">
          <AutoTextarea
            label={`${label}, bullet ${i + 1}`}
            isLabelHidden
            inputRef={(el) => { refs.current[i] = el; }}
            value={b}
            placeholder={placeholder}
            onChange={(v) => emit(list.map((x, j) => (j === i ? v.replace(/\n/g, " ") : x)))}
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
          <IconButton
            variant="ghost"
            size="sm"
            label="Remove bullet"
            tooltip="Remove bullet"
            icon={<Icon icon={X} />}
            onClick={() => emit(list.length > 1 ? list.filter((_, j) => j !== i) : [""])}
          />
        </HStack>
      ))}
      <HStack>
        <Button variant="ghost" size="sm" icon={<Icon icon={Plus} />} label={addLabel} onClick={() => { emit([...list, ""]); focusAt(list.length); }} />
      </HStack>
    </VStack>
  );
}

function EditorSection({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <VStack gap={3} className="border-t border-border pt-6 first:border-t-0 first:pt-0">
      <HStack gap={4} vAlign="end" hAlign="between">
        <StackItem size="fill" className="min-w-0">
          <VStack gap={0.5}>
            <Heading level={5} accessibilityLevel={4}>{title}</Heading>
            {hint && <Text type="supporting" color="secondary">{hint}</Text>}
          </VStack>
        </StackItem>
        {action}
      </HStack>
      {children}
    </VStack>
  );
}

function AddButton({ onClick, label }: { onClick: () => void; label: string }) {
  return <Button variant="ghost" size="sm" icon={<Icon icon={Plus} />} label={label} onClick={onClick} />;
}

// One entry (a job, project or school) in the editor: its fields, with Remove.
function Item({ title, removeLabel, onRemove, children }: { title: string; removeLabel: string; onRemove: () => void; children: ReactNode }) {
  return (
    <VStack gap={3} className="rounded-lg border border-border p-4">
      <HStack gap={2} vAlign="center" hAlign="between">
        <Text weight="semibold" maxLines={1}>{title}</Text>
        <IconButton variant="ghost" size="sm" label={removeLabel} tooltip={removeLabel} icon={<Icon icon={Trash2} />} onClick={onRemove} />
      </HStack>
      {children}
    </VStack>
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
      await onSave(restoreBold(draft, boldRef.current));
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
  const removeAt = (field: ListField, idx: number) => setDraft((d) => ({ ...d, [field]: listOf(d, field).filter((_, i) => i !== idx) }));
  const append = <F extends ListField>(field: F, item: ListItems[F]) => setDraft((d) => ({ ...d, [field]: [...listOf(d, field), item] }));
  const groups = skillGroupsOf(draft);
  const setGroups = (next: EditableSkillGroup[]) => set({ skillGroups: next });

  const pasteBox = pasteOpen && (
    <VStack gap={3}>
      <TextArea
        label="Your LaTeX resume"
        value={paste}
        onChange={setPaste}
        placeholder="Paste your full .tex resume here"
        rows={8}
        hasSpellCheck={false}
        hasAutoFocus
        controlClassName="font-mono"
      />
      <HStack gap={2} hAlign="end">
        <Button label="Cancel" onClick={() => { setPasteOpen(false); setPaste(""); }} />
        <Button variant="primary" label="Continue" onClick={() => importLatex(paste)} isDisabled={!paste.trim()} />
      </HStack>
    </VStack>
  );

  // ── Reading a PDF/Word file ──
  if (view === "reading") {
    return (
      <VStack gap={3} hAlign="center" className="rounded-lg border border-border py-14 text-center">
        <Spinner size="xl" aria-label="Reading your resume" />
        <Text weight="semibold">Reading your resume…</Text>
        <Text type="supporting" color="secondary">{readingName} · this takes about 15 seconds</Text>
      </VStack>
    );
  }

  // ── Editing ──
  if (view === "editing") {
    return (
      <VStack gap={0} className="rounded-lg border border-border">
        <VStack gap={0.5} className="border-b border-border px-4 py-4 sm:px-6">
          <Heading level={4} accessibilityLevel={3}>{origin === "import" ? "Check your resume" : "Edit your resume"}</Heading>
          <Text type="supporting" color="secondary">
            {origin === "import"
              ? "Here's what we read from your file. Fix anything that looks off, then save."
              : "Changes are used for job matching and every tailored resume from now on."}
          </Text>
        </VStack>

        <VStack gap={6} className="px-4 py-6 sm:px-6">
          <EditorSection title="Summary">
            <AutoTextarea label="Summary" isLabelHidden value={draft.summary} onChange={(v) => set({ summary: v })} placeholder="Two or three sentences about you" rows={3} />
          </EditorSection>

          <EditorSection
            title="Experience"
            action={<AddButton label="Add job" onClick={() => append("roles", { company: "", title: "", startDate: "", endDate: "", location: "", description: "" })} />}
          >
            {(draft.roles || []).map((r, i) => (
              <Item key={i} title={[r.title, r.company].filter(Boolean).join(" · ") || `Job ${i + 1}`} removeLabel="Remove job" onRemove={() => removeAt("roles", i)}>
                <Grid columns={{ minWidth: 200, max: 2 }} gap={3}>
                  <TextInput label="Company" value={r.company || ""} onChange={(v) => setIn("roles", i, { company: v })} />
                  <TextInput label="Job title" value={r.title || ""} onChange={(v) => setIn("roles", i, { title: v })} />
                  <TextInput label="Start" value={r.startDate || ""} onChange={(v) => setIn("roles", i, { startDate: v })} placeholder="Jan 2022" />
                  <TextInput label="End" value={r.endDate || ""} onChange={(v) => setIn("roles", i, { endDate: v })} placeholder="Present" />
                </Grid>
                <TextInput label="Location" value={r.location || ""} onChange={(v) => setIn("roles", i, { location: v })} placeholder="City, State" />
                <BulletList label="What you did" value={r.description} onChange={(v) => setIn("roles", i, { description: v })} />
              </Item>
            ))}
            {!draft.roles?.length && <Text type="supporting" color="secondary">No jobs yet.</Text>}
          </EditorSection>

          <EditorSection
            title="Skills"
            hint="Group them the way you'd like them shown, e.g. Languages, Cloud."
            action={<AddButton label="Add group" onClick={() => setGroups([...groups, { label: "", skills: [] }])} />}
          >
            {groups.map((g, gi) => (
              <HStack key={gi} gap={2} vAlign="end" wrap="wrap">
                <StackItem className="w-full sm:w-44">
                  <TextInput
                    label="Group name"
                    isLabelHidden={gi > 0}
                    placeholder="Group name"
                    value={g.label}
                    onChange={(v) => setGroups(groups.map((x, i) => (i === gi ? { ...x, label: v } : x)))}
                  />
                </StackItem>
                <StackItem size="fill" className="min-w-0 basis-48">
                  <TextInput
                    label="Skills, separated by commas"
                    isLabelHidden={gi > 0}
                    placeholder="Python, TypeScript, SQL"
                    value={g.text ?? g.skills.join(", ")}
                    onChange={(v) => setGroups(groups.map((x, i) => (i === gi ? { ...x, text: v, skills: v.split(",").map((t) => t.trim()).filter(Boolean) } : x)))}
                  />
                </StackItem>
                <IconButton variant="ghost" label="Remove group" tooltip="Remove group" icon={<Icon icon={Trash2} />} onClick={() => setGroups(groups.filter((_, i) => i !== gi))} />
              </HStack>
            ))}
            {!groups.length && <Text type="supporting" color="secondary">No skills yet.</Text>}
          </EditorSection>

          <EditorSection
            title="Projects"
            action={<AddButton label="Add project" onClick={() => append("projects", { name: "", link: "", techStack: "", description: "" })} />}
          >
            {(draft.projects || []).map((p, i) => (
              <Item key={i} title={p.name || `Project ${i + 1}`} removeLabel="Remove project" onRemove={() => removeAt("projects", i)}>
                <Grid columns={{ minWidth: 200, max: 2 }} gap={3}>
                  <TextInput label="Name" value={p.name || ""} onChange={(v) => setIn("projects", i, { name: v })} />
                  <TextInput label="Link" isOptional value={p.link || ""} onChange={(v) => setIn("projects", i, { link: v })} placeholder="github.com/you/project" />
                </Grid>
                <BulletList label="What it does" value={p.description} onChange={(v) => setIn("projects", i, { description: v })} placeholder="What it does and what you built" />
              </Item>
            ))}
            {!draft.projects?.length && <Text type="supporting" color="secondary">No projects yet.</Text>}
          </EditorSection>

          <EditorSection
            title="Education"
            action={<AddButton label="Add school" onClick={() => append("education", { institution: "", degree: "", startDate: "", endDate: "", location: "" })} />}
          >
            {(draft.education || []).map((ed, i) => (
              <Item key={i} title={ed.institution || `School ${i + 1}`} removeLabel="Remove school" onRemove={() => removeAt("education", i)}>
                <Grid columns={{ minWidth: 200, max: 2 }} gap={3}>
                  <TextInput label="School" value={ed.institution || ""} onChange={(v) => setIn("education", i, { institution: v })} />
                  <TextInput label="Degree" value={ed.degree || ""} onChange={(v) => setIn("education", i, { degree: v })} />
                  <TextInput label="Location" isOptional value={ed.location || ""} onChange={(v) => setIn("education", i, { location: v })} />
                  <TextInput label="Years" isOptional value={[ed.startDate, ed.endDate].filter(Boolean).join(" - ")} onChange={(v) => { const [a, b] = v.split(/\s*-\s*/); setIn("education", i, { startDate: a || "", endDate: b || "" }); }} placeholder="2018 - 2022" />
                </Grid>
              </Item>
            ))}
            {!draft.education?.length && <Text type="supporting" color="secondary">No schools yet.</Text>}
          </EditorSection>

          <EditorSection title="Anything else you've done" hint="Optional. Things that didn't fit on your resume. Tailored resumes can use them; nothing is ever made up.">
            <AutoTextarea label="Anything else you've done" isLabelHidden value={draft.extraExperience} onChange={(v) => set({ extraExperience: v })} placeholder="Tools, projects, results you left out for space" rows={3} />
          </EditorSection>
        </VStack>

        <HStack gap={2} hAlign="end" className="sticky bottom-0 z-10 rounded-b-lg border-t border-border bg-body px-4 py-4 sm:px-6">
          <Button label="Cancel" onClick={() => setView("idle")} />
          <Button variant="primary" label="Save resume" onClick={save} isLoading={saving} />
        </HStack>
      </VStack>
    );
  }

  // ── No resume yet ──
  if (!saved) {
    return (
      <VStack gap={3}>
        <FileInput
          mode="dropzone"
          label="Add your resume"
          description="Drop a PDF or Word file here, or click to choose one"
          accept={ACCEPT}
          value={null}
          onChange={(files) => importFile(Array.isArray(files) ? files[0] : files)}
        />
        {!pasteOpen && (
          <HStack gap={1} vAlign="center" hAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">Have it in LaTeX?</Text>
            <Button variant="ghost" size="sm" label="Paste it instead" onClick={() => setPasteOpen(true)} />
          </HStack>
        )}
        {pasteBox}
      </VStack>
    );
  }

  // ── Saved resume ──
  const name = contact.name || saved.header?.name;
  const roles = saved.roles || [];
  const thinRoles = roles.filter((r) => lines(r.description).length < 3);
  const skillCount = skillGroupsOf(saved).reduce((n, g) => n + g.skills.length, 0);
  const updated = hasToDate(saved.updatedAt) ? saved.updatedAt.toDate() : (saved.savedAt instanceof Date ? saved.savedAt : null);

  return (
    <VStack gap={5}>
      <VStack gap={4}>
        <HStack gap={3} vAlign="start" hAlign="between" wrap="wrap">
          <StackItem size="fill" className="min-w-0 basis-56">
            <VStack gap={0.5}>
              <Heading level={4} accessibilityLevel={3} maxLines={1}>{name || "Your resume"}</Heading>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {roles.length} {roles.length === 1 ? "job" : "jobs"} · {skillCount} skills · {(saved.projects || []).length} projects
                {updated ? <> · updated <Timestamp value={updated.getTime()} format="date" /></> : null}
              </Text>
            </VStack>
          </StackItem>
          <HStack gap={2} vAlign="center">
            <DownloadMenu onPdf={() => onDownload(saved, "pdf")} onTex={() => onDownload(saved, "tex")} />
            <Button variant="primary" label="Edit" onClick={() => openEditor(saved, "edit")} />
          </HStack>
        </HStack>

        {saved.summary && <Text color="secondary" maxLines={2}>{plain(saved.summary)}</Text>}

        {roles.length > 0 && (
          <List density="compact" hasDividers edge="flush">
            {roles.slice(0, 4).map((r, i) => (
              <ListItem
                key={i}
                label={<><Text weight="semibold">{r.title}</Text><Text color="secondary"> · {r.company}</Text></>}
                endContent={<Text type="supporting" color="secondary" hasTabularNumbers textWrap="nowrap">{[r.startDate, r.endDate].filter(Boolean).join(" – ")}</Text>}
              />
            ))}
            {roles.length > 4 && <ListItem label={<Text type="supporting" color="secondary">and {roles.length - 4} more</Text>} />}
          </List>
        )}

        {thinRoles.length > 0 && (
          <Banner
            status="warning"
            collapsible={false}
            title={thinRoles.length === 1
              ? `${thinRoles[0].company} has only a line or two.`
              : `${thinRoles.length} jobs have only a line or two.`}
            description="More detail means better matches."
            endContent={<Button size="sm" label="Add detail" onClick={() => openEditor(saved, "edit")} />}
          />
        )}
      </VStack>

      {!pasteOpen && (
        <VStack gap={2}>
          <FileInput
            label="Replace with a new version"
            description="Upload a PDF, Word, text or .tex file."
            placeholder="Upload a file"
            accept={ACCEPT}
            value={null}
            onChange={(files) => importFile(Array.isArray(files) ? files[0] : files)}
          />
          <HStack gap={1} vAlign="center" wrap="wrap">
            <Text type="supporting" color="secondary">Or</Text>
            <Button variant="ghost" size="sm" label="Paste LaTeX" onClick={() => setPasteOpen(true)} />
          </HStack>
        </VStack>
      )}
      {pasteBox}
    </VStack>
  );
}
