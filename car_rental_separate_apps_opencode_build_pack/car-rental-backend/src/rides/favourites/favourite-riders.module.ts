import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PushModule } from '../../push/push.module';
import { FavouriteRidersController } from './favourite-riders.controller';
import { FavouriteRidersService } from './favourite-riders.service';
import { FavouriteRider, FavouriteRiderSchema } from './schemas/favourite-rider.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FavouriteRider.name, schema: FavouriteRiderSchema },
    ]),
    PushModule,
  ],
  controllers: [FavouriteRidersController],
  providers: [FavouriteRidersService],
  exports: [FavouriteRidersService],
})
export class FavouriteRidersModule {}
