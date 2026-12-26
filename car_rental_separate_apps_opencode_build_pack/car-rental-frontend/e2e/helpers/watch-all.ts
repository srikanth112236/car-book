import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

export type WatchSide = 'customer' | 'rider';
export type WatchStatus = 'PASS' | 'FAIL';
export type WatchKind = 'ui' | 'api' | 'config' | 'offline';

export interface WatchStepRecord {
  id: string;
  sequence: number;
  side: WatchSide;
  area: string;
  kind: WatchKind;
  title: string;
  detail: string;
  expected: string;
  actual: string;
  status: WatchStatus;
  error?: string;
  startedAt: string;
  endedAt: string;
  dwellMs: number;
  dwellActualMs: number;
  durationMs: number;
  screenshot?: string;
  url?: string;
}

export interface WatchRunMeta {
  runId: string;
  date: string;
  repoHead: string;
  repoDirtyFiles: number;
  backendUrl: string;
  frontendUrl: string;
  scratchDb: string;
  nodeEnv: string;
  watchSeconds: number;
  watchHeadless: boolean;
  maskedCallProvider: string;
  dispatchOfferTtlSeconds: string;
  frontendViewport: string;
  customerWindowBounds: string;
  riderWindowBounds: string;
  chromeVersion: string;
  serviceWorkers: string;
  note: string;
  externalBlockers: string[];
}

export interface WatchStepOptions<T = void> {
  side: WatchSide;
  area: string;
  kind?: WatchKind;
  title: string;
  detail?: string;
  expected: string;
  action: () => Promise<T | string | void>;
  pages?: Page[];
  screenshotPage?: Page;
  screenshot?: boolean;
}

export interface DwellOptions {
  title: string;
  detail?: string;
  sides?: { customer?: string; rider?: string };
  side?: WatchSide;
  area?: string;
  kind?: WatchKind;
  expected?: string;
  actual?: string;
}

export function resolveWatchMs(): number {
  const raw = process.env.E2E_WATCH_SECONDS;
  if (raw === undefined || String(raw).trim() === '') return 5000;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return 5000;
  return Math.round(seconds * 1000);
}

function cleanCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

function html(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? 'Unknown error');
}

function readRepoState(): { head: string; dirty: number } {
  try {
    const repoRoot = path.resolve(process.cwd(), '..', '..');
    const head = execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
    const status = execSync('git status --porcelain', { cwd: repoRoot, encoding: 'utf8' });
    const dirty = status.split(/\r?\n/).filter((line) => line.trim()).length;
    return { head, dirty };
  } catch {
    return { head: 'unknown', dirty: -1 };
  }
}

function makeRunId(): string {
  const fixed = String(process.env.E2E_WATCH_RUN_ID ?? '').trim();
  if (fixed) return fixed.replace(/[^A-Za-z0-9._-]/g, '-');
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `watch-all-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export class WatchAllRecorder {
  readonly runId: string;
  readonly outDir: string;
  readonly shotsDir: string;
  readonly watchMs: number;
  readonly startedAt = new Date();
  readonly steps: WatchStepRecord[] = [];
  readonly meta: WatchRunMeta;
  private readonly jsonlPath: string;
  private readonly timelinePath: string;
  private counters: Record<WatchSide, number> = { customer: 0, rider: 0 };
  private customerPage: Page | null = null;
  private riderPage: Page | null = null;

  constructor(metaOverrides: Partial<WatchRunMeta> = {}) {
    this.runId = metaOverrides.runId ?? makeRunId();
    this.outDir = path.resolve(process.cwd(), 'test-results', 'watch-all-5s', this.runId);
    this.shotsDir = path.join(this.outDir, 'screenshots');
    this.watchMs = metaOverrides.watchSeconds !== undefined ? metaOverrides.watchSeconds * 1000 : resolveWatchMs();
    fs.mkdirSync(this.shotsDir, { recursive: true });
    this.jsonlPath = path.join(this.outDir, 'results.jsonl');
    this.timelinePath = path.join(this.outDir, 'timeline.txt');
    fs.writeFileSync(this.jsonlPath, '', 'utf8');
    fs.writeFileSync(this.timelinePath, '', 'utf8');
    const repo = readRepoState();
    this.meta = {
      runId: this.runId,
      date: this.startedAt.toISOString(),
      repoHead: repo.head,
      repoDirtyFiles: repo.dirty,
      backendUrl: process.env.E2E_API_URL ?? 'http://localhost:4200/api/v1',
      frontendUrl: process.env.E2E_BASE_URL ?? 'http://localhost:5185',
      scratchDb: process.env.MONGODB_URI ?? 'mongodb://localhost:27017/car_rental_e2e_rt_20261220',
      nodeEnv: process.env.NODE_ENV ?? 'development',
      watchSeconds: this.watchMs / 1000,
      watchHeadless: process.env.E2E_WATCH_HEADLESS === '1',
      maskedCallProvider: process.env.DELIVERY_MASKED_CALL_PROVIDER ?? 'stub (backend local env)',
      dispatchOfferTtlSeconds: process.env.DELIVERY_DISPATCH_OFFER_TTL_SECONDS ?? '180 (watch-mode backend)',
      frontendViewport: 'pending (set from browser page viewport)',
      customerWindowBounds: 'pending',
      riderWindowBounds: 'pending',
      chromeVersion: 'pending',
      serviceWorkers: 'block (watch-all stability policy; offline/PWA shell verified separately)',
      note: 'Local full-stack dev/stub run only. No live payment, maps, KYC, push, OTP, email or telephony provider evidence is claimed.',
      externalBlockers: [
        'Live Razorpay/UPI/payout/COD money movement and sandbox evidence',
        'Live KYC provider credentials and account sign-off',
        'Live maps/routing/geocoding provider keys and quota approval',
        'Real Web Push/FCM/APNs provider credentials and device evidence',
        'Real SMS/WhatsApp DLT OTP provider credentials and template registration',
        'Real customer email delivery provider credentials/domain verification',
        'Live masked-call carrier, PSTN bridging, recording/consent and telecom sign-off',
        'Legal/finance/insurance/DPDP/contractor/GST approvals and signed production launch checklist',
      ],
      ...metaOverrides,
    };
  }

  attachPages(customer: Page, rider: Page): void {
    this.customerPage = customer;
    this.riderPage = rider;
    const viewport = customer.viewportSize() ?? rider.viewportSize();
    if (viewport) {
      this.meta.frontendViewport = `${viewport.width}x${viewport.height} (mobile)`;
    }
  }

  setMeta(partial: Partial<WatchRunMeta>): void {
    Object.assign(this.meta, partial);
  }

  private nextId(side: WatchSide): string {
    this.counters[side] += 1;
    const prefix = side === 'customer' ? 'C' : 'R';
    return `${prefix}-${String(this.counters[side]).padStart(3, '0')}`;
  }

  private pagesFor(side: WatchSide, pages?: Page[]): Page[] {
    if (pages && pages.length) return pages;
    const fallback = side === 'customer' ? this.customerPage : this.riderPage;
    return fallback ? [fallback] : [];
  }

  private async clearOverlays(pages: Page[]): Promise<void> {
    const all = [this.customerPage, this.riderPage, ...pages].filter(Boolean) as Page[];
    for (const page of new Set(all)) {
      await page
        .evaluate(() => {
          document.getElementById('watch-all-overlay')?.remove();
          const timer = (window as any).__watchAllTimer;
          if (timer) window.clearInterval(timer);
          (window as any).__watchAllTimer = null;
        })
        .catch(() => undefined);
    }
  }

  private async paintOverlay(
    page: Page,
    input: {
      id: string;
      sequence: number;
      side: WatchSide;
      area: string;
      title: string;
      detail: string;
      expected: string;
      actual: string;
      status: WatchStatus;
      seconds: number;
    },
  ): Promise<void> {
    await page
      .evaluate((payload) => {
        const old = document.getElementById('watch-all-overlay');
        if (old) old.remove();
        const existingTimer = (window as any).__watchAllTimer;
        if (existingTimer) window.clearInterval(existingTimer);
        const el = document.createElement('div');
        el.id = 'watch-all-overlay';
        el.setAttribute('data-testid', 'watch-all-overlay');
        const bg =
          payload.status === 'PASS'
            ? 'linear-gradient(135deg,rgba(7,33,28,.97),rgba(14,69,56,.97))'
            : 'linear-gradient(135deg,rgba(53,12,12,.97),rgba(120,24,24,.97))';
        el.style.cssText = [
          'position:fixed',
          'left:6px',
          'right:6px',
          'top:6px',
          'z-index:2147483647',
          'background:' + bg,
          'color:#fff',
          'border:1px solid ' + (payload.status === 'PASS' ? '#7ee2c4' : '#ffb4b4'),
          'border-radius:12px',
          'padding:9px 11px',
          'font:600 11px/1.35 system-ui,sans-serif',
          'box-shadow:0 10px 35px rgba(0,0,0,.42)',
          'pointer-events:none',
          'white-space:normal',
          'max-height:46vh',
          'overflow:hidden',
        ].join(';');
        document.body.appendChild(el);
        let remaining = Math.max(0, payload.seconds);
        const render = () => {
          const status = payload.status === 'PASS' ? 'PASS' : 'FAIL';
          el.innerHTML =
            `<div style="display:flex;justify-content:space-between;gap:8px;font-size:9px;letter-spacing:.12em;text-transform:uppercase;color:#b9f3e2">` +
            `<span>WATCH-ALL · ${payload.id} · ${payload.side === 'customer' ? 'CUSTOMER' : 'CAPTAIN/RIDER'}</span>` +
            `<span>${payload.seconds}s · ${remaining}s</span></div>` +
            `<div style="font-size:13px;font-weight:800;margin-top:2px">Step ${payload.sequence}: ${escapeHtml(payload.title)}</div>` +
            `<div style="margin-top:3px;color:#e2f4ee">Action/Area: ${escapeHtml(payload.area)} · ${escapeHtml(payload.detail)}</div>` +
            `<div style="margin-top:3px;color:#d7efe8">Expected: ${escapeHtml(payload.expected)}</div>` +
            `<div style="margin-top:2px;color:${status === 'PASS' ? '#b9f3e2' : '#ffd0d0'};font-weight:800">${status}: ${escapeHtml(payload.actual)}</div>`;
        };
        function escapeHtml(value: unknown) {
          return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
        }
        render();
        const timer = window.setInterval(() => {
          remaining -= 1;
          if (remaining <= 0) {
            remaining = 0;
            window.clearInterval(timer);
          }
          render();
        }, 1000);
        (window as any).__watchAllTimer = timer;
      }, input)
      .catch(() => undefined);
  }

  private async capture(page: Page | undefined, id: string): Promise<string | undefined> {
    if (!page || process.env.E2E_WATCH_SCREENSHOTS === '0') return undefined;
    const rel = `screenshots/${id}.png`;
    try {
      await page.screenshot({ path: path.join(this.outDir, rel), fullPage: false });
      return rel;
    } catch {
      return undefined;
    }
  }

  private async holdStep(input: {
    id: string;
    sequence: number;
    side: WatchSide;
    area: string;
    kind: WatchKind;
    title: string;
    detail: string;
    expected: string;
    actual: string;
    status: WatchStatus;
    error?: string;
    pages: Page[];
    screenshotPage?: Page;
    screenshot?: boolean;
    startedAt: Date;
  }): Promise<WatchStepRecord> {
    // Paint the same live status banner in BOTH visible mobile windows for
    // every step (UI or API) so the run never looks frozen while an API-only
    // action is being checked.
    const allVisiblePages = [this.customerPage, this.riderPage].filter(Boolean) as Page[];
    const activePages = allVisiblePages.length ? allVisiblePages : input.pages;
    const screenshotPage = input.screenshotPage ?? activePages[0];
    await this.clearOverlays(activePages);
    const paintPayload = {
      id: input.id,
      sequence: input.sequence,
      side: input.side,
      area: input.area,
      title: input.title,
      detail: input.detail,
      expected: input.expected,
      actual: input.actual,
      status: input.status,
      seconds: Math.round(this.watchMs / 1000),
    };
    await Promise.all(activePages.map((page) => this.paintOverlay(page, paintPayload)));
    const holdStart = Date.now();
    if (this.watchMs > 0 && activePages.length) {
      await activePages[0].waitForTimeout(this.watchMs).catch(() => undefined);
    }
    const dwellActualMs = Date.now() - holdStart;
    const screenshot =
      input.screenshot === false ? undefined : await this.capture(screenshotPage, input.id);
    const endedAt = new Date();
    const record: WatchStepRecord = {
      id: input.id,
      sequence: input.sequence,
      side: input.side,
      area: input.area,
      kind: input.kind,
      title: input.title,
      detail: input.detail,
      expected: input.expected,
      actual: input.actual,
      status: input.status,
      ...(input.error ? { error: input.error } : {}),
      startedAt: input.startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      dwellMs: this.watchMs,
      dwellActualMs,
      durationMs: endedAt.getTime() - input.startedAt.getTime(),
      ...(screenshot ? { screenshot } : {}),
      ...(screenshotPage ? { url: screenshotPage.url() } : {}),
    };
    this.steps.push(record);
    fs.appendFileSync(this.jsonlPath, `${JSON.stringify(record)}\n`, 'utf8');
    const line = `${String(record.sequence).padStart(3, '0')} ${record.id} [${record.side}/${record.kind}] ${record.status} dwell=${record.dwellActualMs}ms area=${record.area} title=${record.title}`;
    fs.appendFileSync(this.timelinePath, `${record.startedAt} ${line}\n`, 'utf8');
    console.log(`[watch-all ${line}]`);
    return record;
  }

  /** Execute one real action/assertion, then hold result on screen for the configured dwell. */
  async step<T = void>(options: WatchStepOptions<T>): Promise<T> {
    const id = this.nextId(options.side);
    const sequence = this.steps.length + 1;
    const startedAt = new Date();
    const pages = this.pagesFor(options.side, options.pages);
    let status: WatchStatus = 'PASS';
    let actual = options.expected;
    let error: string | undefined;
    let result: T | undefined;
    try {
      const returned = await options.action();
      if (typeof returned === 'string' && returned.trim()) {
        actual = returned.trim();
      }
      result = returned as T;
    } catch (err) {
      status = 'FAIL';
      error = errorText(err);
      actual = `FAILED: ${error}`;
    }
    const record = await this.holdStep({
      id,
      sequence,
      side: options.side,
      area: options.area,
      kind: options.kind ?? 'api',
      title: options.title,
      detail: options.detail ?? options.area,
      expected: options.expected,
      actual,
      status,
      ...(error ? { error } : {}),
      pages,
      screenshotPage: options.screenshotPage,
      screenshot: options.screenshot,
      startedAt,
    });
    if (status === 'FAIL') {
      throw new Error(`[watch-all ${id}] ${options.title} failed: ${record.error}`);
    }
    return result as T;
  }

  /** Hold an already-performed UI action/result for the configured dwell (used by the integrated lifecycle code). */
  async dwell(options: DwellOptions): Promise<WatchStepRecord> {
    const sides = options.sides ?? {};
    const toCustomer = sides.customer !== undefined;
    const toRider = sides.rider !== undefined;
    const side: WatchSide = options.side ?? (toCustomer ? 'customer' : 'rider');
    const pages: Page[] = [];
    if (toCustomer && this.customerPage) pages.push(this.customerPage);
    if (toRider && this.riderPage) pages.push(this.riderPage);
    if (!pages.length && this.customerPage) pages.push(this.customerPage);
    const id = this.nextId(side);
    return this.holdStep({
      id,
      sequence: this.steps.length + 1,
      side,
      area: options.area ?? 'Integrated UI lifecycle',
      kind: options.kind ?? 'ui',
      title: options.title,
      detail: options.detail ?? options.title,
      expected: options.expected ?? options.title,
      actual: options.actual ?? options.detail ?? 'Visible and verified',
      status: 'PASS',
      pages,
      screenshotPage: side === 'rider' && this.riderPage ? this.riderPage : this.customerPage ?? pages[0],
      screenshot: true,
      startedAt: new Date(),
    });
  }

  private summary() {
    const total = this.steps.length;
    const passed = this.steps.filter((s) => s.status === 'PASS').length;
    const failed = this.steps.filter((s) => s.status === 'FAIL').length;
    const bySide = {
      customer: this.steps.filter((s) => s.side === 'customer').length,
      rider: this.steps.filter((s) => s.side === 'rider').length,
    };
    const byArea: Record<string, number> = {};
    for (const step of this.steps) byArea[step.area] = (byArea[step.area] ?? 0) + 1;
    return {
      total,
      passed,
      failed,
      bySide,
      byArea,
      totalDwellMs: this.steps.reduce((sum, s) => sum + s.dwellActualMs, 0),
      totalDurationMs: this.steps.reduce((sum, s) => sum + s.durationMs, 0),
    };
  }

  async finalize(testInfo?: TestInfo, failure?: unknown): Promise<string> {
    const endedAt = new Date();
    const summary = this.summary();
    const failureText = failure ? errorText(failure) : undefined;
    const report = {
      meta: { ...this.meta, endedAt: endedAt.toISOString() },
      status: summary.failed > 0 || failureText ? 'FAILED' : 'PASS',
      failure: failureText,
      summary,
      steps: this.steps,
    };
    const jsonPath = path.join(this.outDir, 'report.json');
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
    await testInfo
      ?.attach('watch-all-report.json', { path: jsonPath, contentType: 'application/json' })
      .catch(() => undefined);

    const md: string[] = [];
    md.push('# Watch-All Customer + Rider E2E Report');
    md.push('');
    md.push(`- Run ID: \`${this.meta.runId}\``);
    md.push(`- Status: **${report.status}**`);
    md.push(`- Date: \`${this.meta.date}\` → \`${report.meta.endedAt}\``);
    md.push(`- Repo HEAD: \`${this.meta.repoHead}\` (dirty shared files: ${this.meta.repoDirtyFiles})`);
    md.push(`- Backend: \`${this.meta.backendUrl}\` · Frontend: \`${this.meta.frontendUrl}\``);
    md.push(`- Scratch DB: \`${this.meta.scratchDb}\``);
    md.push(`- Dwell: **${this.meta.watchSeconds}s** per step · Viewport: ${this.meta.frontendViewport} · Headless: ${this.meta.watchHeadless}`);
    md.push(`- Windows: customer=${this.meta.customerWindowBounds} · rider=${this.meta.riderWindowBounds}`);
    md.push(`- Chrome: ${this.meta.chromeVersion} · Masked-call: ${this.meta.maskedCallProvider} · Offer TTL: ${this.meta.dispatchOfferTtlSeconds}`);
    md.push('');
    md.push(`## Summary`);
    md.push('');
    md.push(`- Total feature/action steps: **${summary.total}**`);
    md.push(`- PASS: **${summary.passed}** · FAIL: **${summary.failed}**`);
    md.push(`- Customer steps: **${summary.bySide.customer}** · Rider steps: **${summary.bySide.rider}**`);
    md.push(`- Total visible dwell: ${(summary.totalDwellMs / 1000).toFixed(1)}s · Step duration sum: ${(summary.totalDurationMs / 1000).toFixed(1)}s`);
    md.push(`- Note: ${this.meta.note}`);
    if (failureText) md.push(`- Failure: ${failureText}`);
    md.push('');
    md.push(`## Feature-by-feature report (pin to pin)`);
    md.push('');
    md.push('| # | ID | Side | Area | Kind | Action / Feature | Expected | Actual | Result | Dwell | Screenshot |');
    md.push('|---|---|---|---|---|---|---|---|---|---|---|');
    for (const step of this.steps) {
      md.push(
        `| ${step.sequence} | ${step.id} | ${step.side} | ${cleanCell(step.area)} | ${step.kind} | ${cleanCell(step.title)} — ${cleanCell(step.detail)} | ${cleanCell(step.expected)} | ${cleanCell(step.actual)} | **${step.status}** | ${step.dwellActualMs}ms | ${step.screenshot ? `[${step.id}](${step.screenshot})` : '-'} |`,
      );
    }
    md.push('');
    md.push('## External live services not claimed');
    md.push('');
    for (const item of this.meta.externalBlockers) md.push(`- ${item}`);
    md.push('');
    md.push('Local dev/stub only. No live provider or production launch evidence is claimed.');
    fs.writeFileSync(path.join(this.outDir, 'report.md'), md.join('\n'), 'utf8');

    const areaRows = Object.entries(summary.byArea)
      .map(([area, count]) => `<tr><td>${html(area)}</td><td>${count}</td></tr>`)
      .join('');
    const stepRows = this.steps
      .map(
        (s) =>
          `<tr class="${s.status === 'PASS' ? 'pass' : 'fail'}"><td>${s.sequence}</td><td>${html(s.id)}</td><td>${html(s.side)}</td><td>${html(s.area)}</td><td>${html(s.kind)}</td><td><strong>${html(s.title)}</strong><br><small>${html(s.detail)}</small></td><td>${html(s.expected)}</td><td>${html(s.actual)}</td><td><strong>${s.status}</strong></td><td>${s.dwellActualMs}ms</td><td>${s.screenshot ? `<a href="${html(s.screenshot)}">PNG</a>` : '-'}</td></tr>`,
      )
      .join('');
    const htmlDoc = `<!doctype html><html><head><meta charset="utf-8"><title>Watch-All E2E ${html(this.meta.runId)}</title><style>body{font:14px system-ui;margin:20px;background:#f7f5f0;color:#12201c}h1{margin:0 0 8px}table{border-collapse:collapse;width:100%;background:#fff;margin:14px 0}th,td{border:1px solid #ddd;padding:6px;text-align:left;vertical-align:top;font-size:12px}th{background:#123a31;color:#fff;position:sticky;top:0}tr.fail{background:#fee}tr.pass td:nth-child(9){color:#0f6b3a}.meta{background:#fff;padding:12px;border-radius:10px;border:1px solid #ddd}</style></head><body><h1>Watch-All Customer + Rider E2E Report</h1><div class="meta"><p>Run <b>${html(this.meta.runId)}</b> — Status <b>${report.status}</b> — ${html(this.meta.date)}</p><p>Total <b>${summary.total}</b> · PASS <b>${summary.passed}</b> · FAIL <b>${summary.failed}</b> · Customer ${summary.bySide.customer} · Rider ${summary.bySide.rider} · Dwell ${this.meta.watchSeconds}s/step</p><p>HEAD <code>${html(this.meta.repoHead)}</code> · Backend ${html(this.meta.backendUrl)} · DB ${html(this.meta.scratchDb)}</p><p>${html(this.meta.note)}</p></div><h2>By area</h2><table><tr><th>Area</th><th>Steps</th></tr>${areaRows}</table><h2>Feature-by-feature pin-to-pin report</h2><table><tr><th>#</th><th>ID</th><th>Side</th><th>Area</th><th>Kind</th><th>Feature/Action</th><th>Expected</th><th>Actual</th><th>Result</th><th>Dwell</th><th>Shot</th></tr>${stepRows}</table><h2>External live services not claimed</h2><ul>${this.meta.externalBlockers.map((x) => `<li>${html(x)}</li>`).join('')}</ul></body></html>`;
    fs.writeFileSync(path.join(this.outDir, 'report.html'), htmlDoc, 'utf8');
    const latest = path.resolve(process.cwd(), 'test-results', 'watch-all-5s', 'latest.json');
    fs.writeFileSync(
      latest,
      JSON.stringify({ runId: this.runId, outDir: this.outDir, report: path.join(this.outDir, 'report.json') }, null, 2),
      'utf8',
    );
    if (failureText) console.error(`[watch-all] FAILED: ${failureText}`);
    console.log(`[watch-all] report written: ${this.outDir}`);
    return this.outDir;
  }
}
