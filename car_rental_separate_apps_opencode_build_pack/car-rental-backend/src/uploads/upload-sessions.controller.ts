import { Body, Controller, Delete, Get, Param, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { UploadSessionsService } from './upload-sessions.service';

@ApiTags('upload-sessions')
@ApiBearerAuth()
@Controller('uploads/sessions')
export class UploadSessionsController {
  constructor(private readonly sessions: UploadSessionsService) {}

  @RequirePermissions('inspection.manage')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.sessions.create(u, body || {});
  }

  @RequirePermissions('inspection.manage')
  @Get(':id')
  status(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.sessions.status(u, id);
  }

  @RequirePermissions('inspection.manage')
  @Put(':id/chunks/:index')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('chunk', { limits: { fileSize: 10 * 1024 * 1024 + 1024 } }))
  chunk(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('index') index: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.sessions.putChunk(u, id, Number(index), file);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/complete')
  complete(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { sha256?: string },
  ) {
    return this.sessions.complete(u, id, body?.sha256);
  }

  @RequirePermissions('inspection.manage')
  @Delete(':id')
  abort(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.sessions.abort(u, id);
  }
}
