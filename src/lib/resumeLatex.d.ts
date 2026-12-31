// Types for resumeLatex.js. That file stays plain JavaScript on purpose:
// functions/lib/resumeLatex.mjs is a byte-for-byte copy of it (checked by
// functions/test/autoApply.test.cjs).
import type { EmphasisRun, Resume, ResumeContact } from "../types";

/** Escape text for LaTeX. Unicode dashes become TeX ligatures. */
export function escapeLatex(input: unknown): string;
/** Escape, then turn **emphasis** markers into \textbf{}. */
export function richLatex(input: unknown): string;
/** The template's preamble, up to (not including) \\begin{document}. */
export function resumePreamble(name: string): string;
export function buildResumeLatex(resume: Resume | null | undefined, contact?: ResumeContact): string;
/** Split "a **b** c" into [{ text, bold }] runs for the preview and the PDF. */
export function emphasisRuns(input: unknown): EmphasisRun[];
