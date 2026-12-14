import { Module } from '@nestjs/common';
import { UploadsModule } from '../uploads/uploads.module';
import { ContractArchiveService } from './contract-archive.service';
import { EsignGateway } from './esign.provider';

@Module({
  imports: [UploadsModule],
  providers: [EsignGateway, ContractArchiveService],
  exports: [EsignGateway, ContractArchiveService],
})
export class ContractsModule {}
