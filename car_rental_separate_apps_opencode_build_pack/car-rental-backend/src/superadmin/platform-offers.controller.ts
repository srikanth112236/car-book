import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PlatformOffer, PlatformOfferDocument } from './schemas/platform-offer.schema';

/**
 * Tenant-readable view of platform offers.
 *
 * SuperAdmin creates and broadcasts offers; every signed-in tenant admin needs
 * to be able to read the active ones without the SuperAdmin guard.
 */
@ApiTags('platform-offers')
@ApiBearerAuth()
@Controller('platform-offers')
export class PlatformOffersController {
  constructor(
    @InjectModel(PlatformOffer.name)
    private readonly offers: Model<PlatformOfferDocument>,
  ) {}

  @Get()
  async list() {
    const now = new Date();
    return this.offers
      .find({
        status: 'active',
        $or: [{ validTill: { $exists: false } }, { validTill: null }, { validTill: { $gte: now } }],
      })
      .sort({ createdAt: -1 })
      .lean();
  }
}
