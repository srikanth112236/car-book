import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BlogPostDocument = HydratedDocument<BlogPost>;

export const BLOG_STATUSES = ['draft', 'published'] as const;

@Schema({ timestamps: true, collection: 'blogposts' })
export class BlogPost {
  @Prop({ required: true, index: true })
  companyId: string;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, trim: true, lowercase: true })
  slug: string;

  @Prop({ trim: true })
  excerpt?: string;

  @Prop({ required: true })
  content: string;

  @Prop()
  coverImage?: string;

  @Prop({ trim: true })
  category?: string;

  @Prop({ type: [String], default: [] })
  tags: string[];

  @Prop({ trim: true })
  author?: string;

  @Prop({ enum: BLOG_STATUSES, default: 'draft', index: true })
  status: string;

  @Prop()
  publishedAt?: Date;

  @Prop({ default: 4 })
  readMinutes: number;

  @Prop({ default: false })
  featured: boolean;

  @Prop()
  seoTitle?: string;

  @Prop()
  seoDescription?: string;
}

export const BlogPostSchema = SchemaFactory.createForClass(BlogPost);

BlogPostSchema.index({ companyId: 1, slug: 1 }, { unique: true });
BlogPostSchema.index({ companyId: 1, status: 1, publishedAt: -1 });
BlogPostSchema.index({ companyId: 1, category: 1, publishedAt: -1 });
