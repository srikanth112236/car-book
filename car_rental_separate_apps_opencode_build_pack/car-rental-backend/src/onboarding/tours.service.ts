import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { TourProgress, TourProgressDocument } from './schemas/tour-progress.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';

@Injectable()
export class ToursService {
  constructor(
    @InjectModel(TourProgress.name) private readonly progressModel: Model<TourProgressDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
  ) {}

  private actor(u: AuthUser): { companyId: string; userId: string } {
    if (!u?.companyId || !u?.sub) throw new ForbiddenException('Authentication required');
    return { companyId: String(u.companyId), userId: String(u.sub) };
  }

  private cleanTourId(tourId: string): string {
    const id = String(tourId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) throw new BadRequestException('Invalid tour id');
    return id;
  }

  async getProgress(u: AuthUser) {
    const { companyId, userId } = this.actor(u);
    const [rows, user] = await Promise.all([
      this.progressModel.find({ companyId, userId }).lean(),
      this.users.findById(userId).select('tourAutoDisabled').lean().catch(() => null),
    ]);
    return {
      autoDisabled: Boolean((user as any)?.tourAutoDisabled),
      progress: rows.map((row: any) => ({
        tourId: row.tourId,
        status: row.status,
        completedAt: row.completedAt || null,
        dismissedAt: row.dismissedAt || null,
        updatedAt: row.updatedAt || null,
      })),
    };
  }

  async complete(u: AuthUser, tourId: string) {
    const { companyId, userId } = this.actor(u);
    const id = this.cleanTourId(tourId);
    await this.progressModel.findOneAndUpdate(
      { companyId, userId, tourId: id },
      { $set: { status: 'completed', completedAt: new Date() }, $unset: { dismissedAt: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return { success: true, tourId: id, status: 'completed' };
  }

  async dismiss(u: AuthUser, tourId: string) {
    const { companyId, userId } = this.actor(u);
    const id = this.cleanTourId(tourId);
    await this.progressModel.findOneAndUpdate(
      { companyId, userId, tourId: id },
      { $set: { status: 'dismissed', dismissedAt: new Date() }, $unset: { completedAt: 1 } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return { success: true, tourId: id, status: 'dismissed' };
  }

  async reset(u: AuthUser, tourId: string) {
    const { companyId, userId } = this.actor(u);
    const id = this.cleanTourId(tourId);
    await this.progressModel.deleteOne({ companyId, userId, tourId: id });
    return { success: true, tourId: id, reset: true };
  }

  async resetAll(u: AuthUser) {
    const { companyId, userId } = this.actor(u);
    await this.progressModel.deleteMany({ companyId, userId });
    return { success: true, resetAll: true };
  }

  async setPreferences(u: AuthUser, body: { autoDisabled?: boolean }) {
    const { companyId, userId } = this.actor(u);
    const autoDisabled = Boolean(body?.autoDisabled);
    await this.users.updateOne({ _id: userId, companyId }, { $set: { tourAutoDisabled: autoDisabled } });
    return { success: true, autoDisabled };
  }
}
