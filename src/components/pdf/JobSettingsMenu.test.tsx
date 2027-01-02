import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { JobSettingsMenu } from './JobSettingsMenu';
import { pdfAutoModeService } from '@/services/pdfAutoMode.service';
import { epubFromPdfService } from '@/services/epub-from-pdf.service';
import { metadataState } from './epub/testFixtures';
import { SYNTHETIC_ISBN_A, SYNTHETIC_ISBN_B, withWrongCheckDigit } from '@/test/synthetic-isbn';
import { AxiosError, AxiosHeaders } from 'axios';
import type { AltTextAutoApplyThreshold } from '@/types/pdfAutoMode.types';

vi.mock('@/services/pdfAutoMode.service', () => ({
  pdfAutoModeService: { getJobSettings: vi.fn(), updateJobSettings: vi.fn(), updateJobEpubSettings: vi.fn() },
}));

// The print ISBN is read from GET /epub-metadata (Phase 2).
vi.mock('@/services/epub-from-pdf.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/epub-from-pdf.service')>('@/services/epub-from-pdf.service');
  return { ...actual, epubFromPdfService: { getEpubMetadata: vi.fn() } };
});

vi.mock('react-hot-toast', () => ({
  default: { error: vi.fn(), success: vi.fn() },
}));

const mockService = vi.mocked(pdfAutoModeService);

function renderMenu(props: Partial<Parameters<typeof JobSettingsMenu>[0]> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <JobSettingsMenu
        jobId="job-1"
        onGenerateAcr={vi.fn()}
        generateAcrPending={false}
        {...props}
      />
    </QueryClientProvider>
  );
}

function settings(overrides: {
  fullAutoMode?: Partial<{ override: boolean | null; tenantDefault: boolean; effective: boolean }>;
  autoEscalateOnStall?: Partial<{ override: boolean | null; tenantDefault: boolean; effective: boolean }>;
  fullQC?: Partial<{ override: boolean | null; tenantDefault: boolean; effective: boolean }>;
  altTextAutoApplyThreshold?: Partial<{
    override: AltTextAutoApplyThreshold | null;
    tenantDefault: AltTextAutoApplyThreshold;
    effective: AltTextAutoApplyThreshold;
  }> | null;
} = {}) {
  return {
    fullAutoMode: { override: null, tenantDefault: false, effective: false, ...overrides.fullAutoMode },
    autoEscalateOnStall: { override: null, tenantDefault: false, effective: false, ...overrides.autoEscalateOnStall },
    fullQC: { override: null, tenantDefault: false, effective: false, ...overrides.fullQC },
    ...(overrides.altTextAutoApplyThreshold === null
      ? {}
      : {
          altTextAutoApplyThreshold: {
            override: null,
            tenantDefault: 'OFF' as AltTextAutoApplyThreshold,
            effective: 'OFF' as AltTextAutoApplyThreshold,
            ...overrides.altTextAutoApplyThreshold,
          },
        }),
  };
}

describe('JobSettingsMenu', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(epubFromPdfService.getEpubMetadata).mockResolvedValue(metadataState());
  });

  it('does not fetch job settings before the popover is opened', () => {
    mockService.getJobSettings.mockResolvedValue(settings());
    renderMenu();

    expect(mockService.getJobSettings).not.toHaveBeenCalled();
  });

  it('fetches and renders both overrides once the Settings button is clicked', async () => {
    mockService.getJobSettings.mockResolvedValue(
      settings({ fullAutoMode: { override: true, effective: true }, autoEscalateOnStall: { override: false, tenantDefault: true, effective: false } })
    );
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));

    await waitFor(() => expect(mockService.getJobSettings).toHaveBeenCalledWith('job-1'));
    expect(await screen.findByLabelText('Full Auto Mode')).toHaveValue('on');
    expect(screen.getByLabelText('Auto-escalate on stall')).toHaveValue('off');
  });

  it('shows "Use tenant default" with the resolved tenant value when override is null', async () => {
    mockService.getJobSettings.mockResolvedValue(settings({ fullAutoMode: { override: null, tenantDefault: true } }));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));

    const select = await screen.findByLabelText('Full Auto Mode');
    expect(select).toHaveValue('inherit');
    expect(screen.getByText('Use tenant default (On)')).toBeInTheDocument();
  });

  it('calls updateJobSettings with true/false/null for the On/Off/inherit options, and reflects the result', async () => {
    mockService.getJobSettings.mockResolvedValue(settings());
    mockService.updateJobSettings.mockResolvedValue(settings({ fullAutoMode: { override: true, effective: true } }));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));
    const select = await screen.findByLabelText('Full Auto Mode');

    fireEvent.change(select, { target: { value: 'on' } });

    await waitFor(() => expect(mockService.updateJobSettings).toHaveBeenCalledWith('job-1', { fullAutoMode: true }));
    await waitFor(() => expect(select).toHaveValue('on'));
  });

  it('sends null (reset to inherit) when switching an override back to "Use tenant default"', async () => {
    mockService.getJobSettings.mockResolvedValue(settings({ autoEscalateOnStall: { override: true, effective: true } }));
    mockService.updateJobSettings.mockResolvedValue(settings());
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));
    const select = await screen.findByLabelText('Auto-escalate on stall');
    expect(select).toHaveValue('on');

    fireEvent.change(select, { target: { value: 'inherit' } });

    await waitFor(() => expect(mockService.updateJobSettings).toHaveBeenCalledWith('job-1', { autoEscalateOnStall: null }));
  });

  it('shows an error toast and leaves the select at its prior value when the update fails', async () => {
    mockService.getJobSettings.mockResolvedValue(settings());
    mockService.updateJobSettings.mockRejectedValue(new Error('network error'));
    renderMenu();

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));
    const select = await screen.findByLabelText('Full Auto Mode');

    fireEvent.change(select, { target: { value: 'off' } });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });

  it('calls onSettingsSaved after a successful override save, so the caller can refresh jobOptions elsewhere on the page', async () => {
    mockService.getJobSettings.mockResolvedValue(settings());
    mockService.updateJobSettings.mockResolvedValue(settings({ fullAutoMode: { override: true, effective: true } }));
    const onSettingsSaved = vi.fn();
    renderMenu({ onSettingsSaved });

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));
    const select = await screen.findByLabelText('Full Auto Mode');
    fireEvent.change(select, { target: { value: 'on' } });

    await waitFor(() => expect(onSettingsSaved).toHaveBeenCalledTimes(1));
  });

  it('does not call onSettingsSaved when the save fails', async () => {
    mockService.getJobSettings.mockResolvedValue(settings());
    mockService.updateJobSettings.mockRejectedValue(new Error('network error'));
    const onSettingsSaved = vi.fn();
    renderMenu({ onSettingsSaved });

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));
    const select = await screen.findByLabelText('Full Auto Mode');
    fireEvent.change(select, { target: { value: 'off' } });

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onSettingsSaved).not.toHaveBeenCalled();
  });

  it('still shows the Generate ACR menu item alongside the overrides, unchanged behavior', async () => {
    mockService.getJobSettings.mockResolvedValue(settings());
    const onGenerateAcr = vi.fn();
    renderMenu({ onGenerateAcr });

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));
    await screen.findByLabelText('Full Auto Mode');

    fireEvent.click(screen.getByRole('menuitem', { name: /generate acr/i }));
    expect(onGenerateAcr).toHaveBeenCalled();
  });

  it('does not render the override selects at all without a jobId (e.g. a not-yet-known job)', () => {
    renderMenu({ jobId: undefined });

    fireEvent.click(screen.getByRole('button', { name: /settings/i }));

    expect(screen.queryByLabelText('Full Auto Mode')).not.toBeInTheDocument();
    expect(mockService.getJobSettings).not.toHaveBeenCalled();
  });

  describe('Alt-text auto-apply threshold', () => {
    it('shows "Use tenant default" with the resolved tenant value when override is null', async () => {
      mockService.getJobSettings.mockResolvedValue(
        settings({ altTextAutoApplyThreshold: { override: null, tenantDefault: 'HIGH_MEDIUM' } })
      );
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));

      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      expect(select).toHaveValue('inherit');
      expect(screen.getByText('Use tenant default (High and medium)')).toBeInTheDocument();
    });

    it('shows OFF as its own explicit value, distinct from inherit', async () => {
      mockService.getJobSettings.mockResolvedValue(
        settings({ altTextAutoApplyThreshold: { override: 'OFF', tenantDefault: 'HIGH' } })
      );
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));

      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      expect(select).toHaveValue('OFF');
    });

    it('calls updateJobSettings with the picked option, and null for "Use tenant default"', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue(
        settings({ altTextAutoApplyThreshold: { override: 'HIGH', tenantDefault: 'OFF', effective: 'HIGH' } })
      );
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');

      fireEvent.change(select, { target: { value: 'HIGH' } });

      await waitFor(() => expect(mockService.updateJobSettings).toHaveBeenCalledWith('job-1', { altTextAutoApplyThreshold: 'HIGH' }));
      await waitFor(() => expect(select).toHaveValue('HIGH'));

      fireEvent.change(select, { target: { value: 'inherit' } });

      await waitFor(() => expect(mockService.updateJobSettings).toHaveBeenCalledWith('job-1', { altTextAutoApplyThreshold: null }));
    });

    it('shows the held/released/appliedBefore counts after a save that changed the threshold', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue({
        ...settings({ altTextAutoApplyThreshold: { override: 'HIGH', effective: 'HIGH' } }),
        altTextReconcile: { held: 3, released: 1, appliedBefore: 12, deferred: false },
      });
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'HIGH' } });

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Saved. Held 3, released 1, already applied before the change: 12.')
      );
    });

    it('calls onAltTextReconciled when a non-deferred save held or released a draft, so callers can refresh /ai-analysis', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue({
        ...settings({ altTextAutoApplyThreshold: { override: 'HIGH', effective: 'HIGH' } }),
        altTextReconcile: { held: 0, released: 2, appliedBefore: 5, deferred: false },
      });
      const onAltTextReconciled = vi.fn();
      renderMenu({ onAltTextReconciled });

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'HIGH' } });

      await waitFor(() => expect(onAltTextReconciled).toHaveBeenCalledTimes(1));
    });

    it('does not call onAltTextReconciled when nothing was held or released, or the reconcile was deferred', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      const onAltTextReconciled = vi.fn();
      renderMenu({ onAltTextReconciled });

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');

      mockService.updateJobSettings.mockResolvedValueOnce({
        ...settings({ altTextAutoApplyThreshold: { override: 'OFF', effective: 'OFF' } }),
        altTextReconcile: { held: 0, released: 0, appliedBefore: 4, deferred: false },
      });
      fireEvent.change(select, { target: { value: 'OFF' } });
      await waitFor(() => expect(select).toHaveValue('OFF'));

      mockService.updateJobSettings.mockResolvedValueOnce({
        ...settings({ altTextAutoApplyThreshold: { override: 'NEVER', effective: 'NEVER' } }),
        altTextReconcile: { held: 3, released: 0, appliedBefore: 4, deferred: true },
      });
      fireEvent.change(select, { target: { value: 'NEVER' } });
      await waitFor(() => expect(select).toHaveValue('NEVER'));

      expect(onAltTextReconciled).not.toHaveBeenCalled();
    });

    it('shows a deferred notice instead of counts while the job is running Auto Mode', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue({
        ...settings({ altTextAutoApplyThreshold: { override: 'NEVER', effective: 'NEVER' } }),
        altTextReconcile: { held: 0, released: 0, appliedBefore: 0, deferred: true },
      });
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'NEVER' } });

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Saved. Changes apply at the next Auto Mode round.')
      );
    });

    it('shows no toast when the save does not change the threshold (no altTextReconcile in the response)', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue(settings({ altTextAutoApplyThreshold: { override: 'OFF', effective: 'OFF' } }));
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'OFF' } });

      await waitFor(() => expect(select).toHaveValue('OFF'));
      expect(toast.success).not.toHaveBeenCalled();
    });

    // Codex/CodeRabbit finding: the threshold itself is part of jobOptions
    // (the audit page's Job options card and the downloaded report), so it
    // must refresh on every successful threshold save -- deferred or not,
    // with or without reconcile data -- same as every other field this menu
    // saves.
    it('calls onSettingsSaved after a non-deferred threshold save that held or released a draft', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue({
        ...settings({ altTextAutoApplyThreshold: { override: 'HIGH', effective: 'HIGH' } }),
        altTextReconcile: { held: 0, released: 2, appliedBefore: 5, deferred: false },
      });
      const onSettingsSaved = vi.fn();
      renderMenu({ onSettingsSaved });

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'HIGH' } });

      await waitFor(() => expect(onSettingsSaved).toHaveBeenCalledTimes(1));
    });

    it('calls onSettingsSaved after a deferred threshold save, even though onAltTextReconciled is not called', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue({
        ...settings({ altTextAutoApplyThreshold: { override: 'NEVER', effective: 'NEVER' } }),
        altTextReconcile: { held: 0, released: 0, appliedBefore: 0, deferred: true },
      });
      const onSettingsSaved = vi.fn();
      const onAltTextReconciled = vi.fn();
      renderMenu({ onSettingsSaved, onAltTextReconciled });

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'NEVER' } });

      await waitFor(() => expect(onSettingsSaved).toHaveBeenCalledTimes(1));
      expect(onAltTextReconciled).not.toHaveBeenCalled();
    });

    it('calls onSettingsSaved even when the save response has no altTextReconcile at all', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockResolvedValue(settings({ altTextAutoApplyThreshold: { override: 'OFF', effective: 'OFF' } }));
      const onSettingsSaved = vi.fn();
      renderMenu({ onSettingsSaved });

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'OFF' } });

      await waitFor(() => expect(select).toHaveValue('OFF'));
      expect(onSettingsSaved).toHaveBeenCalledTimes(1);
    });

    it('shows the server message for a 400 INVALID_ALT_TEXT_AUTO_APPLY_THRESHOLD, not the generic failure toast', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      mockService.updateJobSettings.mockRejectedValue(
        new AxiosError('Request failed', '400', undefined, undefined, {
          status: 400,
          statusText: 'Bad Request',
          headers: new AxiosHeaders(),
          config: { headers: new AxiosHeaders() },
          data: { error: { code: 'INVALID_ALT_TEXT_AUTO_APPLY_THRESHOLD', message: 'Not a valid alt-text auto-apply threshold.' } },
        })
      );
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      const select = await screen.findByLabelText('Alt-text auto-apply threshold');
      fireEvent.change(select, { target: { value: 'HIGH' } });

      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not a valid alt-text auto-apply threshold.'));
    });

    it('does not render the threshold select against an older backend that omits it', async () => {
      mockService.getJobSettings.mockResolvedValue(settings({ altTextAutoApplyThreshold: null }));
      renderMenu();

      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      await screen.findByLabelText('Full Auto Mode');

      expect(screen.queryByLabelText('Alt-text auto-apply threshold')).not.toBeInTheDocument();
    });
  });

  describe('Accessible EPUB section', () => {
    // Synthetic, checksum-valid ISBN-13s only (public repo).
    const ISBN_A = '9780306406157';
    const ISBN_B = '9781861972712';
    const epub = (override: boolean | null = null, epubIsbn: string | null = null) => ({
      produceAccessibleEpub: { override, tenantDefault: false, effective: override ?? false },
      epubIsbn,
    });

    async function openWith(data: object) {
      mockService.getJobSettings.mockResolvedValue({ ...settings(), ...data });
      renderMenu();
      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      return screen.findByLabelText('Also produce accessible EPUB');
    }

    it('is hidden when the backend does not report the EPUB fields', async () => {
      mockService.getJobSettings.mockResolvedValue(settings());
      renderMenu();
      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      await screen.findByLabelText('Full Auto Mode');
      expect(screen.queryByLabelText('Also produce accessible EPUB')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('EPUB ISBN')).not.toBeInTheDocument();
    });

    it('shows the flag and saved ISBN, and turns the flag on through PATCH /settings/epub', async () => {
      mockService.updateJobEpubSettings.mockResolvedValue(epub(true, ISBN_A));
      const select = await openWith(epub(null, ISBN_A));
      expect(select).toHaveValue('inherit');
      expect(screen.getByLabelText('EPUB ISBN')).toHaveValue(ISBN_A);

      fireEvent.change(select, { target: { value: 'on' } });

      await waitFor(() => expect(mockService.updateJobEpubSettings).toHaveBeenCalledWith('job-1', { produceAccessibleEpub: true }));
      expect(mockService.updateJobSettings).not.toHaveBeenCalled();
      await waitFor(() => expect(select).toHaveValue('on'));
    });

    it('saves a pasted ISBN as its 13 bare digits', async () => {
      mockService.updateJobEpubSettings.mockResolvedValue(epub(null, ISBN_B));
      await openWith(epub());
      const input = screen.getByLabelText('EPUB ISBN');
      const save = screen.getByRole('button', { name: 'Save' });
      expect(save).toBeDisabled();

      fireEvent.change(input, { target: { value: 'ISBN 978-1-86197-271-2' } });
      fireEvent.click(save);

      await waitFor(() => expect(mockService.updateJobEpubSettings).toHaveBeenCalledWith('job-1', { epubIsbn: ISBN_B }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('EPUB ISBN saved'));
    });

    it('flags an ISBN with a wrong check digit and does not send it', async () => {
      await openWith(epub());
      fireEvent.change(screen.getByLabelText('EPUB ISBN'), { target: { value: '9780306406158' } });

      expect(screen.getByLabelText('EPUB ISBN')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(/Not a valid ISBN-13/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
      expect(mockService.updateJobEpubSettings).not.toHaveBeenCalled();
    });

    it('clears a saved ISBN by sending null', async () => {
      mockService.updateJobEpubSettings.mockResolvedValue(epub());
      await openWith(epub(null, ISBN_A));
      fireEvent.change(screen.getByLabelText('EPUB ISBN'), { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => expect(mockService.updateJobEpubSettings).toHaveBeenCalledWith('job-1', { epubIsbn: null }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('EPUB ISBN cleared'));
    });

    it('shows the server error when the EPUB update is refused', async () => {
      mockService.updateJobEpubSettings.mockRejectedValue(new Error('Forbidden'));
      const select = await openWith(epub());
      fireEvent.change(select, { target: { value: 'off' } });
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
    });
  });

  describe('Print ISBN (Phase 2)', () => {
    const epubSettings = (epubIsbn: string | null = null) => ({
      ...settings(),
      produceAccessibleEpub: { override: true, tenantDefault: false, effective: true },
      epubIsbn,
    });

    async function openWith(printIsbn: { isbn: string | null; source: 'job' | 'product' | null }, epubIsbn: string | null = null) {
      vi.mocked(epubFromPdfService.getEpubMetadata).mockResolvedValue(metadataState({ printIsbn }));
      mockService.getJobSettings.mockResolvedValue(epubSettings(epubIsbn));
      renderMenu();
      fireEvent.click(screen.getByRole('button', { name: /settings/i }));
      return screen.findByLabelText('Print ISBN');
    }

    it("shows the job's own print ISBN, and says where it comes from", async () => {
      const input = await openWith({ isbn: SYNTHETIC_ISBN_B, source: 'job' });
      expect(input).toHaveValue(SYNTHETIC_ISBN_B);
      expect(screen.getByText(/Set on this job/)).toBeInTheDocument();
      expect(epubFromPdfService.getEpubMetadata).toHaveBeenCalledWith('job-1');
    });

    it("shows the linked product's ISBN as the one in use when the job has none", async () => {
      const input = await openWith({ isbn: SYNTHETIC_ISBN_B, source: 'product' });
      expect(input).toHaveValue('');
      expect(screen.getByText(new RegExp(`linked product.s ISBN ${SYNTHETIC_ISBN_B} is used`))).toBeInTheDocument();
    });

    it('flags a wrong check digit inline and does not send it', async () => {
      const input = await openWith({ isbn: null, source: null });
      fireEvent.change(input, { target: { value: withWrongCheckDigit(SYNTHETIC_ISBN_B) } });
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('alert')).toHaveTextContent('Not a valid ISBN-13');
      expect(screen.getByRole('button', { name: 'Save print ISBN' })).toBeDisabled();
      expect(mockService.updateJobEpubSettings).not.toHaveBeenCalled();
    });

    it("refuses the EPUB edition's own ISBN inline", async () => {
      const input = await openWith({ isbn: null, source: null }, SYNTHETIC_ISBN_A);
      fireEvent.change(input, { target: { value: SYNTHETIC_ISBN_A } });
      expect(screen.getByRole('alert')).toHaveTextContent("can't be the EPUB edition's own ISBN");
      expect(screen.getByRole('button', { name: 'Save print ISBN' })).toBeDisabled();
    });

    it('saves through PATCH /settings/epub and re-reads the metadata', async () => {
      mockService.updateJobEpubSettings.mockResolvedValue({ ...epubSettings(), printIsbn: { override: SYNTHETIC_ISBN_B, effective: { isbn: SYNTHETIC_ISBN_B, source: 'job' } } } as never);
      const input = await openWith({ isbn: null, source: null });
      fireEvent.change(input, { target: { value: SYNTHETIC_ISBN_B } });
      fireEvent.click(screen.getByRole('button', { name: 'Save print ISBN' }));
      await waitFor(() => expect(mockService.updateJobEpubSettings).toHaveBeenCalledWith('job-1', { printIsbn: SYNTHETIC_ISBN_B }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Print ISBN saved'));
      await waitFor(() => expect(epubFromPdfService.getEpubMetadata).toHaveBeenCalledTimes(2));
    });

    it("shows the server's refusal inline", async () => {
      mockService.updateJobEpubSettings.mockRejectedValue(new AxiosError('Bad Request', '400', undefined, undefined, {
        status: 400, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
        data: { success: false, error: { code: 'PRINT_ISBN_IS_EPUB_ISBN', message: "The print ISBN can't be the EPUB edition's ISBN" } },
      }));
      const input = await openWith({ isbn: null, source: null });
      fireEvent.change(input, { target: { value: SYNTHETIC_ISBN_B } });
      fireEvent.click(screen.getByRole('button', { name: 'Save print ISBN' }));
      expect(await screen.findByRole('alert')).toHaveTextContent("The print ISBN can't be the EPUB edition's ISBN");
    });
  });
});
