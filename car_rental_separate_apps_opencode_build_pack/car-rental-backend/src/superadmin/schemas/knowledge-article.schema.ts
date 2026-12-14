import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type KnowledgeArticleDocument = HydratedDocument<KnowledgeArticle>;

@Schema({ timestamps: true, collection: 'knowledgearticles' })
export class KnowledgeArticle {
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) slug: string;
  @Prop({ required: true }) title: string;
  @Prop({ required: true }) body: string;
  @Prop({ default: 'General' }) category: string;
  @Prop({ type: [String], default: [] }) tags: string[];
  @Prop({ default: false }) published: boolean;
  @Prop({ default: 0 }) views: number;
  @Prop() updatedBy?: string;
}

export const KnowledgeArticleSchema = SchemaFactory.createForClass(KnowledgeArticle);
