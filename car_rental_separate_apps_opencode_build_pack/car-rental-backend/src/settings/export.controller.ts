import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { ExportService, ExportFilterQuery } from './export.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('data-export')
@ApiBearerAuth()
@Controller('settings/export')
export class ExportController {
  constructor(private readonly exportService: ExportService) {}

  @RequirePermissions('settings.manage')
  @Get('summary')
  getSummary(@CurrentUser() u: AuthUser, @Query() query: ExportFilterQuery) {
    return this.exportService.getExportSummary(u, query);
  }

  @RequirePermissions('settings.manage')
  @Get('download')
  async download(@CurrentUser() u: AuthUser, @Query() query: ExportFilterQuery, @Res() res: Response) {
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
