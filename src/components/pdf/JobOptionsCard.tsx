/**
 * JobOptionsCard
 *
 * Read-only "Job options" summary for the audit page -- the options
 * actually in effect for this job (Full Auto Mode, auto-escalate on
 * stall, Accessible EPUB, contrast/link auto-apply, alt-text auto-apply
 * threshold), from GET /pdf/:jobId/audit-result's jobOptions
 * (pdf.controller.ts). Override-editing lives in JobSettingsMenu; this is
 * just the at-a-glance record, same numbers -- also what ends up in the
 * downloaded JSON report, since that's just auditResult serialized
 * (handleDownloadReport in PdfAuditResultsPage.tsx).
 */

import { Card, CardContent } from '@/components/ui/Card';
import type { PdfAuditResult } from '@/types/pdf.types';

type JobOptions = NonNullable<PdfAuditResult['jobOptions']>;

const MODE_LABELS: Record<string, string> = {
  'guidance-only': 'Guidance only',
  disabled: 'Disabled',
  'apply-to-pdf': 'Apply to PDF',
};

function modeLabel(mode: string | undefined): string {
  if (!mode) return 'Unknown';
  return MODE_LABELS[mode] ?? mode;
}

const THRESHOLD_LABELS: Record<string, string> = {
  OFF: 'Off',
  HIGH: 'High only',
  HIGH_MEDIUM: 'High and medium',
  NEVER: 'Never',
};

function thresholdLabel(value: string): string {
  return THRESHOLD_LABELS[value] ?? value;
}

function OptionRow({ label, enabled, tenantDefault }: { label: string; enabled: boolean; tenantDefault: boolean }) {
  return (
    <div className="flex items-center justify-between py-1 text-sm">
      <span className="text-gray-600">{label}</span>
      <span className="font-medium text-gray-900">
        {enabled ? 'On' : 'Off'}
        <span className="font-normal text-gray-400"> (tenant default: {tenantDefault ? 'On' : 'Off'})</span>
      </span>
    </div>
  );
}

export function JobOptionsCard({ jobOptions }: { jobOptions: JobOptions }) {
  const { fullAutoMode, autoEscalateOnStall, produceAccessibleEpub, contrastAndLinkAutoApply, altTextAutoApplyThreshold } = jobOptions;
  const { firstPass, lastPass } = contrastAndLinkAutoApply;

  return (
    <Card>
      <CardContent className="py-4">
        <h3 className="mb-2 text-sm font-semibold text-gray-700">Job options</h3>
        <OptionRow label="Full Auto Mode" enabled={fullAutoMode.effective} tenantDefault={fullAutoMode.tenantDefault} />
        <OptionRow label="Auto-escalate on stall" enabled={autoEscalateOnStall.effective} tenantDefault={autoEscalateOnStall.tenantDefault} />
        <OptionRow label="Accessible EPUB" enabled={produceAccessibleEpub.effective} tenantDefault={produceAccessibleEpub.tenantDefault} />
        <div className="py-1 text-sm">
          <span className="text-gray-600">Contrast &amp; link auto-apply</span>
          {firstPass ? (
            <div className="mt-0.5 text-gray-900">
              <div>
                {lastPass && <span className="font-medium">First pass: </span>}
                Contrast {modeLabel(firstPass.colorContrastMode)}, link {modeLabel(firstPass.linkTextMode)}
              </div>
              {lastPass && (
                <div>
                  <span className="font-medium">Last pass: </span>
                  Contrast {modeLabel(lastPass.colorContrastMode)}, link {modeLabel(lastPass.linkTextMode)}
                  <span className="text-amber-600"> (changed mid-job)</span>
                </div>
              )}
            </div>
          ) : (
            <span className="ml-2 text-gray-400">Not yet analyzed</span>
          )}
        </div>
        <div className="flex items-center justify-between py-1 text-sm">
          <span className="text-gray-600">Alt-text auto-apply threshold</span>
          <span className="font-medium text-gray-900">
            {thresholdLabel(altTextAutoApplyThreshold.effective)}
            <span className="font-normal text-gray-400">
              {altTextAutoApplyThreshold.override === null
                ? ` (inherited, tenant default: ${thresholdLabel(altTextAutoApplyThreshold.tenantDefault)})`
                : ` (override, tenant default: ${thresholdLabel(altTextAutoApplyThreshold.tenantDefault)})`}
            </span>
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
