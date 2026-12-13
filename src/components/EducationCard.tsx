"use client";

// EducationCard — the Education card on the Profile page: what application forms are filled with.
//
// Four groups, each under its own heading and hairline as everywhere else on the page: Schools, Test scores,
// Certifications, High school results. A school is a block of its own inside Schools: a solid tag saying which
// school it is ("School 1 of 2", and "Latest" on the first), then its boxes. No rail down its side, no line with its
// name and no summary of the boxes (the owner, 2026-12-12: under the Schools heading it already reads as a part of
// it, and the boxes say the rest; the tag is what sets one school off from the next). Start and End are picked as
// a month of a year (kit/MonthField), in boxes as wide as "Sep 2024".
// Before 2026-12-12 a school's name was drawn like a field label, the test scores and certifications ran on from
// the last school with no heading, and nothing told the groups apart.
//
// The list itself (the owner, 2026-12-12):
//   - "Add school" is at the foot of the list, and the new school opens right above it with the cursor in its first
//     box, so it is plain where it went. Only one empty school at a time: the button goes back to the one there is.
//   - A school left empty does not stay: it goes when the person clicks or tabs away from it. It never counted as a
//     change, so nothing is saved for it (lib/education.ts cleanSchools).
//   - Removing a school that has something in it asks first. An empty one just goes.
//   - The arrows change the order. The first school is the one forms take "University", "Major" and "GPA" from.
//
// The resume has an Education section too (Your resume, Edit): that one is what the resume prints. The card says so,
// and so does the resume editor.
import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { ActionButton, Badge, FormCard, FormField, GroupHeader, SubmitButton, TextInput, Textarea, cn, hintCls } from "./kit";
// (Not part of "./kit": see the note at the top of its index.ts.)
import { ConfirmDialog } from "./kit/ConfirmDialog";
import { Dropdown, type DropdownOption } from "./kit/Dropdown";
import { MonthField } from "./kit/MonthField";
import { blankSchool, dropBlankSchools, isBlankSchool, moveSchool, schoolText, type School } from "../lib/education";
import type { ProfileForm } from "../types/profile";

const HS_RANKS: DropdownOption[] = [
  "Top 0.01% in the region", "Top 0.1% in the region", "Top 1% in the region", "Top 5% at school", "Top 10% at school",
  "Top 20% at school", "Top 50% at school", "Not a strength",
].map((value) => ({ value }));

const arrowCls =
  "flex size-8 items-center justify-center rounded-full text-gray-500 transition-colors hover:bg-gray-900/5 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-gray-900/50 disabled:pointer-events-none disabled:opacity-30";

export default function EducationCard({
  form,
  setForm,
  saving,
  onSubmit,
}: {
  form: ProfileForm;
  setForm: Dispatch<SetStateAction<ProfileForm>>;
  saving: boolean;
  onSubmit: (e?: FormEvent<HTMLFormElement>) => void;
}) {
  const schools = form.applicationEducation;
  const setSchools = (next: (list: School[]) => School[]) => setForm((f) => ({ ...f, applicationEducation: next(f.applicationEducation) }));
  const setText = (key: "satScore" | "actScore" | "certifications" | "hsEvidence" | "hsMath" | "hsLanguage") => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const filled = schools.filter((s) => !isBlankSchool(s)).length;
  const hasBlank = filled < schools.length;
  const addRef = useRef<HTMLDivElement>(null);
  // The school the person is about to remove; `open` goes first so the dialog keeps its words while it fades out.
  const [removing, setRemoving] = useState<{ school: School; name: string; open: boolean } | null>(null);

  const focusBox = (id: string) => {
    const el = document.getElementById(id);
    el?.focus({ preventScroll: true });
    el?.closest("[data-school]")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  // A new school takes the cursor once it is on the page.
  const openNew = useRef(false);
  useEffect(() => {
    if (!openNew.current) return;
    openNew.current = false;
    focusBox(`edu-${schools.length - 1}-institution`);
  }, [schools.length]);

  function addSchool() {
    const empty = schools.findIndex(isBlankSchool);
    if (empty >= 0) { focusBox(`edu-${empty}-institution`); return; }
    openNew.current = true;
    setSchools((list) => [...list, blankSchool()]);
  }

  // An empty school goes when the person leaves it. By mouse it goes on the click, after the click has done its own
  // work: taking it out as the button goes down moves the page under the pointer, and the press lands on nothing.
  const pressing = useRef(false);
  useEffect(() => {
    if (!hasBlank) return undefined;
    const down = () => { pressing.current = true; };
    const key = () => { pressing.current = false; };
    const click = (e: MouseEvent) => {
      pressing.current = false;
      const at = e.target instanceof Element ? e.target : null;
      // A click in the month picker (it is drawn outside the school, at the end of the page) is a click in the school.
      if (at?.closest("[data-school-blank], [role=dialog]") || (at && addRef.current?.contains(at))) return;
      setForm((f) => ({ ...f, applicationEducation: dropBlankSchools(f.applicationEducation) }));
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    document.addEventListener("click", click);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("click", click);
    };
  }, [hasBlank, setForm]);

  function move(index: number, by: -1 | 1) {
    setSchools((list) => moveSchool(list, index, by));
    // The keyboard stays with the school that moved: its same arrow, or the other one at the end of the list.
    const to = index + by;
    const edge = by < 0 ? to === 0 : to === schools.length - 1;
    setTimeout(() => document.getElementById(`edu-${to}-${(by < 0) !== edge ? "up" : "down"}`)?.focus(), 0);
  }

  let shown = 0;
  return (
    <>
      <FormCard
        onSubmit={onSubmit}
        title="Education"
        description="What application forms are filled with: your schools, test scores and certifications. Your resume prints its own Education section (Your resume, Edit)."
        footer={<SubmitButton loading={saving} label="Save education" />}
      >
        <GroupHeader
          title="Schools"
          description="Keep your latest school first: it answers “University”, “Major” and “GPA” when a form asks for only one."
          action={<span className="text-sm/6 tabular-nums text-gray-500">{filled} {filled === 1 ? "school" : "schools"}</span>}
        />
        {schools.map((school, i) => {
          const blank = isBlankSchool(school);
          const n = blank ? 0 : ++shown;
          const setSchool = (patch: Partial<School>) => setSchools((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          const id = (k: string) => `edu-${i}-${k}`;
          // Leaving a box writes it down properly: capitals for a school, degree or field typed with none.
          const tidyBox = (k: keyof School) => () => { const v = schoolText(k, school[k]); if (v !== school[k]) setSchool({ [k]: v }); };
          const name = school.institution.trim();
          return (
            <div
              key={i}
              data-school=""
              data-school-blank={blank ? "" : undefined}
              // By keyboard: Tab out of an empty school and it goes (the mouse is handled by the click above).
              onBlur={(e) => {
                if (!blank || pressing.current) return;
                const to = e.relatedTarget;
                if (!(to instanceof Element) || e.currentTarget.contains(to) || to.closest("[role=dialog]")) return;
                setSchools(dropBlankSchools);
              }}
              className="col-span-full scroll-my-24"
            >
              {/* Which school this is and what can be done with it, on one line; its name below, full width. */}
              <div className="flex items-center justify-between gap-3">
                <p className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge tone="dark" className="font-semibold uppercase tracking-widest">{blank ? "New school" : `School ${n} of ${filled}`}</Badge>
                  {n === 1 && filled > 1 && <Badge className="uppercase tracking-widest">Latest</Badge>}
                </p>
                <div className="-my-1 flex shrink-0 items-center gap-1">
                  {!blank && filled > 1 && (
                    <>
                      <button type="button" id={id("up")} className={arrowCls} aria-label={`Move ${name || "this school"} up`} title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                        <ChevronUp className="size-4" aria-hidden />
                      </button>
                      <button type="button" id={id("down")} className={arrowCls} aria-label={`Move ${name || "this school"} down`} title="Move down" disabled={i >= schools.length - 1 || isBlankSchool(schools[i + 1])} onClick={() => move(i, 1)}>
                        <ChevronDown className="size-4" aria-hidden />
                      </button>
                    </>
                  )}
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    aria-label={`Remove ${name || "this school"}`}
                    title="Remove"
                    icon={<X className="size-4 shrink-0" aria-hidden />}
                    className="max-sm:px-2"
                    onClick={() => (blank ? setSchools((list) => list.filter((x) => x !== school)) : setRemoving({ school, name, open: true }))}
                  >
                    <span className="max-sm:sr-only">Remove</span>
                  </ActionButton>
                </div>
              </div>
              {/* No line with the school's name under the tag (the owner, 2026-12-12): the School box just below says
                  it. Only a new school says what happens to it. */}
              {blank && <p className="mt-2 text-sm/5 text-gray-500">Left empty, it goes away when you move on.</p>}
              <div className="mt-5 grid grid-cols-1 gap-x-6 gap-y-6 sm:grid-cols-12">
                <FormField id={id("institution")} label="School" span="sm:col-span-6">
                  <TextInput id={id("institution")} type="text" placeholder="e.g. San Jose State University" value={school.institution} onChange={(e) => setSchool({ institution: e.target.value })} onBlur={tidyBox("institution")} />
                </FormField>
                <FormField id={id("degree")} label="Degree" span="sm:col-span-6">
                  <TextInput id={id("degree")} type="text" placeholder="e.g. Master of Science" value={school.degree} onChange={(e) => setSchool({ degree: e.target.value })} onBlur={tidyBox("degree")} />
                </FormField>
                {/* Start and End are as wide as what they hold, a short month and a year ("Sep 2024"), and the GPA as
                    its few characters; the field of study takes the rest of the line. */}
                <div className="col-span-full flex flex-col gap-6 sm:flex-row">
                  <FormField id={id("field")} label="Field of study" span="min-w-0 sm:flex-1">
                    <TextInput id={id("field")} type="text" placeholder="e.g. Computer Science" value={school.field} onChange={(e) => setSchool({ field: e.target.value })} onBlur={tidyBox("field")} />
                  </FormField>
                  <FormField id={id("start")} label="Start" span="sm:w-36 sm:shrink-0">
                    <MonthField id={id("start")} value={school.startDate} onChange={(v) => setSchool({ startDate: v })} placeholder="Month, year" />
                  </FormField>
                  <FormField id={id("end")} label="End" span="sm:w-36 sm:shrink-0">
                    <MonthField id={id("end")} value={school.endDate} onChange={(v) => setSchool({ endDate: v })} placeholder="Month, year" />
                  </FormField>
                  <FormField id={id("gpa")} label="GPA" span="sm:w-24 sm:shrink-0">
                    <TextInput id={id("gpa")} type="text" placeholder="3.6" value={school.gpa} onChange={(e) => setSchool({ gpa: e.target.value })} onBlur={tidyBox("gpa")} />
                  </FormField>
                </div>
              </div>
            </div>
          );
        })}
        <div ref={addRef} className="col-span-full -mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <ActionButton variant="secondary" size="sm" icon={<Plus className="size-4 shrink-0" aria-hidden />} onClick={addSchool}>
            {filled ? "Add another school" : "Add school"}
          </ActionButton>
          {!schools.length && <p className={cn(hintCls, "mt-0")}>No schools yet.</p>}
        </div>

        <GroupHeader title="Test scores" description="Leave a box empty if you never took the test." />
        <FormField id="satScore" label="SAT score" span="sm:col-span-3">
          <TextInput id="satScore" name="satScore" type="text" value={form.satScore} onChange={(e) => setText("satScore")(e.target.value)} placeholder="e.g. 1480" />
        </FormField>
        <FormField id="actScore" label="ACT score" span="sm:col-span-3">
          <TextInput id="actScore" name="actScore" type="text" value={form.actScore} onChange={(e) => setText("actScore")(e.target.value)} placeholder="e.g. 33" />
        </FormField>

        <GroupHeader title="Certifications" description="One per line." />
        <div className="col-span-full -mt-2">
          <Textarea id="certifications" name="certifications" aria-label="Certifications, one per line" rows={3} value={form.certifications} onChange={(e) => setText("certifications")(e.target.value)} placeholder="e.g. AWS Certified Solutions Architect – Associate" />
        </div>

        <GroupHeader title="High school results" description="Some forms rank each subject and ask for evidence. Answered only from here, never guessed." />
        {([["hsMath", "Mathematics"], ["hsLanguage", "Native language"]] as const).map(([key, label]) => (
          <FormField key={key} id={key} label={label} span="sm:col-span-3">
            <Dropdown id={key} value={form[key]} onChange={setText(key)} placeholder="Not set" options={HS_RANKS} />
          </FormField>
        ))}
        <FormField id="hsEvidence" label="Evidence, in your own words" hint="Marks, board, ranks, entrance exams.">
          <Textarea id="hsEvidence" name="hsEvidence" rows={3} value={form.hsEvidence} onChange={(e) => setText("hsEvidence")(e.target.value)} placeholder="For example: 12th grade, Board of Intermediate Education: 96%, 75/75 in mathematics. EAMCET rank 4,512 of about 200,000." />
        </FormField>
      </FormCard>

      <ConfirmDialog
        open={!!removing?.open}
        title={`Remove ${removing?.name || "this school"}?`}
        confirmLabel="Remove school"
        cancelLabel="Keep school"
        onCancel={() => setRemoving((r) => (r ? { ...r, open: false } : r))}
        onConfirm={() => {
          const gone = removing?.school;
          setRemoving((r) => (r ? { ...r, open: false } : r));
          setSchools((list) => list.filter((x) => x !== gone));
        }}
      >
        <p>Application forms will no longer be filled with it. The change is saved a few seconds later.</p>
        <p>Your resume keeps its own Education section: this does not change what your resume prints.</p>
      </ConfirmDialog>
    </>
  );
}
