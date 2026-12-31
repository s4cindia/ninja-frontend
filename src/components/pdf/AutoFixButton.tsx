import { useState } from 'react';
import { Button } from '../ui/Button';
import { Loader2, Wand2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { usePdfAutoRemediation } from '../../hooks/usePdfRemediation';
import { isAutoModeLockHeldError, ANOTHER_FIX_RUNNING_MESSAGE } from '../../services/api';

interface AutoFixButtonProps {
  jobId: string;
  autoFixableCount: number;
  onSuccess?: () => void;
}

export function AutoFixButton({ jobId, autoFixableCount, onSuccess }: AutoFixButtonProps) {
  const [isExecuting, setIsExecuting] = useState(false);
  const { executeAutoFix, isLoading } = usePdfAutoRemediation();

  const handleAutoFix = async () => {
    // Declared outside the try so the catch below can still update (rather
    // than leave stuck forever) the same loading toast on a thrown error.
    const toastId = toast.loading(`Fixing ${autoFixableCount} issues automatically...`);
    try {
      setIsExecuting(true);

      const result = await executeAutoFix(jobId);

      if (result.success) {
        toast.success(
          `Successfully fixed ${result.completedTasks} of ${result.totalTasks} issues`,
          { id: toastId }
        );
        onSuccess?.();
      } else {
        toast.error(result.error || 'Auto-fix failed', {
          id: toastId,
        });
      }
    } catch (error) {
      toast.error(
        isAutoModeLockHeldError(error) ? ANOTHER_FIX_RUNNING_MESSAGE : 'Failed to run auto-fix',
        { id: toastId }
      );
    } finally {
      setIsExecuting(false);
    }
  };

  return (
    <Button
      onClick={handleAutoFix}
      disabled={isLoading || isExecuting || autoFixableCount === 0}
      variant="primary"
      size="lg"
    >
      {isExecuting ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Fixing...
        </>
      ) : (
        <>
          <Wand2 className="mr-2 h-4 w-4" />
          Fix Automatically ({Number(autoFixableCount) || 0})
        </>
      )}
    </Button>
  );
}
