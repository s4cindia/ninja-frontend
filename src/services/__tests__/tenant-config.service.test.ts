/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { tenantConfigService, WorkflowConfig } from '../tenant-config.service';
import { api } from '../api';

// Mock the api service
vi.mock('../api', () => ({
  api: {
    get: vi.fn(),
    patch: vi.fn(),
  },
}));

describe('TenantConfigService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('getWorkflowConfig', () => {
    it('should fetch and return workflow configuration', async () => {
      const mockConfig: WorkflowConfig = {
        enabled: true,
        hitlGates: {
          AWAITING_AI_REVIEW: 30000,
          AWAITING_REMEDIATION_REVIEW: 60000,
          AWAITING_CONFORMANCE_REVIEW: 60000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: mockConfig,
        },
      } as any);

      const config = await tenantConfigService.getWorkflowConfig();

      expect(api.get).toHaveBeenCalledWith('/tenant/config/workflow');
      expect(config).toEqual(mockConfig);
      expect(config.enabled).toBe(true);
      expect(config.hitlGates?.AWAITING_AI_REVIEW).toBe(30000);
    });

    it('should return default config on API error', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.mocked(api.get).mockRejectedValue(new Error('Network error'));

      const config = await tenantConfigService.getWorkflowConfig();

      expect(config.enabled).toBe(false); // Default
      expect(config.hitlGates?.AWAITING_AI_REVIEW).toBe(3600000); // Default 1 hour
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[TenantConfig] Failed to fetch workflow config:',
        expect.any(Error)
      );

      consoleErrorSpy.mockRestore();
    });

    it('should handle disabled workflow configuration', async () => {
      const mockConfig: WorkflowConfig = {
        enabled: false,
        hitlGates: {
          AWAITING_AI_REVIEW: 3600000,
          AWAITING_REMEDIATION_REVIEW: 3600000,
          AWAITING_CONFORMANCE_REVIEW: 3600000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: mockConfig,
        },
      } as any);

      const config = await tenantConfigService.getWorkflowConfig();

      expect(config.enabled).toBe(false);
    });

    it('should handle null timeout values correctly', async () => {
      const mockConfig: WorkflowConfig = {
        enabled: true,
        hitlGates: {
          AWAITING_AI_REVIEW: null, // Manual approval
          AWAITING_REMEDIATION_REVIEW: 60000,
          AWAITING_CONFORMANCE_REVIEW: 60000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: mockConfig,
        },
      } as any);

      const config = await tenantConfigService.getWorkflowConfig();

      expect(config.hitlGates?.AWAITING_AI_REVIEW).toBe(null);
    });
  });

  describe('updateWorkflowConfig', () => {
    it('should update workflow configuration', async () => {
      const updates = {
        enabled: true,
        hitlGates: {
          AWAITING_AI_REVIEW: 30000,
        },
      };

      const expectedConfig: WorkflowConfig = {
        enabled: true,
        hitlGates: {
          AWAITING_AI_REVIEW: 30000,
          AWAITING_REMEDIATION_REVIEW: 3600000,
          AWAITING_CONFORMANCE_REVIEW: 3600000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: expectedConfig,
          message: 'Workflow configuration updated successfully',
        },
      } as any);

      const config = await tenantConfigService.updateWorkflowConfig(updates);

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/workflow', updates);
      expect(config).toEqual(expectedConfig);
      expect(config.enabled).toBe(true);
      expect(config.hitlGates?.AWAITING_AI_REVIEW).toBe(30000);
    });

    it('should enable workflow', async () => {
      const updates = { enabled: true };

      const expectedConfig: WorkflowConfig = {
        enabled: true,
        hitlGates: {
          AWAITING_AI_REVIEW: 3600000,
          AWAITING_REMEDIATION_REVIEW: 3600000,
          AWAITING_CONFORMANCE_REVIEW: 3600000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: expectedConfig,
          message: 'Workflow configuration updated successfully',
        },
      } as any);

      const config = await tenantConfigService.updateWorkflowConfig(updates);

      expect(config.enabled).toBe(true);
    });

    it('should disable workflow', async () => {
      const updates = { enabled: false };

      const expectedConfig: WorkflowConfig = {
        enabled: false,
        hitlGates: {
          AWAITING_AI_REVIEW: 3600000,
          AWAITING_REMEDIATION_REVIEW: 3600000,
          AWAITING_CONFORMANCE_REVIEW: 3600000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: expectedConfig,
          message: 'Workflow configuration updated successfully',
        },
      } as any);

      const config = await tenantConfigService.updateWorkflowConfig(updates);

      expect(config.enabled).toBe(false);
    });

    it('should update multiple HITL gate timeouts', async () => {
      const updates = {
        hitlGates: {
          AWAITING_AI_REVIEW: 30000,
          AWAITING_REMEDIATION_REVIEW: 60000,
          AWAITING_ACR_SIGNOFF: null,
        },
      };

      const expectedConfig: WorkflowConfig = {
        enabled: true,
        hitlGates: {
          AWAITING_AI_REVIEW: 30000,
          AWAITING_REMEDIATION_REVIEW: 60000,
          AWAITING_CONFORMANCE_REVIEW: 3600000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: expectedConfig,
          message: 'Workflow configuration updated successfully',
        },
      } as any);

      const config = await tenantConfigService.updateWorkflowConfig(updates);

      expect(config.hitlGates?.AWAITING_AI_REVIEW).toBe(30000);
      expect(config.hitlGates?.AWAITING_REMEDIATION_REVIEW).toBe(60000);
      expect(config.hitlGates?.AWAITING_ACR_SIGNOFF).toBe(null);
    });

    it('should propagate API errors', async () => {
      const updates = { enabled: true };

      vi.mocked(api.patch).mockRejectedValue(new Error('Validation error'));

      await expect(tenantConfigService.updateWorkflowConfig(updates)).rejects.toThrow(
        'Validation error'
      );
    });

    it('should handle partial updates', async () => {
      const updates = {
        hitlGates: {
          AWAITING_AI_REVIEW: 15000, // Only update one gate
        },
      };

      const expectedConfig: WorkflowConfig = {
        enabled: false,
        hitlGates: {
          AWAITING_AI_REVIEW: 15000,
          AWAITING_REMEDIATION_REVIEW: 3600000,
          AWAITING_CONFORMANCE_REVIEW: 3600000,
          AWAITING_ACR_SIGNOFF: null,
        },
        autoRetry: {
          enabled: false,
          maxRetries: 3,
          backoffMs: 5000,
          retryableStates: ['FAILED'],
        },
      };

      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: expectedConfig,
          message: 'Workflow configuration updated successfully',
        },
      } as any);

      const config = await tenantConfigService.updateWorkflowConfig(updates);

      expect(config.hitlGates?.AWAITING_AI_REVIEW).toBe(15000);
      expect(config.hitlGates?.AWAITING_REMEDIATION_REVIEW).toBe(3600000);
    });
  });

  describe('Error handling', () => {
    it('should handle network errors gracefully in getWorkflowConfig', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.mocked(api.get).mockRejectedValue(new Error('Network timeout'));

      const config = await tenantConfigService.getWorkflowConfig();

      expect(config.enabled).toBe(false);
      expect(consoleErrorSpy).toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });

    it('should handle 401 unauthorized errors', async () => {
      const error = new Error('Unauthorized');
      (error as any).response = { status: 401 };

      vi.mocked(api.get).mockRejectedValue(error);

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const config = await tenantConfigService.getWorkflowConfig();

      expect(config.enabled).toBe(false);

      consoleErrorSpy.mockRestore();
    });

    it('should handle 500 server errors', async () => {
      const error = new Error('Internal server error');
      (error as any).response = { status: 500 };

      vi.mocked(api.get).mockRejectedValue(error);

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const config = await tenantConfigService.getWorkflowConfig();

      expect(config.enabled).toBe(false);

      consoleErrorSpy.mockRestore();
    });
  });

  describe('getAxes4Config', () => {
    it('should fetch and return the axes4 tenant toggle, including the audit trail', async () => {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: { enabled: true, enabledBy: 'jane@example.com', enabledAt: '2026-10-01T12:00:00Z' },
        },
      } as any);

      const config = await tenantConfigService.getAxes4Config();

      expect(api.get).toHaveBeenCalledWith('/tenant/config/axes4');
      expect(config).toEqual({ enabled: true, enabledBy: 'jane@example.com', enabledAt: '2026-10-01T12:00:00Z' });
    });

    it('should return a disabled default (not throw) on API error', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.mocked(api.get).mockRejectedValue(new Error('Network error'));

      const config = await tenantConfigService.getAxes4Config();

      expect(config).toEqual({ enabled: false, enabledBy: null, enabledAt: null });
      expect(consoleErrorSpy).toHaveBeenCalled();

      consoleErrorSpy.mockRestore();
    });
  });

  describe('getAiRemediationConfig', () => {
    it('should fetch and return the config, including fullAutoModeDefault', async () => {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', fullAutoModeDefault: true, autoEscalateOnStallDefault: false },
        },
      } as any);

      const config = await tenantConfigService.getAiRemediationConfig();

      expect(api.get).toHaveBeenCalledWith('/tenant/config/ai-remediation');
      expect(config.fullAutoModeDefault).toBe(true);
    });

    it('should fetch and return autoEscalateOnStallDefault', async () => {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', fullAutoModeDefault: false, autoEscalateOnStallDefault: true },
        },
      } as any);

      const config = await tenantConfigService.getAiRemediationConfig();

      expect(config.autoEscalateOnStallDefault).toBe(true);
    });

    it('should fetch and return fullQCDefault', async () => {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: true },
        },
      } as any);

      const config = await tenantConfigService.getAiRemediationConfig();

      expect(config.fullQCDefault).toBe(true);
    });

    it('should fetch and return bookmarkMode', async () => {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', bookmarkMode: 'apply-to-pdf', fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: false },
        },
      } as any);

      const config = await tenantConfigService.getAiRemediationConfig();

      expect(config.bookmarkMode).toBe('apply-to-pdf');
    });

    it('should fetch and return linkAutoUri and linkAutoPlacement', async () => {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', linkAutoUri: true, linkAutoPlacement: true, fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: false },
        },
      } as any);

      const config = await tenantConfigService.getAiRemediationConfig();

      expect(config.linkAutoUri).toBe(true);
      expect(config.linkAutoPlacement).toBe(true);
    });

    it('should return fullAutoModeDefault: false, autoEscalateOnStallDefault: false, and fullQCDefault: false among the other defaults on API error', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.mocked(api.get).mockRejectedValue(new Error('Network error'));

      const config = await tenantConfigService.getAiRemediationConfig();

      expect(config).toEqual({
        altTextMode: 'apply-to-pdf',
        altTextAutoApplyThreshold: 'OFF',
        colorContrastMode: 'guidance-only',
        linkTextMode: 'guidance-only',
        bookmarkMode: 'guidance-only',
        linkAutoUri: false,
        linkAutoPlacement: false,
        fullAutoModeDefault: false,
        autoEscalateOnStallDefault: false,
        fullQCDefault: false,
        epubFromPdfDefault: false,
        epubTlReleaseRequired: true,
      });

      consoleErrorSpy.mockRestore();
    });
  });

  describe('updateAiRemediationConfig', () => {
    it('should PATCH fullAutoModeDefault alongside the other fields and return the updated config', async () => {
      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', fullAutoModeDefault: true, autoEscalateOnStallDefault: false },
          message: 'Updated',
        },
      } as any);

      const config = await tenantConfigService.updateAiRemediationConfig({ fullAutoModeDefault: true });

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/ai-remediation', { fullAutoModeDefault: true });
      expect(config.fullAutoModeDefault).toBe(true);
    });

    it('should PATCH autoEscalateOnStallDefault and return the updated config', async () => {
      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', fullAutoModeDefault: false, autoEscalateOnStallDefault: true },
          message: 'Updated',
        },
      } as any);

      const config = await tenantConfigService.updateAiRemediationConfig({ autoEscalateOnStallDefault: true });

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/ai-remediation', { autoEscalateOnStallDefault: true });
      expect(config.autoEscalateOnStallDefault).toBe(true);
    });

    it('should PATCH fullQCDefault and return the updated config', async () => {
      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: true },
          message: 'Updated',
        },
      } as any);

      const config = await tenantConfigService.updateAiRemediationConfig({ fullQCDefault: true });

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/ai-remediation', { fullQCDefault: true });
      expect(config.fullQCDefault).toBe(true);
    });

    it('should PATCH bookmarkMode and return the updated config', async () => {
      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', bookmarkMode: 'apply-to-pdf', fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: false },
          message: 'Updated',
        },
      } as any);

      const config = await tenantConfigService.updateAiRemediationConfig({ bookmarkMode: 'apply-to-pdf' });

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/ai-remediation', { bookmarkMode: 'apply-to-pdf' });
      expect(config.bookmarkMode).toBe('apply-to-pdf');
    });

    it('should PATCH linkAutoUri and linkAutoPlacement and return the updated config', async () => {
      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: { altTextMode: 'apply-to-pdf', colorContrastMode: 'guidance-only', linkTextMode: 'guidance-only', linkAutoUri: true, linkAutoPlacement: true, fullAutoModeDefault: false, autoEscalateOnStallDefault: false, fullQCDefault: false },
          message: 'Updated',
        },
      } as any);

      const config = await tenantConfigService.updateAiRemediationConfig({ linkAutoUri: true, linkAutoPlacement: true });

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/ai-remediation', { linkAutoUri: true, linkAutoPlacement: true });
      expect(config.linkAutoUri).toBe(true);
      expect(config.linkAutoPlacement).toBe(true);
    });
  });

  describe('updateAxes4Config', () => {
    it('should PATCH the enabled flag and return the updated config', async () => {
      vi.mocked(api.patch).mockResolvedValue({
        data: {
          success: true,
          data: { enabled: true, enabledBy: 'jane@example.com', enabledAt: '2026-10-10T00:00:00Z' },
          message: 'Updated',
        },
      } as any);

      const config = await tenantConfigService.updateAxes4Config({ enabled: true });

      expect(api.patch).toHaveBeenCalledWith('/tenant/config/axes4', { enabled: true });
      expect(config.enabled).toBe(true);
      expect(config.enabledBy).toBe('jane@example.com');
    });

    it('should propagate errors (e.g. a 403 from a non-admin) rather than swallowing them', async () => {
      const error = new Error('Forbidden');
      (error as any).response = { status: 403 };
      vi.mocked(api.patch).mockRejectedValue(error);

      await expect(tenantConfigService.updateAxes4Config({ enabled: true })).rejects.toThrow('Forbidden');
    });
  });
});
