import { test, expect } from '@playwright/test';

/** Public marketplace UI smoke test (no auth). */
test.describe('Marketplace UI', () => {
  test('search page renders and filters round-trip through the URL', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    // City comes from the grouped suggestion combobox (P1 redesign), not a raw input.
    await page.getByPlaceholder(/Search cars, buses/i).fill('Hyderabad');
    // Exact name: only the Places option is just "Hyderabad"; vehicle options
    // include it in their hint text.
    await page.getByRole('option', { name: 'Hyderabad', exact: true }).first().click({ timeout: 20_000 });
    await expect(page).toHaveURL(/city=Hyderabad/);
    await expect(page.getByText(/listing/i).first()).toBeVisible();
  });

  test('seller registration page renders', async ({ page }) => {
    await page.goto('/list-your-fleet');
    await expect(page.getByRole('heading', { name: /list your fleet/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /create seller account/i })).toBeVisible();
  });
});
