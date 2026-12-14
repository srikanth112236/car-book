import { Body, Controller, Get, Param, Patch, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { InspectionsService, InspectionSubmission } from './inspections.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('inspections')
@ApiBearerAuth()
@RequireFeature('crmBookings')
@Controller('inspections')
export class InspectionsController {
  constructor(private readonly inspections: InspectionsService) {}

  @RequirePermissions('inspection.manage')
  @Post('staff')
  submitStaff(@CurrentUser() u: AuthUser, @Body() dto: InspectionSubmission) {
    return this.inspections.submitStaff(u, dto);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/supplemental-evidence')
  mergeSupplementalEvidence(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body()
    dto: {
      photoRefs?: string[];
      videoRef?: string;
      sourceQueueKey?: string;
      fields?: {
        checklist?: Record<string, any>;
        notes?: string;
        odometer?: number;
        fuelLevel?: number;
      };
    },
  ) {
    return this.inspections.mergeSupplementalEvidence(u, id, dto);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/approve')
  approve(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body?: { overrideReason?: string },
  ) {
    return this.inspections.approve(u, id, body?.overrideReason);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/reject')
  reject(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.inspections.reject(u, id, body?.reason);
  }

  @RequirePermissions('inspection.view')
  @Get('templates')
  templates(@CurrentUser() u: AuthUser) {
    return this.inspections.listTemplates(u);
  }

  @RequirePermissions('inspection.manage')
  @Post('templates/seed-defaults')
  seedTemplates(@CurrentUser() u: AuthUser) {
    return this.inspections.seedDefaultTemplates(u);
  }

  @RequirePermissions('inspection.manage')
  @Post('templates')
  createTemplate(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.inspections.createTemplate(u, dto);
  }

  @RequirePermissions('inspection.manage')
  @Patch('templates/:id')
  updateTemplate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.inspections.updateTemplate(u, id, dto);
  }

  @RequirePermissions('inspection.manage')
  @Post('templates/:id/publish')
  publishTemplate(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.inspections.publishTemplate(u, id);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/damage-claim')
  damageClaim(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: { description?: string; amount?: number; lineItems?: any[]; invoiceId?: string },
  ) {
    return this.inspections.upsertDamageClaim(u, id, dto);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/damage-claim/approve')
  approveDamage(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.inspections.approveDamageClaim(u, id);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/damage-claim/reject')
  rejectDamage(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.inspections.rejectDamageClaim(u, id, body?.reason);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/damage-claim/invoice')
  linkInvoice(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: { invoiceId: string },
  ) {
    return this.inspections.linkDamageInvoice(u, id, dto?.invoiceId);
  }

  @RequirePermissions('inspection.view')
  @Get('booking/:bookingId')
  list(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.inspections.listForBooking(u, bookingId);
  }

  @RequirePermissions('inspection.manage')
  @Post('video')
  @UseInterceptors(FileInterceptor('video', { limits: { fileSize: 50 * 1024 * 1024 } }))
  uploadVideo(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.inspections.uploadVideo(file, u.companyId);
  }

  @RequirePermissions('inspection.manage')
  @Post('photo')
  @UseInterceptors(FileInterceptor('photo', { limits: { fileSize: 8 * 1024 * 1024 } }))
  uploadPhoto(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.inspections.uploadPhoto(file, u.companyId);
  }
}
