import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AssetAllocation, AssetAllocationSchema } from './asset-allocation.schema';
import { AssetAllocationService } from './asset-allocation.service';
import { AssetAllocationController } from './asset-allocation.controller';
import { Vehicle, VehicleSchema } from '../../fleet/schemas/vehicle.schema';

@Global()
@Module({
  imports: [MongooseModule.forFeature([
    { name: AssetAllocation.name, schema: AssetAllocationSchema },
    { name: Vehicle.name, schema: VehicleSchema },
  ])],
  providers: [AssetAllocationService],
  controllers: [AssetAllocationController],
  exports: [AssetAllocationService],
})
export class AssetAllocationModule {}
