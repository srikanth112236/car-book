import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Upload, UploadSchema } from './schemas/upload.schema';
import { UploadSession, UploadSessionSchema } from './schemas/upload-session.schema';
import { UploadsController } from './uploads.controller';
import { UploadSessionsController } from './upload-sessions.controller';
import { MediaController } from './media.controller';
import { UploadsService } from './uploads.service';
import { UploadSessionsService } from './upload-sessions.service';
import { StorageProvider } from './storage.provider';
import { MalwareScannerService } from './malware-scanner.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Upload.name, schema: UploadSchema },
      { name: UploadSession.name, schema: UploadSessionSchema },
    ]),
  ],
  controllers: [UploadsController, UploadSessionsController, MediaController],
  providers: [UploadsService, UploadSessionsService, StorageProvider, MalwareScannerService],
  exports: [UploadsService, UploadSessionsService, StorageProvider, MalwareScannerService],
})
export class UploadsModule {}
