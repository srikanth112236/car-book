import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RelayService } from './relay.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import {
  AssignRelayLegDto,
  CancelRelayJourneyDto,
  CreateRelayBookingDto,
  CreateRelayHubDto,
  EscalateRelayLegDto,
  ReplaceRelayLegDto,
  SettleRelayLegDto,
  TransitionRelayLegDto,
  UpdateRelayHubDto,
  VerifyRelayQrDto,
} from './dto/relay.dto';

@ApiTags('relay')
@ApiBearerAuth()
@RequireFeature('crmBookings')
@Controller()
export class RelayController {
  constructor(private readonly relay: RelayService) {}

  // ---- Relay hubs ----
  @RequirePermissions('bookings.view')
  @Get('relay-hubs')
  listHubs(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.relay.listHubs(user, q);
  }

  @RequirePermissions('settings.manage')
  @Post('relay-hubs')
  createHub(@CurrentUser() user: AuthUser, @Body() dto: CreateRelayHubDto) {
    return this.relay.createHub(user, dto);
  }

  @RequirePermissions('settings.manage')
  @Patch('relay-hubs/:id')
  updateHub(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateRelayHubDto) {
    return this.relay.updateHub(user, id, dto);
  }

  @RequirePermissions('settings.manage')
  @Delete('relay-hubs/:id')
  removeHub(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.relay.removeHub(user, id);
  }

  // ---- Relay journeys (parent booking + child legs) ----
  @RequirePermissions('bookings.create')
  @Post('relay-bookings')
  createJourney(@CurrentUser() user: AuthUser, @Body() dto: CreateRelayBookingDto) {
    return this.relay.createRelayBooking(user, dto);
  }

  @RequirePermissions('bookings.view')
  @Get('relay-bookings')
  listJourneys(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.relay.listRelayBookings(user, q);
  }

  @RequirePermissions('bookings.view')
  @Get('relay-bookings/:id')
  getJourney(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.relay.getRelayBooking(user, id);
  }

  @Post('relay-bookings/:id/cancel')
  cancelJourney(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CancelRelayJourneyDto,
  ) {
    return this.relay.cancelJourney(user, id, dto || {});
  }

  // ---- Leg dispatch and lifecycle ----
  @Post('relay-legs/:id/assign')
  assignLeg(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AssignRelayLegDto) {
    return this.relay.assignLeg(user, id, dto || {});
  }

  @Post('relay-legs/:id/transition')
  transitionLeg(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: TransitionRelayLegDto,
  ) {
    return this.relay.transitionLeg(user, id, dto);
  }

  @Post('relay-legs/:id/escalate')
  escalateLeg(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: EscalateRelayLegDto,
  ) {
    return this.relay.escalateLeg(user, id, dto);
  }

  @Post('relay-legs/:id/qr-verify')
  verifyQr(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: VerifyRelayQrDto) {
    return this.relay.verifyLegQr(user, id, dto);
  }

  @RequirePermissions('bookings.edit')
  @Post('relay-legs/:id/replace')
  replaceLeg(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReplaceRelayLegDto,
  ) {
    return this.relay.replaceLeg(user, id, dto);
  }

  @RequirePermissions('bookings.view')
  @Post('relay-legs/:id/tracking-token')
  issueTrackingToken(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.relay.issueLegTrackingToken(user, id);
  }

  @Post('relay-legs/:id/settle')
  settleLeg(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SettleRelayLegDto) {
    return this.relay.settleLeg(user, id, dto || {});
  }
}
