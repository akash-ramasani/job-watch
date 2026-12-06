// Types for jobTypes.js. That file stays plain JavaScript on purpose:
// functions/test/jobFamilies.test.cjs reads it to check the list matches the backend.
export interface JobType {
  id: string;
  label: string;
}

export const JOB_TYPES: JobType[];
export const jobTypeLabel: (id: string) => string;
