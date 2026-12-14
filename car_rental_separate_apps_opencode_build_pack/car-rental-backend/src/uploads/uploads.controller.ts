import { ForbiddenException, Body, Controller, Delete, Get, Param, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { UploadsService } from './uploads.service';

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private uploads: UploadsService) {}

  @Post()
  @RequirePermissions('vehicles.view')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  upload(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { purpose?: string },
  ) {
    return this.uploads.upload(file, u.companyId, u.sub, body?.purpose);
  }

  @Post('public-image')
  @RequirePermissions('vehicles.manage')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 8 * 1024 * 1024 } }))
  uploadPublicImage(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { purpose?: string },
  ) {
    return this.uploads.uploadPublicImage(file, u.companyId, u.sub, body?.purpose);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    // Upload metadata (filenames, purposes) is sensitive: require a document
    // permission instead of allowing every authenticated tenant user.
    const perms = u.permissions ?? [];
    const allowed = perms.includes('*') || ['vehicles.view', 'kyc.view', 'settings.manage'].some((p) => perms.includes(p));
    if (!allowed) throw new ForbiddenException('Missing document permission');
    return this.uploads.getForCompany(u.companyId, id);
  }

  @Patch(':id/evidence')
  @RequirePermissions('vehicles.manage')
  setEvidence(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.uploads.setEvidence(u.companyId, id, body || {});
  }

  @Delete(':id')
  @RequirePermissions('vehicles.manage')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.uploads.remove(u.companyId, id);
  }
}
