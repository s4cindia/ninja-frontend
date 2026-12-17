/**
 * PAC 2026's own 11-category report breakdown (Passed/Warned/Failed per
 * category) — shared between the job-native External PAC Report
 * (pac-report.service.ts / PacReportModal.tsx) and the Comparison Study
 * trial-level upload (comparisonStudy.types.ts / ComparisonTrialReportPage.tsx)
 * so the two hand-entry forms stay in lockstep. Backend support
 * (`categories` column + Zod schema) is proposed, not yet shipped — see the
 * R02-F04 handoff note.
 */
export type PacCategoryKey =
  | 'pdf_syntax'
  | 'fonts'
  | 'content'
  | 'embedded_files'
  | 'natural_language'
  | 'structure_elements'
  | 'structure_tree'
  | 'role_mapping'
  | 'alternative_descriptions'
  | 'metadata'
  | 'document_settings';

export const PAC_CATEGORIES: { key: PacCategoryKey; label: string }[] = [
  { key: 'pdf_syntax', label: 'PDF Syntax' },
  { key: 'fonts', label: 'Fonts' },
  { key: 'content', label: 'Content' },
  { key: 'embedded_files', label: 'Embedded Files' },
  { key: 'natural_language', label: 'Natural Language' },
  { key: 'structure_elements', label: 'Structure Elements' },
  { key: 'structure_tree', label: 'Structure Tree' },
  { key: 'role_mapping', label: 'Role Mapping' },
  { key: 'alternative_descriptions', label: 'Alternative Descriptions' },
  { key: 'metadata', label: 'Metadata' },
  { key: 'document_settings', label: 'Document Settings' },
];

export interface PacCategoryCount {
  key: PacCategoryKey;
  passed: number;
  warned: number;
  failed: number;
}

/**
 * The only number certification's PAC_FAIL_COUNT_MISSING/PAC_WAIVER_COUNT_MISMATCH
 * checks read — computed from the category rows rather than hand-typed, so an
 * operator can no longer silently mistally it. Warned is informational only
 * (no waiver requirement), so it's intentionally excluded here.
 */
export function sumPacCategoryFailed(categories: PacCategoryCount[]): number {
  return categories.reduce((sum, c) => sum + c.failed, 0);
}

export function sumPacCategoryPassed(categories: PacCategoryCount[]): number {
  return categories.reduce((sum, c) => sum + c.passed, 0);
}

export function sumPacCategoryWarned(categories: PacCategoryCount[]): number {
  return categories.reduce((sum, c) => sum + c.warned, 0);
}

export type PacCategoryField = 'passed' | 'warned' | 'failed';
export type PacCategoryDraft = Record<PacCategoryKey, Record<PacCategoryField, string>>;

export function emptyPacCategoryDraft(): PacCategoryDraft {
  const draft = {} as PacCategoryDraft;
  for (const { key } of PAC_CATEGORIES) {
    draft[key] = { passed: '', warned: '', failed: '' };
  }
  return draft;
}

/** Blank cells default to 0 -- unlike the old single required Fail field, no
 * individual cell needs to be mandatory now that the real total is computed
 * across all 11 rows. */
export function parsePacCategoryDraft(draft: PacCategoryDraft): { categories: PacCategoryCount[] } | { error: string } {
  const categories: PacCategoryCount[] = [];
  for (const { key, label } of PAC_CATEGORIES) {
    const cell = draft[key];
    const values: Record<PacCategoryField, number> = { passed: 0, warned: 0, failed: 0 };
    for (const field of ['passed', 'warned', 'failed'] as const) {
      const raw = cell[field].trim();
      if (!raw) continue;
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0) {
        return { error: `${label} ${field} must be a whole number of 0 or more.` };
      }
      values[field] = n;
    }
    categories.push({ key, ...values });
  }
  return { categories };
}
