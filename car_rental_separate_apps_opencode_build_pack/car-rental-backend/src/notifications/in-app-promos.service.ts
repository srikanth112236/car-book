import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  InAppPromoBroadcastLog,
  InAppPromoBroadcastLogDocument,
  InAppPromoClaim,
  InAppPromoClaimDocument,
  InAppPromoEvent,
  InAppPromoEventDocument,
  InAppPromoEventType,
  InAppPromoTemplate,
  InAppPromoTemplateDocument,
  InAppPromoTrigger,
} from './schemas/in-app-promo.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { classifyLifecycleSegment } from './lifecycle-segmenter.rules';
import { DEFAULT_IN_APP_PROMO_TEMPLATES } from './in-app-promos.seed-data';
import { RealtimeGateway } from './realtime.gateway';

@Injectable()
export class InAppPromosService {
  constructor(
    @InjectModel(InAppPromoTemplate.name)
    private readonly templateModel: Model<InAppPromoTemplateDocument>,
    @InjectModel(InAppPromoEvent.name)
    private readonly eventModel: Model<InAppPromoEventDocument>,
    @InjectModel(InAppPromoClaim.name)
    private readonly claimModel: Model<InAppPromoClaimDocument>,
    @InjectModel(InAppPromoBroadcastLog.name)
    private readonly broadcastLogModel: Model<InAppPromoBroadcastLogDocument>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<BookingDocument>,
    private readonly realtime: RealtimeGateway,
  ) {}

  private async resolveLiveCustomerStats(userId: string): Promise<{
    segment: string;
    tripsLast7Days: number;
    tripsLast30Days: number;
    joinedFriends: number;
  }> {
    try {
      const now = Date.now();
      const since30d = new Date(now - 30 * 86_400_000);
      const since7d = new Date(now - 7 * 86_400_000);
      const bookings: any[] = await this.bookingModel
        .find({ customerId: userId, createdAt: { $gte: since30d } })
        .select('total status createdAt')
        .limit(100)
        .lean();
      const tripsLast30Days = bookings.length;
      const tripsLast7Days = bookings.filter(
        (b) =>
          new Date(b.createdAt || 0) >= since7d &&
          ['Completed', 'Closed'].includes(String(b.status || '')),
      ).length;
      const valueLast30Days = bookings.reduce((sum, b) => sum + Number(b.total || 0), 0);
      const lastMs = bookings.reduce(
        (max, b) => Math.max(max, new Date(b.createdAt || 0).getTime()),
        0,
      );
      const daysSinceLastActivity = lastMs
        ? Math.max(0, Math.floor((now - lastMs) / 86_400_000))
        : 15;
      const joinedFriends = await this.bookingModel.db
        .collection('referrals')
        .countDocuments({ referrerCustomerId: userId })
        .catch(() => 0);

      const segment = classifyLifecycleSegment({
        audience: 'customer',
        accountAgeDays: 30,
        daysSinceLastActivity,
        tripsLast30Days,
        valueLast30Days,
      }).segment;

      return { segment, tripsLast7Days, tripsLast30Days, joinedFriends };
    } catch {
      return { segment: 'habitual', tripsLast7Days: 0, tripsLast30Days: 0, joinedFriends: 0 };
    }
  }

  async seedDefaults() {
    let inserted = 0;
    let skipped = 0;
    for (const tpl of DEFAULT_IN_APP_PROMO_TEMPLATES) {
      const exists = await this.templateModel.exists({ key: tpl.key });
      if (exists) {
        skipped += 1;
        continue;
      }
      await this.templateModel.create(tpl);
      inserted += 1;
    }
    const total = await this.templateModel.countDocuments();
    return { success: true, inserted, skipped, total };
  }

  async listTemplates() {
    const templates = await this.templateModel
      .find()
      .sort({ priority: -1, createdAt: -1 })
      .lean();
    const ids = templates.map((t: any) => String(t._id));
    const stats = ids.length
      ? await this.eventModel.aggregate([
          { $match: { templateId: { $in: ids } } },
          {
            $group: {
              _id: { templateId: '$templateId', eventType: '$eventType' },
              count: { $sum: 1 },
            },
          },
        ])
      : [];

    const byId = new Map<string, Record<string, number>>();
    for (const row of stats) {
      const tid = String(row._id.templateId);
      const map = byId.get(tid) || {};
      map[row._id.eventType] = Number(row.count || 0);
      byId.set(tid, map);
    }

    return {
      success: true,
      data: templates.map((t: any) => {
        const m = byId.get(String(t._id)) || {};
        const impressions = m.impression || 0;
        const clicks = (m.interact || 0) + (m.apply || 0) + (m.coupon_copy || 0);
        return {
          ...t,
          metrics: {
            impressions,
            clicks,
            claims: m.claim || t.claimsCount || 0,
            dismisses: m.dismiss || 0,
            ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : 0,
          },
        };
      }),
    };
  }

  async createTemplate(body: Partial<InAppPromoTemplate>) {
    const key = String(body.key || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_');
    if (!key) throw new BadRequestException('Template key is required');
    const exists = await this.templateModel.exists({ key });
    if (exists) throw new ConflictException(`Template key '${key}' already exists`);

    const created = await this.templateModel.create({
      ...body,
      key,
      audience: 'customer',
      isSystemSeed: false,
      claimsCount: 0,
    });
    return { success: true, data: created.toObject() };
  }

  async updateTemplate(id: string, patch: Partial<InAppPromoTemplate>) {
    const allowed: Record<string, any> = { ...patch };
    delete allowed._id;
    delete allowed.key;
    delete allowed.claimsCount;
    delete allowed.isSystemSeed;

    const updated = await this.templateModel
      .findByIdAndUpdate(id, { $set: allowed }, { returnDocument: 'after' })
      .lean();
    if (!updated) throw new NotFoundException('Promo template not found');
    return { success: true, data: updated };
  }

  async duplicateTemplate(id: string) {
    const source: any = await this.templateModel.findById(id).lean();
    if (!source) throw new NotFoundException('Promo template not found');
    const copyKey = `${source.key}_copy_${Date.now().toString(36).slice(-4)}`;
    delete source._id;
    delete source.createdAt;
    delete source.updatedAt;
    const created = await this.templateModel.create({
      ...source,
      key: copyKey,
      name: `${source.name} (Copy)`,
      active: false,
      isSystemSeed: false,
      claimsCount: 0,
    });
    return { success: true, data: created.toObject() };
  }

  async toggleActive(id: string, active?: boolean) {
    const doc = await this.templateModel.findById(id);
    if (!doc) throw new NotFoundException('Promo template not found');
    doc.active = typeof active === 'boolean' ? active : !doc.active;
    await doc.save();
    return { success: true, data: doc.toObject() };
  }

  async deleteTemplate(id: string) {
    const deleted = await this.templateModel.findByIdAndDelete(id).lean();
    if (!deleted) throw new NotFoundException('Promo template not found');
    return { success: true, deletedId: id };
  }

  async broadcastLive(
    id: string,
    opts: {
      companyId?: string;
      dryRun?: boolean;
      durationMinutes?: number;
      delayMinutes?: number;
    } = {},
  ) {
    const tpl: any = await this.templateModel.findById(id).lean();
    if (!tpl) throw new NotFoundException('Promo template not found');

    const durationMinutes = Math.max(0, Math.min(120, Math.round(Number(opts.durationMinutes || 0))));
    const delayMinutes = Math.max(0, Math.min(120, Math.round(Number(opts.delayMinutes || 0))));
    const fireAtMs = Date.now() + delayMinutes * 60_000;
    const expiresAt =
      durationMinutes > 0 ? new Date(fireAtMs + durationMinutes * 60_000).toISOString() : null;

    const payload = {
      id: String(tpl._id),
      key: tpl.key,
      format: tpl.format,
      title: tpl.title,
      body: tpl.body,
      ctaLabel: tpl.ctaLabel,
      deepLink: tpl.deepLink,
      couponCode: tpl.couponCode,
      imageUrl: tpl.imageUrl,
      accentColor: tpl.accentColor,
      interactiveConfig: {
        ...(tpl.interactiveConfig || {}),
        ...(durationMinutes > 0 ? { countdownSeconds: durationMinutes * 60 } : {}),
      },
      sentAt: new Date(fireAtMs).toISOString(),
      expiresAt,
      durationMinutes,
    };

    if (!opts.dryRun) {
      if (delayMinutes > 0) {
        const timer = setTimeout(() => {
          this.realtime.emitToCustomers('promo.in_app', payload, opts.companyId);
        }, delayMinutes * 60_000);
        if (typeof timer.unref === 'function') timer.unref();
      } else {
        this.realtime.emitToCustomers('promo.in_app', payload, opts.companyId);
      }
    }
    const scope = opts.companyId ? `customers:${opts.companyId}` : 'all_customers';
    await this.broadcastLogModel
      .create({
        templateId: String(tpl._id),
        templateKey: String(tpl.key),
        templateName: String(tpl.name || tpl.title || tpl.key),
        format: String(tpl.format || ''),
        scope,
        durationMinutes,
        delayMinutes,
        dryRun: Boolean(opts.dryRun),
        firesAt: new Date(fireAtMs),
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      })
      .catch(() => {
        /* non-blocking audit log */
      });

    return {
      success: true,
      dryRun: Boolean(opts.dryRun),
      scheduled: delayMinutes > 0,
      delayMinutes,
      durationMinutes,
      firesAt: new Date(fireAtMs).toISOString(),
      expiresAt,
      scope,
      payload,
    };
  }

  async getBroadcastLogs(limit = 30) {
    const data = await this.broadcastLogModel
      .find()
      .sort({ createdAt: -1 })
      .limit(Math.max(1, Math.min(100, limit)))
      .lean();
    return { success: true, data };
  }

  private isWithinSchedule(tpl: any, now: Date): boolean {
    const tz = tpl.timezone || 'Asia/Kolkata';
    let dayOfWeek = now.getDay();
    let minutesOfDay = now.getHours() * 60 + now.getMinutes();
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const map: Record<string, string> = {};
      for (const p of parts) map[p.type] = p.value;
      const wdMap: Record<string, number> = {
        Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
      };
      if (map.weekday && wdMap[map.weekday] !== undefined) dayOfWeek = wdMap[map.weekday];
      const h = Number(map.hour ?? now.getHours()) % 24;
      const m = Number(map.minute ?? now.getMinutes());
      minutesOfDay = h * 60 + m;
    } catch {
      /* fallback to server local time */
    }

    if (Array.isArray(tpl.scheduleDays) && tpl.scheduleDays.length > 0) {
      if (!tpl.scheduleDays.includes(dayOfWeek)) return false;
    }

    const start = String(tpl.windowStart || '').trim();
    const end = String(tpl.windowEnd || '').trim();
    if (/^\d{2}:\d{2}$/.test(start) && /^\d{2}:\d{2}$/.test(end)) {
      const [sh, sm] = start.split(':').map(Number);
      const [eh, em] = end.split(':').map(Number);
      const sMin = sh * 60 + sm;
      const eMin = eh * 60 + em;
      if (sMin <= eMin) {
        if (minutesOfDay < sMin || minutesOfDay > eMin) return false;
      } else {
        // Overnight window (e.g. 22:00 - 06:00)
        if (minutesOfDay < sMin && minutesOfDay > eMin) return false;
      }
    }
    return true;
  }

  async getActiveForUser(input: {
    userId: string;
    trigger?: InAppPromoTrigger;
    segment?: string;
    limit?: number;
  }) {
    const now = new Date();
    const filter: any = {
      active: true,
      audience: 'customer',
      $and: [
        { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
        { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
      ],
    };
    if (input.trigger) filter.trigger = input.trigger;

    const candidates: any[] = await this.templateModel
      .find(filter)
      .sort({ priority: -1, updatedAt: -1 })
      .limit(20)
      .lean();

    if (candidates.length === 0) return { success: true, data: [] };

    const ids = candidates.map((c) => String(c._id));
    const [events, claims] = await Promise.all([
      this.eventModel
        .find({ templateId: { $in: ids }, userId: input.userId })
        .select('templateId eventType createdAt')
        .lean(),
      this.claimModel
        .find({ templateId: { $in: ids }, userId: input.userId })
        .select('templateId status')
        .lean(),
    ]);

    const stats = await this.resolveLiveCustomerStats(input.userId);
    const resolvedSegment = input.segment || stats.segment;
    const claimedSet = new Set(claims.map((c: any) => String(c.templateId)));
    const out: any[] = [];
    const maxItems = Math.max(1, Math.min(5, input.limit ?? 3));

    for (const tpl of candidates) {
      const tid = String(tpl._id);
      if (!this.isWithinSchedule(tpl, now)) continue;
      if (
        Array.isArray(tpl.segmentFilter) &&
        tpl.segmentFilter.length > 0 &&
        !tpl.segmentFilter.includes(resolvedSegment)
      ) {
        continue;
      }
      if (tpl.totalClaimsLimit > 0 && tpl.claimsCount >= tpl.totalClaimsLimit) {
        continue;
      }
      if (claimedSet.has(tid) && ['scratch_card', 'reward_wheel', 'confetti_modal'].includes(tpl.format)) {
        continue;
      }

      const userEvents = events.filter((e: any) => String(e.templateId) === tid);
      const impressions = userEvents.filter((e: any) => e.eventType === 'impression').length;
      if (impressions >= (tpl.maxImpressionsPerUser || 3)) continue;

      if ((tpl.cooldownHours || 0) > 0 && userEvents.length > 0) {
        const latestMs = userEvents.reduce(
          (max: number, e: any) => Math.max(max, new Date(e.createdAt || 0).getTime()),
          0,
        );
        if (Date.now() - latestMs < tpl.cooldownHours * 3_600_000) continue;
      }

      const liveConfig: Record<string, any> = { ...(tpl.interactiveConfig || {}) };
      let title = tpl.title;
      if (tpl.format === 'streak_bar') {
        const goal = Math.max(1, Number(liveConfig.goalTrips || 3));
        liveConfig.currentTrips = Math.min(goal, stats.tripsLast7Days);
        title = `${liveConfig.currentTrips} of ${goal} rides done this week`;
      } else if (tpl.format === 'share_sheet') {
        liveConfig.joinedFriends = stats.joinedFriends;
      } else if (tpl.format === 'interactive_slider' && stats.tripsLast30Days > 0) {
        liveConfig.initialRidesPerWeek = Math.max(2, Math.round(stats.tripsLast30Days / 4));
      }

      out.push({
        id: tid,
        key: tpl.key,
        name: tpl.name,
        format: tpl.format,
        title,
        body: tpl.body,
        ctaLabel: tpl.ctaLabel,
        deepLink: tpl.deepLink,
        couponCode: tpl.couponCode,
        imageUrl: tpl.imageUrl,
        accentColor: tpl.accentColor,
        trigger: tpl.trigger,
        interactiveConfig: liveConfig,
        remainingClaims:
          tpl.totalClaimsLimit > 0 ? Math.max(0, tpl.totalClaimsLimit - tpl.claimsCount) : null,
      });

      if (out.length >= maxItems) break;
    }

    return { success: true, segment: resolvedSegment, data: out };
  }

  async recordEvent(input: {
    templateId: string;
    userId: string;
    companyId?: string;
    eventType: InAppPromoEventType;
    meta?: Record<string, any>;
  }) {
    const tpl: any = await this.templateModel.findById(input.templateId).select('key').lean();
    if (!tpl) throw new NotFoundException('Promo template not found');

    const ev = await this.eventModel.create({
      templateId: String(input.templateId),
      templateKey: String(tpl.key),
      userId: String(input.userId),
      companyId: String(input.companyId || 'platform_global'),
      eventType: input.eventType,
      meta: input.meta || {},
    });
    return { success: true, id: String(ev._id) };
  }

  async listUserClaims(userId: string) {
    const claims = await this.claimModel
      .find({ userId: String(userId) })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return { success: true, data: claims };
  }

  async claimReward(input: {
    templateId: string;
    userId: string;
    companyId?: string;
  }) {
    const tpl: any = await this.templateModel.findById(input.templateId).lean();
    if (!tpl || !tpl.active) {
      throw new NotFoundException('Active promo template not found');
    }

    // Tamper-proof 1-claim-per-user check
    const existing = await this.claimModel
      .findOne({ templateId: String(tpl._id), userId: String(input.userId) })
      .lean();
    if (existing) {
      throw new ConflictException('Reward already claimed for this offer');
    }

    // Atomic stock check & increment if limited
    if (tpl.totalClaimsLimit > 0) {
      const updated = await this.templateModel.findOneAndUpdate(
        { _id: tpl._id, claimsCount: { $lt: tpl.totalClaimsLimit } },
        { $inc: { claimsCount: 1 } },
        { returnDocument: 'after' },
      );
      if (!updated) {
        throw new BadRequestException('All claims for this offer have been used');
      }
    } else {
      await this.templateModel.updateOne({ _id: tpl._id }, { $inc: { claimsCount: 1 } });
    }

    const cfg = tpl.interactiveConfig || {};
    let rewardAmountRs = Number(cfg.defaultRewardRs || cfg.rewardRs || cfg.discountRs || 0);
    if (tpl.format === 'reward_wheel' && Array.isArray(cfg.slices) && cfg.slices.length > 0) {
      const pick = cfg.slices[Math.floor(Math.random() * cfg.slices.length)];
      rewardAmountRs = Number(pick?.rewardRs || 0);
    } else if (tpl.format === 'scratch_card' && cfg.minRewardRs && cfg.maxRewardRs) {
      const min = Math.max(0, Number(cfg.minRewardRs));
      const max = Math.max(min, Number(cfg.maxRewardRs));
      rewardAmountRs = Math.round(min + Math.random() * (max - min));
    }

    const claim = await this.claimModel.create({
      templateId: String(tpl._id),
      templateKey: String(tpl.key),
      userId: String(input.userId),
      companyId: String(input.companyId || 'platform_global'),
      rewardAmountRs,
      couponCode: String(tpl.couponCode || ''),
      status: 'claimed',
      rewardMeta: { format: tpl.format },
    });

    await this.recordEvent({
      templateId: String(tpl._id),
      userId: String(input.userId),
      companyId: input.companyId,
      eventType: 'claim',
      meta: { rewardAmountRs },
    });

    return {
      success: true,
      claim: claim.toObject(),
    };
  }
}
