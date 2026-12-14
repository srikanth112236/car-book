import { MAINTENANCE_JOBS, missingMaintenanceJobs } from './maintenance-jobs';

describe('maintenance job registry', () => {
  it('has unique names', () => {
    const names = MAINTENANCE_JOBS.map((job) => job.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('reports missing jobs without false positives', () => {
    const all = MAINTENANCE_JOBS.map((job) => job.name);
    expect(missingMaintenanceJobs(all)).toEqual([]);
    expect(missingMaintenanceJobs(['outbox', 'no-show'])).not.toContain('outbox');
    expect(missingMaintenanceJobs(['outbox', 'no-show'])).toContain('asset-reconcile');
    expect(missingMaintenanceJobs([])).toHaveLength(MAINTENANCE_JOBS.length);
  });
});
