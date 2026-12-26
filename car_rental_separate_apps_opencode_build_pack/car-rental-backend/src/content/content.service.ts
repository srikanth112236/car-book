import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { BlogPost, BlogPostDocument } from './schemas/blog-post.schema';
import { PricingPlan, PricingPlanDocument } from './schemas/pricing-plan.schema';
import { CaasPlan, CaasPlanDocument } from './schemas/caas-plan.schema';
import {
  NewsletterSubscriber,
  NewsletterSubscriberDocument,
} from './schemas/newsletter-subscriber.schema';
import { ConsentRecord, ConsentRecordDocument } from './schemas/consent-record.schema';
import {
  ConsentDto,
  CreateBlogPostDto,
  CreatePricingPlanDto,
  NewsletterSubscribeDto,
  UpdateBlogPostDto,
  UpdatePricingPlanDto,
} from './dto/content.dto';
import { CreateCaasPlanDto, UpdateCaasPlanDto } from './dto/caas-plan.dto';
import { CatalogueProjectionService } from '../catalogue/catalogue-projection.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { buildPublicAppInfo } from './app-info.data';

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function slugify(value: string) {
  return (value || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

function readingMinutes(content: string) {
  const words = (content || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2, Math.ceil(words / 200));
}

@Injectable()
export class ContentService {
  constructor(
    @InjectModel(BlogPost.name) private readonly blogs: Model<BlogPostDocument>,
    @InjectModel(PricingPlan.name) private readonly plans: Model<PricingPlanDocument>,
    @InjectModel(CaasPlan.name) private readonly caasPlans: Model<CaasPlanDocument>,
    @InjectModel(NewsletterSubscriber.name)
    private readonly subscribers: Model<NewsletterSubscriberDocument>,
    @InjectModel(ConsentRecord.name)
    private readonly consents: Model<ConsentRecordDocument>,
    private readonly catalogue: CatalogueProjectionService,
  ) {}

  private companyFor(user: AuthUser, requested?: string) {
    return user.isPlatformSuperAdmin && requested ? requested : user.companyId;
  }

  private async uniqueBlogSlug(companyId: string, input: string, excludeId?: string) {
    const base = slugify(input) || `post-${Date.now()}`;
    let candidate = base;
    let suffix = 2;
    while (
      await this.blogs.exists({
        companyId,
        slug: candidate,
        ...(excludeId ? { _id: { $ne: new Types.ObjectId(excludeId) } } : {}),
      })
    ) {
      candidate = `${base}-${suffix++}`;
    }
    return candidate;
  }

  private async uniquePlanSlug(companyId: string, input: string, excludeId?: string) {
    const base = slugify(input) || `plan-${Date.now()}`;
    let candidate = base;
    let suffix = 2;
    while (
      await this.plans.exists({
        companyId,
        slug: candidate,
        ...(excludeId ? { _id: { $ne: new Types.ObjectId(excludeId) } } : {}),
      })
    ) {
      candidate = `${base}-${suffix++}`;
    }
    return candidate;
  }

  private async uniqueCaasSlug(companyId: string, input: string, excludeId?: string) {
    const base = slugify(input) || `caas-${Date.now()}`;
    let candidate = base;
    let suffix = 2;
    while (
      await this.caasPlans.exists({
        companyId,
        slug: candidate,
        ...(excludeId ? { _id: { $ne: new Types.ObjectId(excludeId) } } : {}),
      })
    ) {
      candidate = `${base}-${suffix++}`;
    }
    return candidate;
  }

  // ---- Blog posts (admin) ----

  async listBlogs(user: AuthUser, q: any) {
    const companyId = this.companyFor(user, q.companyId);
    const page = Math.max(1, parseInt(q.page || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(q.limit || '50', 10) || 50));
    const filter: any = { companyId };
    if (q.status && q.status !== 'all') filter.status = q.status;
    if (q.category) filter.category = q.category;
    if (q.q) {
      const search = new RegExp(escapeRegex(String(q.q)), 'i');
      filter.$or = [{ title: search }, { excerpt: search }, { category: search }, { tags: search }];
    }
    const [data, total] = await Promise.all([
      this.blogs
        .find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.blogs.countDocuments(filter),
    ]);
    return { data, total, page, limit };
  }

  async createBlog(user: AuthUser, dto: CreateBlogPostDto) {
    const companyId = this.companyFor(user);
    const slug = await this.uniqueBlogSlug(companyId, dto.slug || dto.title);
    const status = dto.status ?? 'draft';
    const publishedAt =
      status === 'published' ? (dto.publishedAt ? new Date(dto.publishedAt) : new Date()) : undefined;
    return this.blogs.create({
      ...dto,
      companyId,
      slug,
      status,
      publishedAt,
      readMinutes: readingMinutes(dto.content),
    });
  }

  async updateBlog(user: AuthUser, id: string, dto: UpdateBlogPostDto) {
    const companyId = this.companyFor(user);
    const existing = await this.blogs.findOne({ _id: id, companyId });
    if (!existing) throw new NotFoundException('Blog post not found');

    const update: any = { ...dto };
    if (dto.slug) update.slug = await this.uniqueBlogSlug(companyId, dto.slug, id);
    if (dto.content !== undefined) update.readMinutes = readingMinutes(dto.content);
    if (dto.publishedAt) update.publishedAt = new Date(dto.publishedAt);

    const nextStatus = dto.status ?? existing.status;
    if (nextStatus === 'published' && !existing.publishedAt && !update.publishedAt) {
      update.publishedAt = new Date();
    }
    if (nextStatus === 'published' && !update.publishedAt && existing.publishedAt) {
      update.publishedAt = existing.publishedAt;
    }

    return this.blogs
      .findOneAndUpdate({ _id: id, companyId }, { $set: update }, { new: true })
      .lean();
  }

  async publishBlog(user: AuthUser, id: string) {
    const companyId = this.companyFor(user);
    const existing = await this.blogs.findOne({ _id: id, companyId });
    if (!existing) throw new NotFoundException('Blog post not found');
    return this.blogs
      .findOneAndUpdate(
        { _id: id, companyId },
        { $set: { status: 'published', publishedAt: existing.publishedAt ?? new Date() } },
        { new: true },
      )
      .lean();
  }

  async removeBlog(user: AuthUser, id: string) {
    const companyId = this.companyFor(user);
    const result = await this.blogs.deleteOne({ _id: id, companyId });
    if (!result.deletedCount) throw new NotFoundException('Blog post not found');
    return { deleted: true };
  }

  // ---- Blog posts (public) ----

  async listPublicBlogs(companyId: string, q: any) {
    const now = new Date();
    const limit = Math.min(50, Math.max(1, parseInt(q.limit || '20', 10) || 20));
    const and: any[] = [
      { $or: [{ publishedAt: { $lte: now } }, { publishedAt: { $exists: false } }] },
    ];
    if (q.category && q.category !== 'All') and.push({ category: q.category });
    if (q.q) {
      const search = new RegExp(escapeRegex(String(q.q)), 'i');
      and.push({ $or: [{ title: search }, { excerpt: search }, { tags: search }] });
    }
    return this.blogs
      .find({ companyId, status: 'published', $and: and })
      .sort({ featured: -1, publishedAt: -1, createdAt: -1 })
      .limit(limit)
      .lean();
  }

  async getPublicBlog(companyId: string, slug: string) {
    const now = new Date();
    const post = await this.blogs
      .findOne({
        companyId,
        slug,
        status: 'published',
        $or: [{ publishedAt: { $lte: now } }, { publishedAt: { $exists: false } }],
      })
      .lean();
    if (!post) throw new NotFoundException('Blog post not found');
    return post;
  }

  // ---- Pricing plans (admin) ----

  async listPlans(user: AuthUser, q: any) {
    const companyId = this.companyFor(user, q.companyId);
    return this.plans.find({ companyId }).sort({ order: 1, createdAt: 1 }).lean();
  }

  async createPlan(user: AuthUser, dto: CreatePricingPlanDto) {
    const companyId = this.companyFor(user);
    const slug = await this.uniquePlanSlug(companyId, dto.slug || dto.name);
    const created = await this.plans.create({ ...dto, companyId, slug });
    await this.refreshCatalogue(companyId);
    return created;
  }

  private async refreshCatalogue(companyId: string) {
    // Keep the public projection fresh after an admin edit; failures must not
    // block the write (the scheduler rebuild is the safety net). Awaiting the
    // rebuild makes read-after-write deterministic for the public endpoints.
    await this.catalogue.rebuild(companyId).catch(() => null);
  }

  async updatePlan(user: AuthUser, id: string, dto: UpdatePricingPlanDto) {
    const companyId = this.companyFor(user);
    const existing = await this.plans.findOne({ _id: id, companyId });
    if (!existing) throw new NotFoundException('Pricing plan not found');
    const update: any = { ...dto };
    if (dto.slug) update.slug = await this.uniquePlanSlug(companyId, dto.slug, id);
    const updated = await this.plans
      .findOneAndUpdate({ _id: id, companyId }, { $set: update }, { new: true })
      .lean();
    await this.refreshCatalogue(companyId);
    return updated;
  }

  async removePlan(user: AuthUser, id: string) {
    const companyId = this.companyFor(user);
    const result = await this.plans.deleteOne({ _id: id, companyId });
    if (!result.deletedCount) throw new NotFoundException('Pricing plan not found');
    await this.refreshCatalogue(companyId);
    return { deleted: true };
  }

  // ---- Pricing plans (public) ----

  async listPublicPlans(companyId: string) {
    const rows = await this.catalogue.list({ kind: 'public_pricing', companyId, active: 'true' });
    return rows
      .sort((a: any, b: any) => (a.metadata?.order ?? 0) - (b.metadata?.order ?? 0) || a.priceINR - b.priceINR)
      .map((row: any) => ({
        _id: row.sourceId,
        slug: row.code,
        name: row.name,
        description: row.description,
        price: row.priceINR,
        period: row.billingPeriod,
        features: row.metadata?.features ?? [],
        featured: Boolean(row.metadata?.featured),
        order: Number(row.metadata?.order ?? 0),
        active: row.active,
        currency: 'INR',
      }));
  }

  // ---- CaaS plans (admin) ----

  async listCaasPlans(user: AuthUser, q: any) {
    const companyId = this.companyFor(user, q.companyId);
    return this.caasPlans.find({ companyId }).sort({ order: 1, monthlyPrice: 1 }).lean();
  }

  async createCaasPlan(user: AuthUser, dto: CreateCaasPlanDto) {
    const companyId = this.companyFor(user);
    const slug = await this.uniqueCaasSlug(companyId, dto.slug || dto.name);
    const created = await this.caasPlans.create({ ...dto, companyId, slug });
    await this.refreshCatalogue(companyId);
    return created;
  }

  async updateCaasPlan(user: AuthUser, id: string, dto: UpdateCaasPlanDto) {
    const companyId = this.companyFor(user);
    const existing = await this.caasPlans.findOne({ _id: id, companyId });
    if (!existing) throw new NotFoundException('CaaS plan not found');
    const update: any = { ...dto };
    if (dto.slug) update.slug = await this.uniqueCaasSlug(companyId, dto.slug, id);
    const updated = await this.caasPlans
      .findOneAndUpdate({ _id: id, companyId }, { $set: update }, { new: true })
      .lean();
    await this.refreshCatalogue(companyId);
    return updated;
  }

  async removeCaasPlan(user: AuthUser, id: string) {
    const companyId = this.companyFor(user);
    const result = await this.caasPlans.deleteOne({ _id: id, companyId });
    if (!result.deletedCount) throw new NotFoundException('CaaS plan not found');
    await this.refreshCatalogue(companyId);
    return { deleted: true };
  }

  // ---- CaaS plans (public) ----

  async listPublicCaasPlans(companyId: string) {
    const rows = await this.catalogue.list({ kind: 'public_caas', companyId, active: 'true' });
    return rows
      .sort((a: any, b: any) => (a.metadata?.order ?? 0) - (b.metadata?.order ?? 0) || a.priceINR - b.priceINR)
      .map((row: any) => ({
        _id: row.sourceId,
        slug: row.code,
        name: row.name,
        description: row.description,
        monthlyPrice: row.priceINR,
        termMonths: Number(row.metadata?.termMonths ?? 0),
        kmPerMonth: Number(row.metadata?.kmPerMonth ?? 0),
        deposit: Number(row.metadata?.deposit ?? 0),
        features: row.metadata?.features ?? [],
        badge: row.metadata?.badge,
        featured: Boolean(row.metadata?.featured),
        order: Number(row.metadata?.order ?? 0),
        active: row.active,
        currency: 'INR',
      }));
  }

  // ---- Newsletter + consent ----

  async subscribeNewsletter(companyId: string, dto: NewsletterSubscribeDto) {
    const email = dto.email.trim().toLowerCase();
    await this.subscribers.updateOne(
      { companyId, email },
      {
        $set: {
          source: dto.source || 'website',
          status: 'subscribed',
          consent: dto.consent !== false,
        },
        $setOnInsert: { companyId, email },
      },
      { upsert: true },
    );
    return { subscribed: true };
  }

  async listSubscribers(user: AuthUser) {
    return this.subscribers
      .find({ companyId: this.companyFor(user) })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
  }

  async removeSubscriber(user: AuthUser, id: string) {
    const result = await this.subscribers.deleteOne({
      _id: id,
      companyId: this.companyFor(user),
    });
    if (!result.deletedCount) throw new NotFoundException('Subscriber not found');
    return { deleted: true };
  }

  async getPublicAppInfo(companyId: string) {
    return buildPublicAppInfo(companyId);
  }

  async recordConsent(
    companyId: string,
    dto: ConsentDto,
    meta?: { ip?: string; userAgent?: string },
  ) {
    await this.consents.updateOne(
      { companyId, consentId: dto.consentId },
      {
        $set: {
          necessary: dto.necessary !== false,
          analytics: Boolean(dto.analytics),
          marketing: Boolean(dto.marketing),
          policyVersion: dto.policyVersion || '2026-11-06',
          ip: meta?.ip,
          userAgent: meta?.userAgent,
        },
        $setOnInsert: { companyId, consentId: dto.consentId },
      },
      { upsert: true },
    );
    return { saved: true };
  }
}
