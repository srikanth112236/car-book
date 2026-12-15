import { Body, Controller, Get, NotFoundException, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  notificationPreferenceCatalog,
  sanitizeNotificationPreferences,
} from './notification-preferences';

/**
 * Self-service notification preference matrix for any signed-in account.
 * No permission gate: users can only read/update their own preferences.
 */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notification-preferences')
export class NotificationPreferencesController {
  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
  ) {}

  @Get()
  async get(@CurrentUser() user: AuthUser) {
    const row: any = await this.users
      .findById(user.sub)
      .select('notificationPreferences')
      .lean();
    if (!row) throw new NotFoundException('User not found');
    return {
      preferences: row.notificationPreferences || {},
      catalog: notificationPreferenceCatalog(),
    };
  }

  @Patch()
  async update(@CurrentUser() user: AuthUser, @Body() body: Record<string, any>) {
    const row: any = await this.users
      .findById(user.sub)
      .select('notificationPreferences')
      .lean();
    if (!row) throw new NotFoundException('User not found');
    const patch = body?.preferences ?? body ?? {};
    const preferences = sanitizeNotificationPreferences(
      patch,
      row.notificationPreferences || {},
    );
    await this.users.updateOne(
      { _id: user.sub },
      { $set: { notificationPreferences: preferences } },
    );
    return {
      preferences,
      catalog: notificationPreferenceCatalog(),
    };
  }
}
