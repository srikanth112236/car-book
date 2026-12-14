import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { PilotUatController } from './pilot-uat.controller';
import { PilotUatService } from './pilot-uat.service';
import { PilotUatSignoff, PilotUatSignoffSchema } from './schemas/pilot-uat-signoff.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PilotUatSignoff.name, schema: PilotUatSignoffSchema },
    ]),
  ],
  controllers: [PilotUatController],
  providers: [PilotUatService],
  exports: [PilotUatService],
})
export class PilotUatModule {}
