import React, { useState, useCallback, useEffect, useRef } from "react";
import {
  Upload,
  RefreshCw,
  AlertTriangle,
  XCircle,
} from "lucide-react";
import { useDropzone } from "react-dropzone";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Spinner } from "@/components/ui/Spinner";
import { isAxiosError } from "axios";
import { api } from "@/services/api";
import { uploadService } from "@/services/upload.service";
import { epubScoreCompleteness } from "@/utils/epubScoreCompleteness";
import { ScoreIncompleteNote } from "./ScoreIncompleteNote";

/** How often a running re-audit is polled, and for how long at most. */
export const REAUDIT_POLL_MS = 5000;
export const REAUDIT_POLL_LIMIT_MS = 30 * 60 * 1000;

const EPUB_CONTENT_TYPE = "application/epub+zip";

/**
 * Starts the re-audit. The EPUB goes straight to S3 through a presigned URL (presign, PUT,
 * confirm) and the API gets its `fileId`, as for the app's other uploads: a multipart EPUB
 * upload can be rejected before it reaches the API. If presigning isn't available (500/400,
 * e.g. S3 not configured in local development), it falls back to the multipart upload, the
 * same fallback uploadService.uploadFile uses.
 */
async function startReaudit(jobId: string, file: File) {
  const reauditPath = `/epub/job/${jobId}/reaudit`;
  let presigned: Awaited<ReturnType<typeof uploadService.getPresignedUrl>>;
  try {
    presigned = await uploadService.getPresignedUrl(file.name, file.size, EPUB_CONTENT_TYPE);
  } catch (err) {
    if (isAxiosError(err) && (err.response?.status === 500 || err.response?.status === 400)) {
      const formData = new FormData();
      formData.append("file", file);
      return api.post(reauditPath, formData, { headers: { "Content-Type": "multipart/form-data" } });
    }
    throw err;
  }
  await uploadService.uploadToS3(presigned.uploadUrl, file, undefined, EPUB_CONTENT_TYPE);
  await uploadService.confirmUpload(presigned.fileId);
  return api.post(reauditPath, { fileId: presigned.fileId });
}

export interface ReauditResult {
  originalIssues: number;
  resolved: number;
  stillPending: number;
  newIssuesFound?: Array<{
    code: string;
    message: string;
    severity: string;
  }>;
  score?: number;
  /** False when Ace didn't run: the score must not be shown as a plain score. */
  scoreComplete?: boolean;
  scoreIncompleteReason?: string;

  resolvedIssueCodes?: string[];
}

/** Maps a finished re-audit response (POST, or the GET poll) to the result. */
function toReauditResult(backendData: Record<string, unknown>): ReauditResult {
  return {
    originalIssues: (backendData.originalIssues as number) ?? 0,
    resolved: (backendData.fixedIssues as number) || 0,
    stillPending: (backendData.remainingIssues as number) || 0,
    // TODO: Verify if remainingIssuesList represents new issues or unresolved issues
    newIssuesFound: (backendData.remainingIssuesList as ReauditResult["newIssuesFound"]) || [],
    score: backendData.score as number | undefined,
    scoreComplete: backendData.scoreComplete as boolean | undefined,
    scoreIncompleteReason: backendData.scoreIncompleteReason as string | undefined,
    resolvedIssueCodes: backendData.resolvedIssueCodes as string[] | undefined,
  };
}

/** The error text from an API failure; the backend sends `error` as a string or as `{ message }`. */
function apiErrorMessage(err: unknown, fallback: string): string {
  if (!err || typeof err !== "object") return fallback;
  const e = err as {
    response?: { data?: { error?: string | { message?: string }; message?: string } };
    message?: string;
  };
  const apiError = e.response?.data?.error;
  return (
    (typeof apiError === "string" ? apiError : apiError?.message) ||
    e.response?.data?.message ||
    e.message ||
    fallback
  );
}

interface ReAuditSectionProps {
  jobId: string;
  pendingCount: number;
  onReauditComplete: (result: ReauditResult) => void;
  isDemo?: boolean;
}

export const ReAuditSection: React.FC<ReAuditSectionProps> = ({
  jobId,
  pendingCount,
  onReauditComplete,
  isDemo = false,
}) => {
  const [isUploading, setIsUploading] = useState(false);
  // A re-audit the backend is still running on its worker (POST answered 202).
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<ReauditResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Polls the queued re-audit until it finishes; never reports a result before then. */
  const waitForReaudit = useCallback(
    async (reauditJobId: string): Promise<Record<string, unknown> | null> => {
      const started = Date.now();
      while (mounted.current) {
        await new Promise((resolve) => setTimeout(resolve, REAUDIT_POLL_MS));
        if (!mounted.current) return null;
        const poll = await api.get(`/epub/job/${jobId}/reaudit/${reauditJobId}`);
        if (poll.status !== 202) return poll.data.data || poll.data;
        if (Date.now() - started > REAUDIT_POLL_LIMIT_MS) {
          throw new Error("The re-audit is still running. Check back later.");
        }
      }
      return null;
    },
    [jobId],
  );

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      if (acceptedFiles.length === 0) return;

      const file = acceptedFiles[0];
      if (!file.name.toLowerCase().endsWith(".epub")) {
        setError("Please upload an EPUB file");
        return;
      }

      setIsUploading(true);
      setError(null);
      setResult(null);

      try {
        if (isDemo) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const demoResult: ReauditResult = {
            originalIssues: pendingCount,
            resolved: Math.floor(pendingCount * 0.7),
            stillPending: Math.ceil(pendingCount * 0.3),
            newIssuesFound: [],
            score: 85,
          };
          setResult(demoResult);
          onReauditComplete(demoResult);
        } else {
          const response = await startReaudit(jobId, file);

          let backendData = response.data.data || response.data;

          // 202: the re-audit runs on the worker; poll until it finishes.
          if (response.status === 202) {
            setIsUploading(false);
            setIsRunning(true);
            const finished = await waitForReaudit(backendData.reauditJobId);
            if (!finished) return; // unmounted while waiting
            backendData = finished;
          }

          const mappedResult = toReauditResult(backendData);
          setResult(mappedResult);
          onReauditComplete(mappedResult);
        }
      } catch (err) {
        console.error("Re-audit failed:", err);
        if (mounted.current) setError(apiErrorMessage(err, "Failed to analyze EPUB. Please try again."));
      } finally {
        if (mounted.current) {
          setIsUploading(false);
          setIsRunning(false);
        }
      }
    },
    [jobId, pendingCount, onReauditComplete, isDemo, waitForReaudit],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { "application/epub+zip": [".epub"] },
    maxFiles: 1,
    disabled: isUploading || isRunning,
  });

  return (
    <Card className="border-blue-200 bg-blue-50">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-blue-800">
          <RefreshCw className="h-5 w-5" />
          Re-Audit After Manual Fixes
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-gray-600">
          {pendingCount > 0 ? (
            <>
              After fixing the{" "}
              <span className="font-medium text-blue-700">{pendingCount}</span>{" "}
              pending issues manually, upload the fixed EPUB to verify the
              issues are resolved.
            </>
          ) : (
            <>
              Upload the remediated EPUB to verify all fixes and check for any
              new accessibility issues that may have been introduced.
            </>
          )}
        </p>

        <div
          {...getRootProps()}
          className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors
            ${isDragActive ? "border-blue-500 bg-blue-100" : "border-blue-300 hover:border-blue-400 bg-white"}
            ${isUploading || isRunning ? "pointer-events-none opacity-75" : ""}`}
          role="button"
          aria-label="Upload fixed EPUB file"
        >
          <input {...getInputProps()} aria-label="EPUB file upload" />
          {isUploading || isRunning ? (
            <div className="flex flex-col items-center gap-2" role="status">
              <Spinner size="md" />
              <p className="text-blue-600 font-medium">
                {isRunning ? "Re-audit running\u2026" : "Analyzing EPUB..."}
              </p>
              {isRunning && (
                <p className="text-xs text-gray-500">
                  Large books can take several minutes. You can keep this page open; the result appears here.
                </p>
              )}
            </div>
          ) : (
            <>
              <Upload className="h-10 w-10 mx-auto mb-3 text-blue-400" />
              <p className="text-gray-700 font-medium">
                {isDragActive
                  ? "Drop your EPUB here"
                  : "Drop your manually-fixed EPUB here"}
              </p>
              <p className="text-sm text-gray-500 mt-1">or click to browse</p>
            </>
          )}
        </div>

        {error && (
          <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-red-700">
            <XCircle className="h-5 w-5 flex-shrink-0" />
            <span className="text-sm">{error}</span>
          </div>
        )}

        {result && (
          <div className="p-4 bg-white rounded-lg border border-blue-200">
            <h4 className="font-medium text-gray-900 mb-3">Re-Audit Results</h4>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
              <div className="text-center p-2 bg-gray-50 rounded">
                <p className="text-xl font-bold text-gray-700">
                  {result.originalIssues}
                </p>
                <p className="text-xs text-gray-500">Original Issues</p>
              </div>
              <div className="text-center p-2 bg-green-50 rounded">
                <p className="text-xl font-bold text-green-600">
                  {result.resolved}
                </p>
                <p className="text-xs text-green-700">Resolved</p>
              </div>
              <div className="text-center p-2 bg-yellow-50 rounded">
                <p className="text-xl font-bold text-yellow-600">
                  {result.stillPending}
                </p>
                <p className="text-xs text-yellow-700">Still Pending</p>
              </div>
              <div className="text-center p-2 bg-red-50 rounded">
                <p className="text-xl font-bold text-red-600">
                  {result.newIssuesFound?.length || 0}
                </p>
                <p className="text-xs text-red-700">New Issues</p>
              </div>
            </div>

            {result.newIssuesFound && result.newIssuesFound.length > 0 && (
              <div className="mt-4 pt-4 border-t border-gray-200">
                <h5 className="text-sm font-medium text-red-700 mb-2 flex items-center gap-1">
                  <AlertTriangle className="h-4 w-4" />
                  New Issues Found
                </h5>
                <ul className="space-y-2">
                  {result.newIssuesFound.map((issue, idx) => (
                    <li key={idx} className="text-sm flex items-start gap-2">
                      <Badge variant="error" size="sm">
                        {issue.severity}
                      </Badge>
                      <span className="text-gray-700">{issue.message}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.score !== undefined && (
              <div className="mt-4 pt-4 border-t border-gray-200">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-gray-600">
                    Updated Accessibility Score
                  </span>
                  <span
                    className={`text-lg font-bold ${result.score >= 80 ? "text-green-600" : result.score >= 60 ? "text-yellow-600" : "text-red-600"}`}
                  >
                    {result.score}%
                  </span>
                </div>
                <ScoreIncompleteNote completeness={epubScoreCompleteness(result)} className="mt-1" />
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
