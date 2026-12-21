import { expect, type Page } from '@playwright/test';

const AA_MIN = 24;
const TOUCH_GOAL = 44;

export interface AuditResult {
  belowMin: string[];
  belowGoal: string[];
  linkBelowMin: string[];
}

/**
 * Accessibility/responsive/copy audit for Local Rides pages (Phase 7.5).
 * Enforces landmarks/one H1, accessible control names/labels, alt text,
 * no horizontal overflow, no duplicate ids and mobile touch targets
 * (>=24px AA floor; >=44px goal for non-link controls).
 */
export async function auditRidesPage(
  page: Page,
  label: string,
  options: { enforceTouchGoal?: boolean } = {},
): Promise<AuditResult> {
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1').first()).toBeVisible();
  await expect(page.locator('img:not([alt])')).toHaveCount(0);

  const audit = await page.evaluate(
    ({ aaMin, touchGoal }) => {
      const isVisible = (el: Element): boolean => {
        const html = el as HTMLElement;
        const style = getComputedStyle(html);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false;
        }
        if (html.getAttribute('aria-hidden') === 'true') return false;
        const rect = html.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        return html.getClientRects().length > 0;
      };
      const textOf = (el: Element): string => {
        const aria = el.getAttribute('aria-label');
        if (aria && aria.trim()) return aria.trim();
        const labelledby = el.getAttribute('aria-labelledby');
        if (labelledby) {
          const text = labelledby
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent || '')
            .join(' ')
            .trim();
          if (text) return text;
        }
        const title = el.getAttribute('title');
        if (title && title.trim()) return title.trim();
        const text = (el as HTMLElement).innerText || el.textContent || '';
        if (text.trim()) return text.trim().replace(/\s+/g, ' ').slice(0, 70);
        const imgAlt = el.querySelector('img[alt]')?.getAttribute('alt')?.trim();
        return imgAlt || '';
      };

      const unnamed: string[] = [];
      const unlabeled: string[] = [];
      const belowMin: string[] = [];
      const belowGoal: string[] = [];
      const linkBelowMin: string[] = [];
      const root = document.querySelector('main');
      if (!root) {
        return {
          unnamed,
          unlabeled,
          belowMin,
          belowGoal,
          linkBelowMin,
          duplicateIds: [],
          overflow: 0,
          overflowers: [],
          mainCount: 0,
          h1Count: 0,
        };
      }
      const viewportWidth = window.innerWidth;
      const clippedByAncestor = (el: Element): boolean => {
        let parent = el.parentElement;
        while (parent && parent !== document.documentElement) {
          const style = getComputedStyle(parent);
          if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) return true;
          parent = parent.parentElement;
        }
        return false;
      };
      const docOverflowers: string[] = [];
      for (const el of document.body.querySelectorAll('*')) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && (rect.right > viewportWidth + 1 || rect.left < -1)) {
          if (clippedByAncestor(el)) continue;
          docOverflowers.push(el.tagName.toLowerCase());
          if (docOverflowers.length >= 8) break;
        }
      }
      const mainOverflowers: string[] = [];
      for (const el of root.querySelectorAll('*')) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && (rect.right > viewportWidth + 1 || rect.left < -1)) {
          if (clippedByAncestor(el)) continue;
          mainOverflowers.push(
            `${el.tagName.toLowerCase()} .${String(el.getAttribute('class') || '').slice(0, 70)} right=${Math.round(rect.right)} width=${Math.round(rect.width)}`,
          );
          if (mainOverflowers.length >= 8) break;
        }
      }
      const rootEl = document.documentElement;

      const buttons = [...root.querySelectorAll('button, [role="button"]')];
      for (const el of buttons) {
        if (!isVisible(el)) continue;
        if (!textOf(el)) {
          unnamed.push(`<${el.tagName.toLowerCase()}> ${el.outerHTML.slice(0, 120)}`);
        }
        const rect = el.getBoundingClientRect();
        const desc = `${textOf(el) || el.tagName.toLowerCase()} (${Math.round(rect.width)}x${Math.round(rect.height)})`;
        if (rect.height < aaMin || rect.width < aaMin) belowMin.push(desc);
        if (rect.height < touchGoal || rect.width < touchGoal) belowGoal.push(desc);
      }

      const links = [...root.querySelectorAll('a[href]')];
      for (const el of links) {
        if (!isVisible(el)) continue;
        const name = textOf(el);
        if (!name) unnamed.push(`<a> ${el.outerHTML.slice(0, 120)}`);
        const rect = el.getBoundingClientRect();
        if (rect.height < aaMin || rect.width < aaMin) {
          linkBelowMin.push(`${name || 'link'} (${Math.round(rect.width)}x${Math.round(rect.height)})`);
        }
      }

      const fields = [
        ...root.querySelectorAll(
          'input:not([type="hidden"]), select, textarea',
        ),
      ];
      for (const el of fields) {
        if (!isVisible(el)) continue;
        const input = el as HTMLInputElement;
        const type = (input.type || '').toLowerCase();
        const labels = (input as any).labels;
        const hasLabel =
          (labels && labels.length > 0) ||
          Boolean(input.getAttribute('aria-label')?.trim()) ||
          Boolean(input.getAttribute('aria-labelledby')?.trim()) ||
          Boolean(input.getAttribute('title')?.trim());
        if (!hasLabel) {
          unlabeled.push(`${input.tagName.toLowerCase()} name=${input.getAttribute('name') || ''} id=${input.id || ''}`);
        }
        if (type === 'checkbox' || type === 'radio') continue;
        const rect = input.getBoundingClientRect();
        const desc = `${type || input.tagName.toLowerCase()} ${input.id || input.getAttribute('data-testid') || ''} (${Math.round(rect.width)}x${Math.round(rect.height)})`;
        if (rect.height < aaMin || rect.width < aaMin) belowMin.push(desc);
        if (rect.height < touchGoal || rect.width < touchGoal) belowGoal.push(desc);
      }

      const options = [...root.querySelectorAll('[role="option"]')];
      for (const el of options) {
        if (!isVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        const desc = `option ${textOf(el)} (${Math.round(rect.width)}x${Math.round(rect.height)})`;
        if (rect.height < aaMin || rect.width < aaMin) belowMin.push(desc);
        if (rect.height < touchGoal || rect.width < touchGoal) belowGoal.push(desc);
      }

      const ids = [...document.querySelectorAll('[id]')].map((el) => el.id).filter(Boolean);
      const seen = new Set<string>();
      const duplicateIds = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) duplicateIds.add(id);
        seen.add(id);
      }

      return {
        unnamed,
        unlabeled,
        belowMin,
        belowGoal,
        linkBelowMin,
        duplicateIds: [...duplicateIds],
        // Shared app-shell chrome is audited elsewhere; overflow here is the rides main surface.
        overflow: root.scrollWidth - root.clientWidth,
        overflowers: [
          ...mainOverflowers,
          `metrics mainClient=${root.clientWidth} mainScroll=${root.scrollWidth} docOverflow=${rootEl.scrollWidth - window.innerWidth} docOffenders=${docOverflowers.join(',')}`,
        ],
        mainCount: document.querySelectorAll('main').length,
        h1Count: document.querySelectorAll('h1').length,
      };
    },
    { aaMin: AA_MIN, touchGoal: TOUCH_GOAL },
  );

  expect(audit.mainCount, `${label}: one main landmark`).toBe(1);
  expect(audit.h1Count, `${label}: one h1`).toBe(1);
  expect(audit.unnamed, `${label}: unnamed interactive controls`).toEqual([]);
  expect(audit.unlabeled, `${label}: unlabeled form fields`).toEqual([]);
  expect(audit.duplicateIds, `${label}: duplicate ids`).toEqual([]);
  expect(
    audit.overflow,
    `${label}: horizontal overflow (${audit.overflowers.join(' | ')})`,
  ).toBeLessThanOrEqual(1);
  expect(audit.belowMin, `${label}: controls below ${AA_MIN}px AA floor`).toEqual([]);
  expect(audit.linkBelowMin, `${label}: links below ${AA_MIN}px AA floor`).toEqual([]);
  if (options.enforceTouchGoal !== false) {
    expect(audit.belowGoal, `${label}: non-link controls below ${TOUCH_GOAL}px touch goal`).toEqual([]);
  }
  return {
    belowMin: audit.belowMin,
    belowGoal: audit.belowGoal,
    linkBelowMin: audit.linkBelowMin,
  };
}

/** Copy review guard: no urgency/dark-pattern prompts on rides surfaces. */
export async function expectHonestRidesCopy(page: Page, label: string): Promise<void> {
  const body = await page.locator('main').innerText();
  expect(body, `${label}: unexpected dark-pattern copy`).not.toMatch(
    /\b(add (a )?tip|tip now|hurry|last chance|act now|only \d+ (seats?|spots?) left|surge pricing|limited[- ]time offer)\b/i,
  );
  expect(body, `${label}: hard-coded 40% rule copy`).not.toMatch(/40% rule/i);
}

/** Reduced motion: decorative pulse/ping/spin animations collapse. */
export async function expectReducedMotion(page: Page, label: string): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const durations = await page.evaluate(() =>
    [...document.querySelectorAll('main .animate-pulse, main .animate-ping, main .animate-spin, [role="dialog"] .animate-pulse, [role="dialog"] .animate-ping, [role="dialog"] .animate-spin')]
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .map((el) => {
        const style = getComputedStyle(el);
        return {
          cls: el.className.toString().slice(0, 80),
          name: style.animationName,
          duration: style.animationDuration,
        };
      }),
  );
  for (const entry of durations) {
    const seconds = entry.duration.endsWith('ms')
      ? Number.parseFloat(entry.duration) / 1000
      : Number.parseFloat(entry.duration);
    const reduced =
      entry.name === 'none' || (Number.isFinite(seconds) && seconds <= 0.02);
    expect(reduced, `${label}: reduced motion for ${entry.cls}`).toBe(true);
  }
}
