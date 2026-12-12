import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { epubFromPdfService, type EpubMetadataState } from '@/services/epub-from-pdf.service';
import { useAuthStore } from '@/stores/auth.store';
import { CoverSection, HazardsSection, PublicationSection, SummarySection } from './EpubMetadataSections';
import { metadataState } from './testFixtures';

vi.mock('@/services/epub-from-pdf.service', async () => {
  const actual = await vi.importActual<typeof import('@/services/epub-from-pdf.service')>('@/services/epub-from-pdf.service');
  return { ...actual, epubFromPdfService: { updateEpubMetadata: vi.fn() } };
});

const update = vi.mocked(epubFromPdfService.updateEpubMetadata);
const CONFIRMED = { byId: 'leader-1', at: '2026-12-10T10:00:00Z' };

function axios422(code: string, message: string) {
  return new AxiosError('Unprocessable', '422', undefined, undefined, {
    status: 422, statusText: '', headers: {}, config: { headers: new AxiosHeaders() },
    data: { success: false, error: { code, message } },
  });
}

function setup(Section: typeof PublicationSection, metadata: EpubMetadataState) {
  const onUpdated = vi.fn();
  const announce = vi.fn();
  render(<Section jobId="job-1" metadata={metadata} onUpdated={onUpdated} announce={announce} />);
  return { onUpdated, announce };
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null });
});

describe('PublicationSection', () => {
  it('prefills creators and publisher with their sources, every field labelled', () => {
    setup(PublicationSection, metadataState({ creators: { value: ['Ada Example', 'Bo Sample'] } }));
    expect(screen.getByLabelText('Creator 1')).toHaveValue('Ada Example');
    expect(screen.getByLabelText('Creator 2')).toHaveValue('Bo Sample');
    expect(screen.getByLabelText('Publisher (dc:publisher)')).toHaveValue('Example Press');
    expect(screen.getByText("Prefilled from the PDF's metadata.")).toBeInTheDocument();
    expect(screen.getByText("Prefilled from your organisation's default publisher.")).toBeInTheDocument();
    expect(screen.getByText('Not confirmed')).toBeInTheDocument();
  });

  it('hides Confirm from someone who is not the Team Leader or an admin, and shows who confirmed', () => {
    setup(PublicationSection, metadataState({ viewerCanConfirm: false, publicationConfirmed: CONFIRMED }));
    expect(screen.queryByRole('button', { name: 'Confirm creators and publisher' })).not.toBeInTheDocument();
    expect(screen.getByText(/Only the job owner's Team Leader or an admin can confirm/)).toBeInTheDocument();
    expect(screen.getByText(/Confirmed by user leader-1 on/)).toBeInTheDocument();
  });

  it('says "you" when the viewer confirmed', () => {
    useAuthStore.setState({ user: { id: 'leader-1' } as never });
    setup(PublicationSection, metadataState({ viewerCanConfirm: true, publicationConfirmed: CONFIRMED }));
    expect(screen.getByText(/Confirmed by you on/)).toBeInTheDocument();
  });

  it('lets a Team Leader confirm, and announces it', async () => {
    const next = metadataState({ viewerCanConfirm: true, publicationConfirmed: CONFIRMED });
    update.mockResolvedValue(next);
    const { onUpdated, announce } = setup(PublicationSection, metadataState({ viewerCanConfirm: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm creators and publisher' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { confirmPublication: true }));
    expect(onUpdated).toHaveBeenCalledWith(next);
    expect(announce).toHaveBeenCalledWith('Creators and publisher confirmed.');
  });

  it('warns that editing clears the confirmation, and saves the edited list', async () => {
    update.mockResolvedValue(metadataState({ creators: { value: ['Ada Example', 'Bo Sample'], source: 'job' } }));
    const { announce } = setup(PublicationSection, metadataState({ viewerCanConfirm: true, publicationConfirmed: CONFIRMED }));
    expect(screen.queryByText(/Saving them clears the confirmation/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add creator' }));
    fireEvent.change(screen.getByLabelText('Creator 2'), { target: { value: '  Bo   Sample ' } });
    expect(screen.getByText(/Saving them clears the confirmation/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save publication' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { creators: ['Ada Example', 'Bo Sample'] }));
    expect(announce).toHaveBeenCalledWith('Creators and publisher saved. Their confirmation was cleared; they need confirming again.');
  });

  it('removes a creator by its labelled button', async () => {
    update.mockResolvedValue(metadataState());
    setup(PublicationSection, metadataState({ creators: { value: ['Ada Example', 'Bo Sample'] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove creator 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save publication' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { creators: ['Bo Sample'] }));
  });

  it("shows the API's 422 message when confirming is refused", async () => {
    update.mockRejectedValue(axios422('PUBLICATION_INCOMPLETE', 'Name at least one creator and the publisher before confirming.'));
    setup(PublicationSection, metadataState({ viewerCanConfirm: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm creators and publisher' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Name at least one creator and the publisher before confirming.');
  });
});

describe('HazardsSection', () => {
  const radio = (name: RegExp) => screen.getByRole('radio', { name });

  it('shows a stored statement in the selector', () => {
    setup(HazardsSection, metadataState({ hazards: { value: ['none'] } }));
    expect(radio(/^None/)).toBeChecked();
    expect(screen.getByText('Stored: None')).toBeInTheDocument();
  });

  it('shows several hazards as the "multiple" choice', () => {
    setup(HazardsSection, metadataState({ hazards: { value: ['flashing', 'sound'] } }));
    expect(screen.getByRole('checkbox', { name: /Flashing/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Sound/ })).toBeChecked();
  });

  it('keeps a stored statement the selector cannot show, and requires a review before Confirm', async () => {
    update.mockResolvedValue(metadataState({ viewerCanConfirm: true, hazards: { value: ['noFlashingHazard', 'sound'], confirmed: CONFIRMED } }));
    setup(HazardsSection, metadataState({ viewerCanConfirm: true, hazards: { value: ['noFlashingHazard', 'sound'] } }));

    // Shown as stored, nothing rewritten or selected.
    expect(screen.getByText('noFlashingHazard, sound')).toBeInTheDocument();
    expect(screen.getByText('Stored: No flashing hazard, Sound')).toBeInTheDocument();
    for (const r of screen.getAllByRole('radio')) expect(r).not.toBeChecked();

    const confirm = screen.getByRole('button', { name: 'Confirm hazards' });
    expect(confirm).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save hazards' })).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: /reviewed the stored statement/ }));
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    // Confirms the stored list as it is: no hazards field sent.
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { confirmHazards: true }));
  });

  it('replaces an unrepresentable statement once a choice is made', async () => {
    update.mockResolvedValue(metadataState({ hazards: { value: ['none'] } }));
    setup(HazardsSection, metadataState({ viewerCanConfirm: true, hazards: { value: ['unknown'] } }));
    fireEvent.click(radio(/^None/));
    expect(screen.queryByRole('checkbox', { name: /reviewed the stored statement/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save hazards' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { hazards: ['none'] }));
  });

  it('hides Confirm from someone who may not confirm', () => {
    setup(HazardsSection, metadataState({ viewerCanConfirm: false, hazards: { value: ['none'], confirmed: CONFIRMED } }));
    expect(screen.queryByRole('button', { name: 'Confirm hazards' })).not.toBeInTheDocument();
    expect(screen.getByText(/Confirmed by user leader-1/)).toBeInTheDocument();
  });

  it('shows the 422 message when "unknown" is confirmed', async () => {
    update.mockRejectedValue(axios422('HAZARDS_UNKNOWN', 'Hazards stated as "unknown" can\'t be confirmed; state the actual hazards.'));
    setup(HazardsSection, metadataState({ viewerCanConfirm: true, hazards: { value: ['unknown'] } }));
    fireEvent.click(screen.getByRole('checkbox', { name: /reviewed the stored statement/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm hazards' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hazards stated as "unknown" can\'t be confirmed; state the actual hazards.');
  });

  it('warns that changing confirmed hazards clears the confirmation', async () => {
    update.mockResolvedValue(metadataState({ hazards: { value: ['flashing'] } }));
    const { announce } = setup(HazardsSection, metadataState({ viewerCanConfirm: true, hazards: { value: ['none'], confirmed: CONFIRMED } }));
    fireEvent.click(radio(/^Flashing/));
    expect(screen.getByText(/Saving them clears the confirmation/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save hazards' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { hazards: ['flashing'] }));
    expect(announce).toHaveBeenCalledWith('Hazards saved. Their confirmation was cleared; they need confirming again.');
  });
});

describe('SummarySection', () => {
  const GENERATED = metadataState().summary.generated!;

  it('prefills the generated text', () => {
    setup(SummarySection, metadataState());
    expect(screen.getByLabelText('Accessibility summary (schema:accessibilitySummary)')).toHaveValue(GENERATED);
    expect(screen.getByText(/Using the generated summary/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset to generated' })).toBeDisabled();
  });

  it('saves an edited summary', async () => {
    update.mockResolvedValue(metadataState({ summary: { override: 'Our own words.' } }));
    const { announce } = setup(SummarySection, metadataState());
    fireEvent.change(screen.getByLabelText('Accessibility summary (schema:accessibilitySummary)'), { target: { value: 'Our own words.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save summary' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { summary: 'Our own words.' }));
    expect(announce).toHaveBeenCalledWith('Summary saved.');
  });

  it('resets an override to the generated text', async () => {
    update.mockResolvedValue(metadataState());
    const { announce } = setup(SummarySection, metadataState({ summary: { override: 'Our own words.' } }));
    expect(screen.getByLabelText('Accessibility summary (schema:accessibilitySummary)')).toHaveValue('Our own words.');
    fireEvent.click(screen.getByRole('button', { name: 'Reset to generated' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('job-1', { summary: null }));
    expect(announce).toHaveBeenCalledWith('Summary reset to the generated text.');
  });

  it('says to build first when no summary has been generated', () => {
    setup(SummarySection, metadataState({ summary: { override: null, generated: null } }));
    expect(screen.getByText(/build it to see the text/)).toBeInTheDocument();
  });
});

describe('CoverSection', () => {
  it('shows the preview, source and rebuild notice, with upload left for later', () => {
    render(<CoverSection metadata={metadataState({ cover: {
      source: 'upload', fileId: 'f-1', rebuildRequired: true, previewUrl: 'https://example.test/cover.png',
      latestBuild: { source: 'pdf-page', fileId: 'f-0', sha256: 'b'.repeat(64), mediaType: 'image/png', width: 1060, height: 1600 },
    } })} />);
    expect(screen.getByRole('img', { name: 'Preview of the current cover' })).toHaveAttribute('src', 'https://example.test/cover.png');
    expect(screen.getByText("The publisher's uploaded cover.")).toBeInTheDocument();
    expect(screen.getByText(/Rebuild required/)).toBeInTheDocument();
    expect(screen.getByText('Not confirmed')).toBeInTheDocument();
    expect(screen.getByText(/will be added here in the next update/)).toBeInTheDocument();
  });

  it('explains a page-1 cover with no build yet', () => {
    render(<CoverSection metadata={metadataState()} />);
    expect(screen.getByText(/the cover is made when the EPUB is built/)).toBeInTheDocument();
    expect(screen.queryByText(/Rebuild required/)).not.toBeInTheDocument();
  });
});
