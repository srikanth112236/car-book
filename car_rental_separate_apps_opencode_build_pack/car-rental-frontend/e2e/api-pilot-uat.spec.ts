import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe('E6 human pilot UAT sign-off', () => {
  test('records role sign-offs, binds technical evidence, and enforces one active signature per role', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branch = await loginAs(request, 'branch');
    const fleet = await loginAs(request, 'fleet');
    const accountant = await loginAs(request, 'accountant');
    const dispatcher = await loginAs(request, 'dispatcher');
    const signerSessions: Record<string, { token: string }> = {
      owner: tenant,
      branch_manager: branch,
      fleet_manager: fleet,
      finance: accountant,
      support_lead: dispatcher,
    };
    const pilotId = `e2e-pilot-${uniqueToken('uat')}`;
    const branchId = '6ab0f5aa9bcb3a0587bcbe32';
    const created: string[] = [];

    const status = await apiGet(request, tenant.token, `/pilot/uat/status?pilotId=${encodeURIComponent(pilotId)}`);
    expect(status.status).toBe(200);
    expect(status.body?.technical?.available).toBe(true);
    expect(status.body?.technical?.passed).toBeGreaterThanOrEqual(12);
    expect(status.body?.technical?.failed).toBe(0);
    expect(status.body?.technical?.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(status.body?.pendingRoles).toEqual([
      'owner',
      'branch_manager',
      'fleet_manager',
      'finance',
      'support_lead',
    ]);

    const roles: Array<{ role: string; decision: string; conditions?: string[] }> = [
      { role: 'owner', decision: 'approved' },
      { role: 'branch_manager', decision: 'approved_with_conditions', conditions: ['Confirm branch roster before go-live'] },
      { role: 'fleet_manager', decision: 'approved' },
      { role: 'finance', decision: 'approved' },
      { role: 'support_lead', decision: 'approved' },
    ];

    try {
      const nonAdminOwner = await apiPost(request, branch.token, '/pilot/uat/signoff', {
        pilotId,
        role: 'owner',
        decision: 'approved',
        signerName: 'Branch Manager',
      });
      expect(nonAdminOwner.status).toBe(403);

      for (const [index, row] of roles.entries()) {
        const signer = signerSessions[row.role];
        expect(signer?.token).toBeTruthy();
        const signed = await apiPost(request, signer.token, '/pilot/uat/signoff', {
          pilotId,
          branchId,
          role: row.role,
          decision: row.decision,
          signerName: `E2E ${row.role.replace(/_/g, ' ')}`,
          signerTitle: 'Automated verification only',
          comments: 'Temporary E2E sign-off; revoked by the test.',
          conditions: row.conditions ?? [],
        });
        expect([200, 201], JSON.stringify(signed.body)).toContain(signed.status);
        expect(signed.body?.role).toBe(row.role);
        expect(signed.body?.payloadHash).toMatch(/^[a-f0-9]{64}$/);
        expect(signed.body?.technicalEvidenceHash).toMatch(/^[a-f0-9]{64}$/);
        created.push(String(signed.body?._id));
        expect(created.length).toBe(index + 1);

        if (row.role === 'branch_manager') {
          const samePerson = await apiPost(request, branch.token, '/pilot/uat/signoff', {
            pilotId,
            role: 'fleet_manager',
            decision: 'approved',
            signerName: 'Branch Manager',
          });
          expect(samePerson.status).toBe(409);
        }
      }

      const complete = await apiGet(request, tenant.token, `/pilot/uat/status?pilotId=${encodeURIComponent(pilotId)}`);
      expect(complete.body?.complete).toBe(true);
      expect(complete.body?.approvedRoles).toHaveLength(5);
      expect(complete.body?.conditions).toEqual([
        { role: 'branch_manager', condition: 'Confirm branch roster before go-live' },
      ]);

      const duplicate = await apiPost(request, tenant.token, '/pilot/uat/signoff', {
        pilotId,
        role: 'owner',
        decision: 'approved',
        signerName: 'Duplicate Owner',
      });
      expect(duplicate.status).toBe(409);

      const rejectedWithoutReason = await apiPost(request, tenant.token, '/pilot/uat/signoff', {
        pilotId: `${pilotId}-reject`,
        role: 'owner',
        decision: 'rejected',
        signerName: 'Reject Tester',
      });
      expect(rejectedWithoutReason.status).toBe(400);
    } finally {
      for (const id of created) {
        const revoked = await apiPost(
          request,
          tenant.token,
          `/pilot/uat/signoff/${encodeURIComponent(id)}/revoke?pilotId=${encodeURIComponent(pilotId)}`,
          { reason: 'E2E cleanup' },
        );
        expect([200, 201]).toContain(revoked.status);
      }
    }

    const after = await apiGet(request, tenant.token, `/pilot/uat/status?pilotId=${encodeURIComponent(pilotId)}`);
    expect(after.body?.pendingRoles).toHaveLength(5);
    expect(after.body?.complete).toBe(false);
  });

  test('tenant staff can read UAT while platform staff and customers cannot', async ({ request }) => {
    const branch = await loginAs(request, 'branch');
    const branchStatus = await apiGet(request, branch.token, '/pilot/uat/status?pilotId=e6-access-check');
    expect(branchStatus.status).toBe(200);
    expect(branchStatus.body?.requiredRoles).toHaveLength(5);

    const platform = await loginAs(request, 'platform');
    const platformStatus = await apiGet(request, platform.token, '/pilot/uat/status?pilotId=e6-access-check');
    expect([401, 403]).toContain(platformStatus.status);

    const customer = await loginAs(request, 'customer');
    const customerStatus = await apiGet(request, customer.token, '/pilot/uat/status?pilotId=e6-access-check');
    expect([401, 403]).toContain(customerStatus.status);
  });
});
