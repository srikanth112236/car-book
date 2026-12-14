import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { BlogPost, BlogPostSchema } from './schemas/blog-post.schema';
import { PricingPlan, PricingPlanSchema } from './schemas/pricing-plan.schema';
import { CaasPlan, CaasPlanSchema } from './schemas/caas-plan.schema';
import {
  NewsletterSubscriber,
  NewsletterSubscriberSchema,
} from './schemas/newsletter-subscriber.schema';
import { ConsentRecord, ConsentRecordSchema } from './schemas/consent-record.schema';
import { ContentService } from './content.service';
import { ContentController, PublicContentController } from './content.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: BlogPost.name, schema: BlogPostSchema },
      { name: PricingPlan.name, schema: PricingPlanSchema },
      { name: CaasPlan.name, schema: CaasPlanSchema },
      { name: NewsletterSubscriber.name, schema: NewsletterSubscriberSchema },
      { name: ConsentRecord.name, schema: ConsentRecordSchema },
    ]),
  ],
  controllers: [ContentController, PublicContentController],
  providers: [ContentService],
  exports: [ContentService],
})
export class ContentModule {}
