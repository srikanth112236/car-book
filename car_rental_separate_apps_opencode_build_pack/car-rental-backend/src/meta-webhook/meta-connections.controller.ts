import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MetaConnection, MetaConnectionDocument } from './schemas/meta-connection.schema';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('meta')
@ApiBearerAuth()
@RequireFeature('whatsappSms')
@Controller('meta-connections')
export class MetaConnectionsController {
  constructor(
    @InjectModel(MetaConnection.name) private readonly connections: Model<MetaConnectionDocument>,
  ) {}

  @RequirePermissions('settings.manage')
  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.connections.find({ companyId: u.companyId }).sort({ createdAt: -1 }).lean();
  }

  @RequirePermissions('settings.manage')
  @Post()
  create(
    @CurrentUser() u: AuthUser,
    @Body() body: { pageId: string; formId?: string; name?: string },
  ) {
    return this.connections.findOneAndUpdate(
      { companyId: u.companyId, pageId: String(body.pageId), formId: body.formId ? String(body.formId) : undefined },
      {
        $set: {
          companyId: u.companyId,
          pageId: String(body.pageId),
          formId: body.formId ? String(body.formId) : undefined,
          name: body.name ? String(body.name).slice(0, 120) : undefined,
          active: true,
          createdBy: u.email,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
}
