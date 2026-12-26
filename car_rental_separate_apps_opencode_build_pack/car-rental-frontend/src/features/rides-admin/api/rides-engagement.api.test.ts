import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

import {
  buildEngagementMetricsQuery,
  ridesEngagementApi,
  validateEngagementTemplatePatch,
  type EngagementChannelPolicy,
} from './rides-engagement.api';

describe('rides admin engagement console API (Phase 7)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('lists templates, patches a template and reads metrics', async () => {
    await ridesEngagementApi.listTemplates();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/engagement/templates');

    const patch = { enabled: false, channelPolicy: 'fcm_only' as const };
    await ridesEngagementApi.updateTemplate('captain/slab.nudge', patch);
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/engagement/templates/captain%2Fslab.nudge',
      { method: 'PATCH', body: patch },
    );

    await ridesEngagementApi.metrics();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/engagement/metrics');

    await ridesEngagementApi.metrics('comp demo');
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/engagement/metrics?companyId=comp%20demo',
    );
  });

  it('validates template patches and builds metrics query safely', () => {
    expect(validateEngagementTemplatePatch({ enabled: true })).toEqual({ ok: true });
    expect(validateEngagementTemplatePatch({ channelPolicy: 'fcm_only' })).toEqual({ ok: true });
    expect(validateEngagementTemplatePatch({})).toEqual({
      ok: false,
      error: 'Choose at least one template setting to save.',
    });
    expect(
      validateEngagementTemplatePatch({
        channelPolicy: 'sms_only' as unknown as EngagementChannelPolicy,
      }),
    ).toEqual({
      ok: false,
      error: 'Channel policy must be in_app_fcm, fcm_only or sms_fallback_allowed.',
    });
    expect(buildEngagementMetricsQuery('  ')).toBe('');
    expect(buildEngagementMetricsQuery('comp_1')).toBe('?companyId=comp_1');
  });
});
