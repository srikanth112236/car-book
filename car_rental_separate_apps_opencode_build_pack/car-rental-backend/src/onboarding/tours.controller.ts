import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ToursService } from './tours.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@ApiTags('tours')
@ApiBearerAuth()
@Controller('tours')
export class ToursController {
  constructor(private readonly tours: ToursService) {}

  @Get('progress')
  getProgress(@CurrentUser() u: AuthUser) {
    return this.tours.getProgress(u);
  }

  @Post('reset-all')
  resetAll(@CurrentUser() u: AuthUser) {
    return this.tours.resetAll(u);
  }

  @Patch('preferences')
  setPreferences(@CurrentUser() u: AuthUser, @Body() body: { autoDisabled?: boolean }) {
    return this.tours.setPreferences(u, body);
  }

  @Post(':tourId/complete')
  complete(@CurrentUser() u: AuthUser, @Param('tourId') tourId: string) {
    return this.tours.complete(u, tourId);
  }

  @Post(':tourId/dismiss')
  dismiss(@CurrentUser() u: AuthUser, @Param('tourId') tourId: string) {
    return this.tours.dismiss(u, tourId);
  }

  @Post(':tourId/reset')
  reset(@CurrentUser() u: AuthUser, @Param('tourId') tourId: string) {
    return this.tours.reset(u, tourId);
  }
}
