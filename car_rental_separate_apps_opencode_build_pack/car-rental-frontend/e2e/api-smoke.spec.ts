import { test, expect } from '@playwright/test';
import { API_BASE, getSwagger, loginAs } from './helpers';

test.describe('API · documented GET smoke coverage', () => {
  test('all documented GET routes respond without server errors', async ({ request }) => {
    test.setTimeout(180_000);
    const swagger = await getSwagger(request);
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');

    const paths: string[] = [];
    for (const path of Object.keys(swagger.paths)) {
      if (!swagger.paths[path].get) continue;
      if (path.includes('{')) continue;
      paths.push(path);
    }

    const results: Array<{ path: string; status: number; message?: string }> = [];
    const failures: Array<{ path: string; status: number; message?: string }> = [];

    for (const path of paths) {
      const token = path.includes('/superadmin') || path.includes('/feature-matrix')
        ? platform.token
        : tenant.token;
      try {
        const origin = API_BASE.replace(/\/api\/v1$/, '');
        // Redirects (e.g. the Meta OAuth callback bouncing to the SPA origin)
        // are valid responses for a smoke test: assert the API answered instead
        // of following the redirect to a frontend port that may not be running.
        const response = await request.get(`${origin}${path}`, {
          headers: { Authorization: `Bearer ${token}` },
          timeout: 20_000,
          maxRedirects: 0,
        });
        const entry = { path, status: response.status() };
        results.push(entry);
        if (response.status() >= 500) {
          let message = '';
          try {
            message = JSON.stringify(await response.json()).slice(0, 300);
          } catch {
            message = await response.text().catch(() => '');
          }
          // /health/ready is allowed to report 503 when Redis is absent.
          if (path !== '/api/v1/health/ready') {
            failures.push({ ...entry, message });
          }
        }
      } catch (error) {
        const entry = { path, status: 0, message: String(error).slice(0, 300) };
        results.push(entry);
        failures.push(entry);
      }
    }

    await test.info().attach('api-get-smoke.json', {
      contentType: 'application/json',
      body: JSON.stringify({ total: results.length, results }, null, 2),
    });

    const byStatus = results.reduce<Record<string, number>>((acc, row) => {
      const key = row.status === 0 ? 'network' : `${Math.floor(row.status / 100)}xx`;
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});

    test.info().annotations.push({
      type: 'GET smoke coverage',
      description: `${results.length} GET routes · ${JSON.stringify(byStatus)}`,
    });

    expect(failures, `GET routes with 5xx/network failures:\n${JSON.stringify(failures, null, 2)}`).toHaveLength(0);
  });
});
