import { useState } from 'react';
import { Copy, Check } from 'lucide-react';

interface CopyJobIdButtonProps {
  jobId: string;
  className?: string;
}

/** Icon-only copy button for a job's id, with an accessible label and a polite "Copied" announcement for screen readers. */
export function CopyJobIdButton({ jobId, className }: CopyJobIdButtonProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jobId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable/denied -- the id is still visible to select and copy by hand.
    }
  };

  return (
    <span className={className}>
      <button
        type="button"
        onClick={handleCopy}
        aria-label="Copy job ID"
        className="inline-flex items-center text-gray-400 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500 rounded"
      >
        {copied
          ? <Check className="h-3.5 w-3.5" aria-hidden="true" />
          : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{copied ? 'Copied' : ''}</span>
    </span>
  );
}
