// Types for latexResume.js. That file stays plain JavaScript on purpose:
// scripts/import-latex-resume.mjs imports it directly with Node.
import type { ResumeEducation, ResumeHeader, ResumeProject, ResumeRole, SkillGroup } from "../types";

export interface ParsedLatexResume {
  header: ResumeHeader;
  summary: string;
  skills: string[];
  skillGroups: SkillGroup[];
  roles: ResumeRole[];
  projects: ResumeProject[];
  education: ResumeEducation[];
  certifications: string[];
  rawText: string;
}

/** LaTeX fragment → plain text (with **bold** markers). */
export function latexToText(s: unknown): string;
/** Does this text look like the JobWatch LaTeX template? */
export function looksLikeLatexResume(text: unknown): boolean;
export function parseLatexResume(tex: unknown): ParsedLatexResume;
