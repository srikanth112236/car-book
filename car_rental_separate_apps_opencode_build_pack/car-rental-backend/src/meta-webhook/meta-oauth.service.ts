import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AuditLogService } from '../common/audit/audit-log.service';
import { encryptValue, decryptValue } from '../common/security/field-encryption';
import { MetaConnection, MetaConnectionDocument } from './schemas/meta-connection.schema';
import {
  MetaOAuthSession,
  MetaOAuthSessionDocument,
} from './schemas/meta-oauth-session.schema';
import { MetaLeadEvent, MetaLeadEventDocument } from './schemas/meta-lead-event.schema';
import { MetaWebhookService } from './meta-webhook.service';

const GRAPH_BASE = 'https://graph.facebook.com/v20.0';
const OAUTH_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_metadata',
  'leads_retrieval',
  'business_management',
];
const FIELD_TARGETS = new Set(['name', 'phone', 'email', 'city', 'notes', 'campaign', 'source']);

function sanitizeFieldMap(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>).slice(0, 40)) {
    const source = String(key || '').trim().slice(0, 100);
    const target = String(value || '').trim().toLowerCase();
    if (source && FIELD_TARGETS.has(target)) out[source] = target;
  }
  return out;
}

@Injectable()
export class MetaOAuthService {
  private readonly logger = new Logger(MetaOAuthService.name);

  constructor(
    private readonly config: ConfigService,
    @InjectModel(MetaConnection.name)
    private readonly connections: Model<MetaConnectionDocument>,
    @InjectModel(MetaOAuthSession.name)
    private readonly sessions: Model<MetaOAuthSessionDocument>,
    @InjectModel(MetaLeadEvent.name)
    private readonly leadEvents: Model<MetaLeadEventDocument>,
    private readonly auditLog: AuditLogService,
    private readonly webhook: MetaWebhookService,
  ) {}

  private appId(): string {
    return String(process.env.META_APP_ID || this.config.get('app.metaAppId') || '').trim();
  }

  private appSecret(): string {
    return String(process.env.META_APP_SECRET || this.config.get('app.metaAppSecret') || '').trim();
  }

  private redirectUri(): string {
    const explicit = String(process.env.META_OAUTH_REDIRECT_URI || '').trim();
    if (explicit) return explicit;
    const base = String(
      process.env.API_PUBLIC_URL || `http://localhost:${process.env.PORT || 4100}`,
    ).replace(/\/$/, '');
    return `${base}/api/v1/meta/oauth/callback`;
  }

  private stateSecret(): string {
    const raw = String(
      process.env.META_OAUTH_STATE_SECRET ||
        process.env.FIELD_ENCRYPTION_KEY ||
        'dev-meta-oauth-state-v1',
    );
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  private signState(payload: Record<string, any>): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.stateSecret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  verifyState(state: string): { companyId: string; userId: string; nonce: string; exp: number } {
    const [body, sig] = String(state || '').split('.');
    if (!body || !sig) throw new BadRequestException('Invalid OAuth state');
    const expected = crypto.createHmac('sha256', this.stateSecret()).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new BadRequestException('Invalid OAuth state');
    }
    let parsed: any;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid OAuth state');
    }
    if (!parsed?.companyId || !parsed?.userId || !parsed?.exp || Number(parsed.exp) < Date.now()) {
      throw new BadRequestException('OAuth state expired');
    }
    return parsed;
  }

  private async graphGet(path: string, params: Record<string, string> = {}, token?: string) {
    const url = new URL(`${GRAPH_BASE}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url.toString(), {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (!res.ok) {
        const detail = body?.error?.message || text.slice(0, 200);
        throw new Error(`Meta Graph ${res.status}: ${detail}`);
      }
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  private async graphPost(path: string, params: Record<string, string>, token: string) {
    const url = new URL(`${GRAPH_BASE}${path}`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(params).toString(),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Meta Graph ${res.status}: ${text.slice(0, 200)}`);
      try {
        return text ? JSON.parse(text) : null;
      } catch {
        return null;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async oauthStart(user: AuthUser) {
    const missing: string[] = [];
    if (!this.appId()) missing.push('META_APP_ID');
    if (!this.appSecret()) missing.push('META_APP_SECRET');
    if (missing.length) {
      return {
        configured: false,
        missing,
        authorizeUrl: null,
        redirectUri: this.redirectUri(),
      };
    }
    const exp = Date.now() + 10 * 60_000;
    const state = this.signState({
      companyId: user.companyId,
      userId: user.sub,
      nonce: crypto.randomBytes(12).toString('base64url'),
      exp,
    });
    const url = new URL(`https://www.facebook.com/v20.0/dialog/oauth`);
    url.searchParams.set('client_id', this.appId());
    url.searchParams.set('redirect_uri', this.redirectUri());
    url.searchParams.set('state', state);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', OAUTH_SCOPES.join(','));
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'meta.oauth_started',
      entity: 'meta_oauth',
      entityId: 'start',
      after: { scopes: OAUTH_SCOPES },
    });
    return { configured: true, missing: [], authorizeUrl: url.toString(), redirectUri: this.redirectUri() };
  }

  /** Exchanges the OAuth code, stores a short-lived server session and returns the SPA redirect URL. */
  async handleCallback(query: Record<string, any>): Promise<string> {
    const webUrl = String(process.env.WEB_URL || 'http://localhost:5174').replace(/\/$/, '');
    if (query?.error) {
      return `${webUrl}/admin/meta?metaError=${encodeURIComponent(String(query.error).slice(0, 120))}`;
    }
    const state = this.verifyState(String(query?.state || ''));
    if (!query?.code) throw new BadRequestException('Missing OAuth code');
    if (!this.appId() || !this.appSecret()) {
      throw new BadRequestException('Meta OAuth app credentials are not configured');
    }
    const short: any = await this.graphGet('/oauth/access_token', {
      client_id: this.appId(),
      client_secret: this.appSecret(),
      redirect_uri: this.redirectUri(),
      code: String(query.code),
    });
    if (!short?.access_token) throw new BadRequestException('Meta did not return an access token');
    const long: any = await this.graphGet('/oauth/access_token', {
      grant_type: 'fb_exchange_token',
      client_id: this.appId(),
      client_secret: this.appSecret(),
      fb_exchange_token: short.access_token,
    });
    const userToken = String(long?.access_token || short.access_token);
    const me: any = await this.graphGet('/me', { fields: 'id,name' }, userToken);
    const accounts: any = await this.graphGet(
      '/me/accounts',
      { fields: 'id,name,access_token,perms', limit: '100' },
      userToken,
    );
    const pages = (Array.isArray(accounts?.data) ? accounts.data : [])
      .filter((page: any) => page?.id && page?.access_token)
      .map((page: any) => ({
        id: String(page.id),
        name: String(page.name || 'Meta Page'),
        accessTokenEnc: String(encryptValue(String(page.access_token))),
      }));
    const sessionId = crypto.randomBytes(24).toString('base64url');
    const expiresAt = new Date(Date.now() + 15 * 60_000);
    await this.sessions.create({
      sessionId,
      companyId: state.companyId,
      userId: state.userId,
      pages,
      oauthUserId: me?.id ? String(me.id) : undefined,
      oauthUserName: me?.name ? String(me.name).slice(0, 200) : undefined,
      expiresAt,
    });
    await this.auditLog.write({
      companyId: state.companyId,
      actorId: state.userId,
      action: 'meta.oauth_completed',
      entity: 'meta_oauth',
      entityId: sessionId,
      after: { pages: pages.length },
    });
    return `${webUrl}/admin/meta?metaSession=${encodeURIComponent(sessionId)}`;
  }

  async getSession(user: AuthUser, sessionId: string) {
    const session: any = await this.sessions
      .findOne({ sessionId: String(sessionId || ''), companyId: user.companyId })
      .lean();
    if (!session) throw new NotFoundException('OAuth session not found');
    if (String(session.userId) !== String(user.sub)) {
      throw new ForbiddenException('OAuth session belongs to another user');
    }
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      throw new BadRequestException('OAuth session expired; reconnect with Meta');
    }
    return {
      sessionId: session.sessionId,
      expiresAt: session.expiresAt,
      oauthUserName: session.oauthUserName || null,
      pages: (session.pages || []).map((page: any) => ({ id: page.id, name: page.name })),
    };
  }

  private masked(connection: any) {
    return {
      _id: connection._id,
      companyId: connection.companyId,
      pageId: connection.pageId,
      pageName: connection.pageName || null,
      formId: connection.formId || null,
      formName: connection.formName || null,
      name: connection.name || null,
      active: connection.active !== false,
      tokenStatus: connection.pageAccessTokenEnc
        ? connection.tokenStatus || 'connected'
        : 'missing',
      tokenConfigured: Boolean(connection.pageAccessTokenEnc),
      tokenExpiresAt: connection.tokenExpiresAt || null,
      oauthUserName: connection.oauthUserName || null,
      connectedAt: connection.connectedAt || null,
      lastSyncAt: connection.lastSyncAt || null,
      lastLeadAt: connection.lastLeadAt || null,
      leadCount: Number(connection.leadCount || 0),
      webhookSubscribed: Boolean(connection.webhookSubscribed),
      fieldMap: connection.fieldMap || {},
      createdBy: connection.createdBy || null,
      createdAt: connection.createdAt,
    };
  }

  async listConnections(user: AuthUser) {
    const rows = await this.connections
      .find({ companyId: user.companyId })
      .sort({ createdAt: -1 })
      .lean();
    return rows.map((row) => this.masked(row));
  }

  async connect(user: AuthUser, dto: Record<string, any>) {
    const pageId = String(dto?.pageId || '').trim();
    if (!pageId) throw new BadRequestException('pageId is required');
    const formId = dto?.formId ? String(dto.formId).trim() : undefined;
    const sessionId = dto?.sessionId ? String(dto.sessionId) : '';
    let token = '';
    let oauthUserName: string | undefined;
    let oauthUserId: string | undefined;
    if (sessionId) {
      const session: any = await this.sessions
        .findOne({ sessionId, companyId: user.companyId })
        .lean();
      if (!session || String(session.userId) !== String(user.sub)) {
        throw new ForbiddenException('OAuth session not found for this user');
      }
      if (new Date(session.expiresAt).getTime() < Date.now()) {
        throw new BadRequestException('OAuth session expired; reconnect with Meta');
      }
      const page = (session.pages || []).find((row: any) => String(row.id) === pageId);
      if (!page) throw new BadRequestException('Selected page is not part of this OAuth session');
      token = String(decryptValue(page.accessTokenEnc) || '');
      oauthUserName = session.oauthUserName;
      oauthUserId = session.oauthUserId;
    } else if (dto?.pageAccessToken) {
      token = String(dto.pageAccessToken).trim();
    }
    let pageName: string | undefined = dto?.pageName ? String(dto.pageName).slice(0, 200) : undefined;
    let formName: string | undefined = dto?.formName ? String(dto.formName).slice(0, 200) : undefined;
    let webhookSubscribed = false;
    if (token) {
      try {
        const page: any = await this.graphGet(`/${encodeURIComponent(pageId)}`, { fields: 'id,name' }, token);
        if (String(page?.id || pageId) !== pageId) {
          throw new BadRequestException('Page token does not match the selected page');
        }
        pageName = page?.name ? String(page.name).slice(0, 200) : pageName;
        if (formId) {
          const form: any = await this.graphGet(
            `/${encodeURIComponent(formId)}`,
            { fields: 'id,name,status' },
            token,
          );
          formName = form?.name ? String(form.name).slice(0, 200) : formName;
        }
        try {
          await this.graphPost(
            `/${encodeURIComponent(pageId)}/subscribed_apps`,
            { subscribed_fields: 'leadgen' },
            token,
          );
          webhookSubscribed = true;
        } catch (err: any) {
          this.logger.warn(`Meta page webhook subscription failed: ${err?.message || err}`);
        }
      } catch (err: any) {
        if (err instanceof BadRequestException) throw err;
        throw new BadRequestException(`Meta verification failed: ${String(err?.message || err).slice(0, 200)}`);
      }
    }
    const filter: any = { companyId: user.companyId, pageId, formId: formId || null };
    const set: any = {
      companyId: user.companyId,
      pageId,
      formId: formId || null,
      name: dto?.name ? String(dto.name).slice(0, 120) : pageName || formName || `Meta page ${pageId}`,
      active: true,
      createdBy: user.email,
      updatedBy: user.email,
      pageName,
      formName,
      oauthUserId,
      oauthUserName,
      webhookSubscribed,
      fieldMap: sanitizeFieldMap(dto?.fieldMap),
    };
    if (token) {
      set.pageAccessTokenEnc = encryptValue(token);
      set.tokenStatus = 'connected';
      set.connectedAt = new Date();
    } else {
      set.tokenStatus = 'missing';
    }
    const saved: any = await this.connections.findOneAndUpdate(
      filter,
      { $set: set, $setOnInsert: { leadCount: 0 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'meta.connection_saved',
      entity: 'meta_connection',
      entityId: String(saved._id),
      after: {
        pageId,
        pageName,
        formId: formId || null,
        formName,
        tokenStatus: set.tokenStatus,
        webhookSubscribed,
        mappedFields: Object.keys(set.fieldMap).length,
      },
    });
    return this.masked(saved);
  }

  async updateConnection(user: AuthUser, id: string, dto: Record<string, any>) {
    const update: any = {};
    if (dto?.name !== undefined) update.name = String(dto.name || '').slice(0, 120);
    if (dto?.formId !== undefined) update.formId = dto.formId ? String(dto.formId) : null;
    if (dto?.formName !== undefined) update.formName = String(dto.formName || '').slice(0, 200) || undefined;
    if (dto?.active !== undefined) update.active = Boolean(dto.active);
    if (dto?.fieldMap !== undefined) update.fieldMap = sanitizeFieldMap(dto.fieldMap);
    update.updatedBy = user.email;
    const saved: any = await this.connections.findOneAndUpdate(
      { _id: id, companyId: user.companyId },
      { $set: update },
      { new: true },
    );
    if (!saved) throw new NotFoundException('Meta connection not found');
    return this.masked(saved);
  }

  async disableConnection(user: AuthUser, id: string) {
    const saved: any = await this.connections.findOneAndUpdate(
      { _id: id, companyId: user.companyId },
      { $set: { active: false, updatedBy: user.email } },
      { new: true },
    );
    if (!saved) throw new NotFoundException('Meta connection not found');
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'meta.connection_disabled',
      entity: 'meta_connection',
      entityId: String(saved._id),
      after: { active: false },
    });
    return this.masked(saved);
  }

  private async connectionForUser(user: AuthUser, id: string) {
    const connection: any = await this.connections.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!connection) throw new NotFoundException('Meta connection not found');
    if (!connection.pageAccessTokenEnc) {
      throw new BadRequestException('Connect this page with Meta OAuth first');
    }
    const token = String(decryptValue(connection.pageAccessTokenEnc) || '');
    if (!token) {
      await this.connections.updateOne({ _id: id }, { $set: { tokenStatus: 'needs_reauth' } });
      throw new BadRequestException('Stored Meta token could not be decrypted; reconnect the page');
    }
    return { connection, token };
  }

  async refreshForms(user: AuthUser, id: string) {
    const { connection, token } = await this.connectionForUser(user, id);
    const body: any = await this.graphGet(
      `/${encodeURIComponent(connection.pageId)}/leadgen_forms`,
      { fields: 'id,name,status', limit: '100' },
      token,
    ).catch(async (err: any) => {
      if (String(err?.message || '').includes('190') || String(err?.message || '').includes('OAuth')) {
        await this.connections.updateOne({ _id: id }, { $set: { tokenStatus: 'needs_reauth' } });
      }
      throw new BadRequestException(`Could not load Meta forms: ${String(err?.message || err).slice(0, 200)}`);
    });
    return {
      pageId: connection.pageId,
      forms: (Array.isArray(body?.data) ? body.data : []).map((form: any) => ({
        id: String(form.id),
        name: String(form.name || 'Meta form'),
        status: form.status ? String(form.status) : null,
      })),
    };
  }

  async syncConnection(user: AuthUser, id: string) {
    const { connection, token } = await this.connectionForUser(user, id);
    const result = await this.webhook.pullConnectionLeads(connection, token);
    await this.connections.updateOne(
      { _id: connection._id, companyId: user.companyId },
      {
        $set: { lastSyncAt: new Date(), tokenStatus: 'connected' },
        $inc: { leadCount: result.created },
      },
    );
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'meta.connection_synced',
      entity: 'meta_connection',
      entityId: String(connection._id),
      after: result,
    });
    return result;
  }

  async listLeadEvents(user: AuthUser, q: Record<string, any> = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = String(q.status);
    if (q.formId) filter.formId = String(q.formId);
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const rows = await this.leadEvents.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    return {
      data: rows,
      summary: await this.leadEvents.aggregate([
        { $match: { companyId: user.companyId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    };
  }

  async retryEvent(user: AuthUser, id: string) {
    return this.webhook.retryEvent(user, id);
  }
}
