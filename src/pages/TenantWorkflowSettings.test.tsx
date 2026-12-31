import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TenantWorkflowSettings } from './TenantWorkflowSettings';
import { tenantConfigService } from '../services/tenant-config.service';
import { useAuthStore } from '@/stores/auth.store';
import type { User } from '@/types/auth.types';
import type { WorkflowConfig, ReportsConfig, Axes4Config, AiRemediationConfig, ComplianceConfig } from '../services/tenant-config.service';

vi.mock('../services/tenant-config.service', () => ({
  tenantConfigService: {
    getWorkflowConfig: vi.fn(),
    updateWorkflowConfig: vi.fn(),
    getReportsConfig: vi.fn(),
    updateReportsConfig: vi.fn(),
    getAxes4Config: vi.fn(),
    updateAxes4Config: vi.fn(),
    getAiRemediationConfig: vi.fn(),
    updateAiRemediationConfig: vi.fn(),
    getComplianceConfig: vi.fn(),
    updateComplianceConfig: vi.fn(),
  },
}));

const mockService = vi.mocked(tenantConfigService);

const baseUser: User = {
  id: 'user-1',
  email: 'operator@example.com',
  firstName: 'Op',
  lastName: 'Erator',
  role: 'OPERATOR',
  tenantId: 'tenant-1',
};

function setCurrentUser(overrides?: Partial<User>) {
  useAuthStore.setState({
    user: { ...baseUser, ...overrides },
    isAuthenticated: true,
    isLoading: false,
    accessToken: 'token',
    refreshToken: 'refresh',
  });
}

function mockWorkflowConfig(): WorkflowConfig {
  return {
    enabled: false,
    hitlGates: {
      AWAITING_AI_REVIEW: 3600000,
      AWAITING_REMEDIATION_REVIEW: 3600000,
      AWAITING_CONFORMANCE_REVIEW: 3600000,
      AWAITING_ACR_SIGNOFF: null,
    },
    batchPolicy: { allowFullyHeadless: false },
  };
}

function mockReportsConfig(): ReportsConfig {
  return { explanationSource: 'hardcoded' };
}

function mockAxes4Config(overrides?: Partial<Axes4Config>): Axes4Config {
  return { enabled: false, enabledBy: null, enabledAt: null, ...overrides };
}

function mockAiRemediationConfig(overrides?: Partial<AiRemediationConfig>): AiRemediationConfig {
  return { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', bookmarkMode: 'guidance-only', linkAutoUri: false, linkAutoPlacement: false, fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: false, epubFromPdfDefault: false, epubTlReleaseRequired: true, ...overrides };
}

function mockComplianceConfig(overrides?: Partial<ComplianceConfig>): ComplianceConfig {
  return { acrRequired: true, acrRequiredChangedBy: null, acrRequiredChangedAt: null, ...overrides };
}

describe('TenantWorkflowSettings — axes4 PAC Cloud toggle', () => {
  beforeEach(() => {
    mockService.getWorkflowConfig.mockReset().mockResolvedValue(mockWorkflowConfig());
    mockService.getReportsConfig.mockReset().mockResolvedValue(mockReportsConfig());
    mockService.getAxes4Config.mockReset().mockResolvedValue(mockAxes4Config());
    mockService.updateAxes4Config.mockReset();
    mockService.getAiRemediationConfig.mockReset().mockResolvedValue(mockAiRemediationConfig());
    mockService.updateAiRemediationConfig.mockReset();
    mockService.getComplianceConfig.mockReset().mockResolvedValue(mockComplianceConfig());
    mockService.updateComplianceConfig.mockReset();
  });

  it('is visible (read-only) to a non-admin, showing the current state but no save control', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAxes4Config.mockResolvedValue(mockAxes4Config({ enabled: true, enabledBy: 'admin@example.com', enabledAt: '2026-10-01T00:00:00Z' }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: /Enable axes4 PAC Cloud live checks/ }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(checkbox).toBeDisabled();
    expect(screen.getByText('Only administrators can change this setting.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save axes4 Setting/ })).not.toBeInTheDocument();
  });

  it('is editable for an ADMIN, and saves the new value', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAxes4Config.mockResolvedValue(
      mockAxes4Config({ enabled: true, enabledBy: 'admin@example.com', enabledAt: '2026-10-10T00:00:00Z' })
    );

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: /Enable axes4 PAC Cloud live checks/ }) as HTMLInputElement;
    expect(checkbox).not.toBeDisabled();

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: /Save axes4 Setting/ }));

    await waitFor(() => {
      expect(mockService.updateAxes4Config).toHaveBeenCalledWith({ enabled: true });
    });
  });

  it('shows the audit trail (last changed by / on) once it has been changed at least once', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.getAxes4Config.mockResolvedValue(
      mockAxes4Config({ enabled: true, enabledBy: 'jane@example.com', enabledAt: '2026-10-01T00:00:00Z' })
    );

    render(<TenantWorkflowSettings />);

    expect(await screen.findByText(/Last changed by jane@example.com on/)).toBeInTheDocument();
  });

  it('shows no audit trail line when the setting has never been changed', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.getAxes4Config.mockResolvedValue(mockAxes4Config({ enabled: false, enabledBy: null, enabledAt: null }));

    render(<TenantWorkflowSettings />);

    await screen.findByRole('checkbox', { name: /Enable axes4 PAC Cloud live checks/ });
    expect(screen.queryByText(/Last changed by/)).not.toBeInTheDocument();
  });

  it('disables the Save button until the checkbox actually differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.getAxes4Config.mockResolvedValue(mockAxes4Config({ enabled: false }));

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save axes4 Setting/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(await screen.findByRole('checkbox', { name: /Enable axes4 PAC Cloud live checks/ }));
    expect(saveButton).not.toBeDisabled();
  });

  it('shows an error toast and does not crash when the save is rejected (e.g. a 403)', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAxes4Config.mockRejectedValue({
      response: { data: { error: 'Only administrators may change this setting.' } },
    });

    render(<TenantWorkflowSettings />);

    fireEvent.click(await screen.findByRole('checkbox', { name: /Enable axes4 PAC Cloud live checks/ }));
    fireEvent.click(screen.getByRole('button', { name: /Save axes4 Setting/ }));

    await waitFor(() => {
      expect(mockService.updateAxes4Config).toHaveBeenCalled();
    });
    // Still rendered, not crashed — the checkbox reflects the unsaved attempt.
    expect(screen.getByRole('checkbox', { name: /Enable axes4 PAC Cloud live checks/ })).toBeInTheDocument();
  });
});

describe('TenantWorkflowSettings — PDF AI Remediation tenant defaults', () => {
  beforeEach(() => {
    mockService.getWorkflowConfig.mockReset().mockResolvedValue(mockWorkflowConfig());
    mockService.getReportsConfig.mockReset().mockResolvedValue(mockReportsConfig());
    mockService.getAxes4Config.mockReset().mockResolvedValue(mockAxes4Config());
    mockService.updateAxes4Config.mockReset();
    mockService.getAiRemediationConfig.mockReset().mockResolvedValue(mockAiRemediationConfig());
    mockService.updateAiRemediationConfig.mockReset();
    mockService.getComplianceConfig.mockReset().mockResolvedValue(mockComplianceConfig());
    mockService.updateComplianceConfig.mockReset();
  });

  it('is visible (read-only) to a non-admin, showing the loaded values but no save control', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(
      mockAiRemediationConfig({ altTextMode: 'guidance-only', colorContrastMode: 'apply-to-pdf', linkTextMode: 'disabled', bookmarkMode: 'apply-to-pdf' })
    );

    render(<TenantWorkflowSettings />);

    expect(await screen.findByLabelText('Alt text')).toHaveValue('guidance-only');
    expect(screen.getByLabelText('Color contrast')).toHaveValue('apply-to-pdf');
    expect(screen.getByLabelText('Link text')).toHaveValue('disabled');
    expect(screen.getByLabelText('Bookmarks')).toHaveValue('apply-to-pdf');
    expect(screen.getByLabelText('Alt text')).toBeDisabled();
    expect(screen.getByLabelText('Color contrast')).toBeDisabled();
    expect(screen.getByLabelText('Link text')).toBeDisabled();
    expect(screen.getByLabelText('Bookmarks')).toBeDisabled();
    expect(screen.getByText('Only administrators can change these settings.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save PDF AI Remediation Settings/ })).not.toBeInTheDocument();
  });

  it('is editable for an ADMIN, and saves all four fields together', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(
      mockAiRemediationConfig({ altTextMode: 'guidance-only', colorContrastMode: 'apply-to-pdf', linkTextMode: 'guidance-only', bookmarkMode: 'apply-to-pdf' })
    );

    render(<TenantWorkflowSettings />);

    const altText = await screen.findByLabelText('Alt text');
    expect(altText).not.toBeDisabled();

    fireEvent.change(altText, { target: { value: 'guidance-only' } });
    fireEvent.change(screen.getByLabelText('Color contrast'), { target: { value: 'apply-to-pdf' } });
    fireEvent.change(screen.getByLabelText('Bookmarks'), { target: { value: 'apply-to-pdf' } });
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith({
        altTextMode: 'guidance-only',
        altTextAutoApplyThreshold: 'OFF',
        colorContrastMode: 'apply-to-pdf',
        linkTextMode: 'guidance-only',
        bookmarkMode: 'apply-to-pdf',
        linkAutoUri: false,
        linkAutoPlacement: false,
        fullAutoModeDefault: false,
        autoEscalateOnStallDefault: false,
        fullQCDefault: false,
        epubFromPdfDefault: false,
        epubTlReleaseRequired: true,
        epubCertifyingOrganisation: null,
        epubCertifierCredential: null,
      });
    });
  });

  it('disables the Save button until at least one select actually differs from the saved values', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Link text'), { target: { value: 'disabled' } });
    expect(saveButton).not.toBeDisabled();
  });

  it.each([
    ['Auto-detect web addresses as links', 'linkAutoUri', false],
    ['Auto-place link annotations', 'linkAutoPlacement', false],
  ] as const)('is read-only (disabled) for a non-admin, reflecting the loaded "%s" default', async (name, field, loaded) => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ [field]: !loaded }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name }) as HTMLInputElement;
    expect(checkbox.checked).toBe(!loaded);
    expect(checkbox).toBeDisabled();
  });

  it('is editable for an ADMIN, and saves both link toggles together with the other AI remediation fields', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(
      mockAiRemediationConfig({ linkAutoUri: true, linkAutoPlacement: true }),
    );

    render(<TenantWorkflowSettings />);

    const autoUri = await screen.findByRole('checkbox', { name: 'Auto-detect web addresses as links' }) as HTMLInputElement;
    const autoPlacement = screen.getByRole('checkbox', { name: 'Auto-place link annotations' }) as HTMLInputElement;
    expect(autoUri.checked).toBe(false);
    expect(autoPlacement.checked).toBe(false);

    fireEvent.click(autoUri);
    fireEvent.click(autoPlacement);
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith(expect.objectContaining({
        linkAutoUri: true,
        linkAutoPlacement: true,
      }));
    });
  });

  it('shows the four auto-apply thresholds, with Off as the default for a backend that sends none', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const select = await screen.findByLabelText('Auto-apply AI alt text') as HTMLSelectElement;
    expect(select.value).toBe('OFF');
    expect(Array.from(select.options).map((o) => [o.value, o.textContent])).toEqual([
      ['OFF', 'Off — apply all drafts not held for another reason'],
      ['HIGH', 'High only — 90% confidence or more'],
      ['HIGH_MEDIUM', 'High and medium — 70% confidence or more'],
      ['NEVER', 'Never — hold every AI draft for review'],
    ]);
  });

  it('is read-only (disabled) for a non-admin, reflecting the loaded auto-apply threshold', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ altTextAutoApplyThreshold: 'HIGH_MEDIUM' }));

    render(<TenantWorkflowSettings />);

    const select = await screen.findByLabelText('Auto-apply AI alt text') as HTMLSelectElement;
    expect(select.value).toBe('HIGH_MEDIUM');
    expect(select).toBeDisabled();
  });

  it('enables Save when only the auto-apply threshold changes, and saves it with the other fields', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ altTextAutoApplyThreshold: 'NEVER' }));

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    const select = screen.getByLabelText('Auto-apply AI alt text') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'NEVER' } });
    expect(saveButton).not.toBeDisabled();
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith(expect.objectContaining({
        altTextMode: 'apply-to-pdf',
        altTextAutoApplyThreshold: 'NEVER',
      }));
    });
    await waitFor(() => expect(saveButton).toBeDisabled());
    expect(select.value).toBe('NEVER');
  });

  it('enables the Save button when only a link toggle differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Auto-place link annotations' }));
    expect(saveButton).not.toBeDisabled();
  });

  it('shows an error toast and does not crash when the save is rejected (e.g. a 403)', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockRejectedValue({
      response: { data: { error: 'Only administrators may change this setting.' } },
    });

    render(<TenantWorkflowSettings />);

    fireEvent.change(await screen.findByLabelText('Alt text'), { target: { value: 'guidance-only' } });
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalled();
    });
    // Still rendered, not crashed — the select reflects the unsaved attempt.
    expect(screen.getByLabelText('Alt text')).toHaveValue('guidance-only');
  });

  it('is read-only (disabled) for a non-admin, reflecting the loaded Full Auto Mode default', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ fullAutoModeDefault: true }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Full Auto Mode' }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(checkbox).toBeDisabled();
  });

  it('is editable for an ADMIN, and saves it together with the other AI remediation fields', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ fullAutoModeDefault: true }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Full Auto Mode' }) as HTMLInputElement;
    expect(checkbox).not.toBeDisabled();

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith({
        altTextMode: 'apply-to-pdf',
        altTextAutoApplyThreshold: 'OFF',
        colorContrastMode: 'guidance-only',
        linkTextMode: 'guidance-only',
        bookmarkMode: 'guidance-only',
        linkAutoUri: false,
        linkAutoPlacement: false,
        fullAutoModeDefault: true,
        autoEscalateOnStallDefault: false,
        fullQCDefault: false,
        epubFromPdfDefault: false,
        epubTlReleaseRequired: true,
        epubCertifyingOrganisation: null,
        epubCertifierCredential: null,
      });
    });
  });

  it('enables the Save button when only the Full Auto Mode toggle differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Full Auto Mode' }));
    expect(saveButton).not.toBeDisabled();
  });

  it('is read-only (disabled) for a non-admin, reflecting the loaded Auto-escalate on stall default', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ autoEscalateOnStallDefault: true }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Auto-escalate on stall' }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(checkbox).toBeDisabled();
  });

  it('is editable for an ADMIN, and saves Auto-escalate on stall together with the other AI remediation fields', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ autoEscalateOnStallDefault: true }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Auto-escalate on stall' }) as HTMLInputElement;
    expect(checkbox).not.toBeDisabled();

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith({
        altTextMode: 'apply-to-pdf',
        altTextAutoApplyThreshold: 'OFF',
        colorContrastMode: 'guidance-only',
        linkTextMode: 'guidance-only',
        bookmarkMode: 'guidance-only',
        linkAutoUri: false,
        linkAutoPlacement: false,
        fullAutoModeDefault: false,
        autoEscalateOnStallDefault: true,
        fullQCDefault: false,
        epubFromPdfDefault: false,
        epubTlReleaseRequired: true,
        epubCertifyingOrganisation: null,
        epubCertifierCredential: null,
      });
    });
  });

  it('enables the Save button when only the Auto-escalate on stall toggle differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Auto-escalate on stall' }));
    expect(saveButton).not.toBeDisabled();
  });

  it('is read-only (disabled) for a non-admin, reflecting the loaded Full QC default', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ fullQCDefault: true }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Full QC' }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(checkbox).toBeDisabled();
  });

  it('is editable for an ADMIN, and saves Full QC together with the other AI remediation fields', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ fullQCDefault: true }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Full QC' }) as HTMLInputElement;
    expect(checkbox).not.toBeDisabled();

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith({
        altTextMode: 'apply-to-pdf',
        altTextAutoApplyThreshold: 'OFF',
        colorContrastMode: 'guidance-only',
        linkTextMode: 'guidance-only',
        bookmarkMode: 'guidance-only',
        linkAutoUri: false,
        linkAutoPlacement: false,
        fullAutoModeDefault: false,
        autoEscalateOnStallDefault: false,
        fullQCDefault: true,
        epubFromPdfDefault: false,
        epubTlReleaseRequired: true,
        epubCertifyingOrganisation: null,
        epubCertifierCredential: null,
      });
    });
  });

  it('enables the Save button when only the Full QC toggle differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Full QC' }));
    expect(saveButton).not.toBeDisabled();
  });
  it.each([
    ['Also produce accessible EPUB', 'epubFromPdfDefault', false],
    ['Team Leader release required for EPUBs', 'epubTlReleaseRequired', true],
  ] as const)('is read-only (disabled) for a non-admin, reflecting the loaded "%s" default', async (name, field, loaded) => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ [field]: !loaded }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name }) as HTMLInputElement;
    expect(checkbox.checked).toBe(!loaded);
    expect(checkbox).toBeDisabled();
  });

  it('is editable for an ADMIN, and saves both EPUB defaults together with the other AI remediation fields', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(
      mockAiRemediationConfig({ epubFromPdfDefault: true, epubTlReleaseRequired: false }),
    );

    render(<TenantWorkflowSettings />);

    const produce = await screen.findByRole('checkbox', { name: 'Also produce accessible EPUB' }) as HTMLInputElement;
    const release = screen.getByRole('checkbox', { name: 'Team Leader release required for EPUBs' }) as HTMLInputElement;
    expect(produce.checked).toBe(false);
    expect(release.checked).toBe(true);

    fireEvent.click(produce);
    fireEvent.click(release);
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith(expect.objectContaining({
        fullQCDefault: false,
        epubFromPdfDefault: true,
        epubTlReleaseRequired: false,
      }));
    });
  });

  it('enables the Save button when only an EPUB default differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Team Leader release required for EPUBs' }));
    expect(saveButton).not.toBeDisabled();
  });
});

describe('TenantWorkflowSettings — Compliance ACR-required toggle', () => {
  beforeEach(() => {
    mockService.getWorkflowConfig.mockReset().mockResolvedValue(mockWorkflowConfig());
    mockService.getReportsConfig.mockReset().mockResolvedValue(mockReportsConfig());
    mockService.getAxes4Config.mockReset().mockResolvedValue(mockAxes4Config());
    mockService.updateAxes4Config.mockReset();
    mockService.getAiRemediationConfig.mockReset().mockResolvedValue(mockAiRemediationConfig());
    mockService.updateAiRemediationConfig.mockReset();
    mockService.getComplianceConfig.mockReset().mockResolvedValue(mockComplianceConfig());
    mockService.updateComplianceConfig.mockReset();
  });

  it('is visible (read-only) to a non-admin, showing the current state but no save control', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    mockService.getComplianceConfig.mockResolvedValue(mockComplianceConfig({ acrRequired: false, acrRequiredChangedBy: 'admin@example.com', acrRequiredChangedAt: '2026-11-01T00:00:00Z' }));

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: /Require ACR for Compliance/ }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(checkbox).toBeDisabled();
    expect(screen.getByText('Only administrators can change this compliance setting.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Compliance Setting/ })).not.toBeInTheDocument();
  });

  it('is editable for an ADMIN, and saves the new value', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateComplianceConfig.mockResolvedValue(
      mockComplianceConfig({ acrRequired: false, acrRequiredChangedBy: 'admin@example.com', acrRequiredChangedAt: '2026-11-10T00:00:00Z' })
    );

    render(<TenantWorkflowSettings />);

    const checkbox = await screen.findByRole('checkbox', { name: /Require ACR for Compliance/ }) as HTMLInputElement;
    expect(checkbox).not.toBeDisabled();
    expect(checkbox.checked).toBe(true);

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: /Save Compliance Setting/ }));

    await waitFor(() => {
      expect(mockService.updateComplianceConfig).toHaveBeenCalledWith({ acrRequired: false });
    });
  });

  it('shows the audit trail (last changed by / on) once it has been changed at least once', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.getComplianceConfig.mockResolvedValue(
      mockComplianceConfig({ acrRequired: false, acrRequiredChangedBy: 'jane@example.com', acrRequiredChangedAt: '2026-11-01T00:00:00Z' })
    );

    render(<TenantWorkflowSettings />);

    expect(await screen.findByText(/Last changed by jane@example.com on/)).toBeInTheDocument();
  });

  it('shows no audit trail line when the setting has never been changed', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.getComplianceConfig.mockResolvedValue(mockComplianceConfig({ acrRequired: true, acrRequiredChangedBy: null, acrRequiredChangedAt: null }));

    render(<TenantWorkflowSettings />);

    await screen.findByRole('checkbox', { name: /Require ACR for Compliance/ });
    expect(screen.queryByText(/Last changed by/)).not.toBeInTheDocument();
  });

  it('disables the Save button until the checkbox actually differs from the saved value', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.getComplianceConfig.mockResolvedValue(mockComplianceConfig({ acrRequired: true }));

    render(<TenantWorkflowSettings />);

    const saveButton = await screen.findByRole('button', { name: /Save Compliance Setting/ });
    expect(saveButton).toBeDisabled();

    fireEvent.click(await screen.findByRole('checkbox', { name: /Require ACR for Compliance/ }));
    expect(saveButton).not.toBeDisabled();
  });

  it('shows an error toast and does not crash when the save is rejected (e.g. a 403)', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateComplianceConfig.mockRejectedValue({
      response: { data: { error: 'Only administrators may change this setting.' } },
    });

    render(<TenantWorkflowSettings />);

    fireEvent.click(await screen.findByRole('checkbox', { name: /Require ACR for Compliance/ }));
    fireEvent.click(screen.getByRole('button', { name: /Save Compliance Setting/ }));

    await waitFor(() => {
      expect(mockService.updateComplianceConfig).toHaveBeenCalled();
    });
    // Still rendered, not crashed — the checkbox reflects the unsaved attempt.
    expect(screen.getByRole('checkbox', { name: /Require ACR for Compliance/ })).toBeInTheDocument();
  });
});

describe('TenantWorkflowSettings — EPUB certifying organisation', () => {
  beforeEach(() => {
    mockService.getWorkflowConfig.mockReset().mockResolvedValue(mockWorkflowConfig());
    mockService.getReportsConfig.mockReset().mockResolvedValue(mockReportsConfig());
    mockService.getAxes4Config.mockReset().mockResolvedValue(mockAxes4Config());
    mockService.getAiRemediationConfig.mockReset().mockResolvedValue(mockAiRemediationConfig({ epubCertifyingOrganisation: 'Example Certifiers Ltd' }));
    mockService.updateAiRemediationConfig.mockReset();
    mockService.getComplianceConfig.mockReset().mockResolvedValue(mockComplianceConfig());
  });

  it('shows the saved organisation read-only to a non-admin', async () => {
    setCurrentUser({ role: 'OPERATOR' });
    render(<TenantWorkflowSettings />);
    const field = await screen.findByLabelText('Certifying organisation');
    await waitFor(() => expect(field).toHaveValue('Example Certifiers Ltd'));
    expect(field).toBeDisabled();
    expect(screen.getByLabelText('Certifier credential (optional)')).toBeDisabled();
  });

  it('lets an ADMIN set both, saving them trimmed, and a blank credential as unset', async () => {
    setCurrentUser({ role: 'ADMIN' });
    mockService.updateAiRemediationConfig.mockResolvedValue(mockAiRemediationConfig({ epubCertifyingOrganisation: 'New Org Ltd' }));
    render(<TenantWorkflowSettings />);

    const org = await screen.findByLabelText('Certifying organisation');
    await waitFor(() => expect(org).toHaveValue('Example Certifiers Ltd'));
    fireEvent.change(org, { target: { value: '  New Org Ltd  ' } });
    fireEvent.change(screen.getByLabelText('Certifier credential (optional)'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ }));

    await waitFor(() => {
      expect(mockService.updateAiRemediationConfig).toHaveBeenCalledWith(expect.objectContaining({
        epubCertifyingOrganisation: 'New Org Ltd',
        epubCertifierCredential: null,
      }));
    });
  });

  it('enables Save when only the organisation changed', async () => {
    setCurrentUser({ role: 'ADMIN' });
    render(<TenantWorkflowSettings />);
    const org = await screen.findByLabelText('Certifying organisation');
    await waitFor(() => expect(org).toHaveValue('Example Certifiers Ltd'));
    const save = screen.getByRole('button', { name: /Save PDF AI Remediation Settings/ });
    expect(save).toBeDisabled();
    fireEvent.change(org, { target: { value: 'Another Org' } });
    expect(save).toBeEnabled();
  });
});
