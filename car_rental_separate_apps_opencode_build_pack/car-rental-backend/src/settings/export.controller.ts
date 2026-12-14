import { Controller, Get, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { ExportService, ExportFilterQuery } from './export.service';
import { ExportJobService } from './export-job.service';
import { SettingsService } from './settings.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('data-export')
@ApiBearerAuth()
@Controller('settings/export')
export class ExportController {
  constructor(
    private readonly exportService: ExportService,
    private readonly exportJobs: ExportJobService,
    private readonly settings: SettingsService,
  ) {}

  @RequirePermissions('settings.manage')
  @Post('jobs')
  async createJob(@CurrentUser() u: AuthUser, @Query() query: ExportFilterQuery) {
    await this.settings.assertSettingsAccess(u);
    return this.exportJobs.create(u, query);
  }

  @RequirePermissions('settings.manage')
  @Get('jobs')
  async listJobs(@CurrentUser() u: AuthUser, @Query() query: any) {
    await this.settings.assertSettingsAccess(u);
    return this.exportJobs.list(u, query);
  }

  @RequirePermissions('settings.manage')
  @Get('jobs/:id')
  async getJob(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.exportJobs.get(u, id);
  }

  @RequirePermissions('settings.manage')
  @Get('jobs/:id/download')
  async downloadJob(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.exportJobs.download(u, id);
  }

  @RequirePermissions('settings.manage')
  @Get('jobs/:id/verify')
  async verifyJob(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.settings.assertSettingsAccess(u);
    return this.exportJobs.verify(u, id);
  }

  @RequirePermissions('settings.manage')
  @Get('summary')
  async getSummary(@CurrentUser() u: AuthUser, @Query() query: ExportFilterQuery) {
    await this.settings.assertSettingsAccess(u);
    return this.exportService.getExportSummary(u, query);
  }

  @RequirePermissions('settings.manage')
  @Get('download')
  async download(@CurrentUser() u: AuthUser, @Query() query: ExportFilterQuery, @Res() res: Response) {
    await this.settings.assertSettingsAccess(u);
    const format = query.format || 'xlsx';
    const timestamp = new Date().toISOString().split('T')[0];

    if (format === 'json') {
      const data = await this.exportService.exportJson(u, query);
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="Company_Backup_${timestamp}.json"`);
      return res.send(JSON.stringify(data, null, 2));
    }

    // Default: Excel workbook
    const buffer = await this.exportService.exportExcelBuffer(u, query);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Company_Database_Backup_${timestamp}.xlsx"`);
    return res.send(buffer);
  }
}
