/**
 * Shared PAC 2026-shaped (11-category, Passed/Warned/Failed) entry grid and
 * read-only breakdown — used by both the job-native External PAC Report
 * (PacReportModal.tsx) and the Comparison Study trial-level upload
 * (ComparisonTrialReportPage.tsx) so the two hand-entry forms stay in
 * lockstep, per R02-F04.
 */
import { useMemo } from 'react';
import {
  PAC_CATEGORIES,
  sumPacCategoryFailed,
  sumPacCategoryPassed,
  sumPacCategoryWarned,
  parsePacCategoryDraft,
  type PacCategoryCount,
  type PacCategoryKey,
  type PacCategoryField,
  type PacCategoryDraft,
} from '@/types/pacCategories';

function PacCategoryTable({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto mb-3">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-gray-500">
            <th className="py-1 pr-2 font-medium">Category</th>
            <th className="py-1 px-2 font-medium text-center w-20">Passed</th>
            <th className="py-1 px-2 font-medium text-center w-20">Warned</th>
            <th className="py-1 px-2 font-medium text-center w-20">Failed</th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function PacCategoryEntryGrid({
  idPrefix,
  draft,
  onChange,
}: {
  idPrefix: string;
  draft: PacCategoryDraft;
  onChange: (key: PacCategoryKey, field: PacCategoryField, value: string) => void;
}) {
  const totals = useMemo(() => {
    const parsed = parsePacCategoryDraft(draft);
    if ('error' in parsed) return null;
    return {
      failed: sumPacCategoryFailed(parsed.categories),
      warned: sumPacCategoryWarned(parsed.categories),
    };
  }, [draft]);

  return (
    <div>
      <PacCategoryTable>
        {PAC_CATEGORIES.map(({ key, label }) => (
          <tr key={key} className="border-t border-gray-100">
            <td className="py-1 pr-2 text-gray-700">{label}</td>
            {(['passed', 'warned', 'failed'] as const).map((field) => (
              <td key={field} className="py-1 px-2">
                <input
                  id={`${idPrefix}-${key}-${field}`}
                  aria-label={`${label} ${field}`}
                  type="number"
                  min={0}
                  step={1}
                  value={draft[key][field]}
                  onChange={(e) => onChange(key, field, e.target.value)}
                  className="w-full px-2 py-1 text-sm border border-gray-300 rounded text-center focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </td>
            ))}
          </tr>
        ))}
      </PacCategoryTable>
      {totals && (
        <p className="text-xs text-gray-500 mb-3">
          Total Failed: <span className="font-semibold text-gray-800">{totals.failed}</span>
          {' · '}
          Total Warned: <span className="font-semibold text-gray-800">{totals.warned}</span>{' '}
          <span className="text-gray-400">(informational only, no waiver needed)</span>
        </p>
      )}
    </div>
  );
}

/** Keep old flat records readable: callers fall back to the legacy 5-field
 * grid when a report has no categories (uploaded before this change). */
export function PacCategoryBreakdown({ categories }: { categories: PacCategoryCount[] }) {
  const byKey = new Map(categories.map((c) => [c.key, c]));
  const totalPassed = sumPacCategoryPassed(categories);
  const totalWarned = sumPacCategoryWarned(categories);
  const totalFailed = sumPacCategoryFailed(categories);

  return (
    <PacCategoryTable>
      {PAC_CATEGORIES.map(({ key, label }) => {
        const c = byKey.get(key);
        return (
          <tr key={key} className="border-t border-gray-100">
            <td className="py-1 pr-2 text-gray-700">{label}</td>
            <td className="py-1 px-2 text-center tabular-nums">{c?.passed ?? '--'}</td>
            <td className="py-1 px-2 text-center tabular-nums">{c?.warned ?? '--'}</td>
            <td className="py-1 px-2 text-center tabular-nums font-medium">{c?.failed ?? '--'}</td>
          </tr>
        );
      })}
      <tr className="border-t-2 border-gray-300 font-semibold">
        <td className="py-1 pr-2">Total</td>
        <td className="py-1 px-2 text-center tabular-nums">{totalPassed}</td>
        <td className="py-1 px-2 text-center tabular-nums">{totalWarned}</td>
        <td className="py-1 px-2 text-center tabular-nums">{totalFailed}</td>
      </tr>
    </PacCategoryTable>
  );
}
