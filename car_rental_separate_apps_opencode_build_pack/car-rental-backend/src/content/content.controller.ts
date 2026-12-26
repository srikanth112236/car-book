import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { TurnstileService } from '../common/security/turnstile.service';
import { ContentService } from './content.service';
import {
  ConsentDto,
  CreateBlogPostDto,
  CreatePricingPlanDto,
  NewsletterSubscribeDto,
  UpdateBlogPostDto,
  UpdatePricingPlanDto,
} from './dto/content.dto';
import { CreateCaasPlanDto, UpdateCaasPlanDto } from './dto/caas-plan.dto';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('content')
@ApiBearerAuth()
@Controller('content')
export class ContentController {
  constructor(private readonly content: ContentService) {}

  @RequirePermissions('content.manage')
  @Get('blogs')
  async listBlogs(@CurrentUser() user: AuthUser, @Query() q: any) {
    const result = await this.content.listBlogs(user, q);
    return { success: true, data: result.data, meta: { total: result.total, page: result.page, limit: result.limit } };
  }

  @RequirePermissions('content.manage')
  @Post('blogs')
  async createBlog(@CurrentUser() user: AuthUser, @Body() dto: CreateBlogPostDto) {
    return { success: true, data: await this.content.createBlog(user, dto) };
  }

  @RequirePermissions('content.manage')
  @Patch('blogs/:id')
  async updateBlog(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateBlogPostDto,
  ) {
    return { success: true, data: await this.content.updateBlog(user, id, dto) };
  }

  @RequirePermissions('content.manage')
  @Patch('blogs/:id/publish')
  async publishBlog(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, data: await this.content.publishBlog(user, id) };
  }

  @RequirePermissions('content.manage')
  @Delete('blogs/:id')
  async deleteBlog(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, ...(await this.content.removeBlog(user, id)) };
  }

  @RequirePermissions('content.manage')
  @Get('pricing')
  async listPlans(@CurrentUser() user: AuthUser, @Query() q: any) {
    return { success: true, data: await this.content.listPlans(user, q) };
  }

  @RequirePermissions('content.manage')
  @Post('pricing')
  async createPlan(@CurrentUser() user: AuthUser, @Body() dto: CreatePricingPlanDto) {
    return { success: true, data: await this.content.createPlan(user, dto) };
  }

  @RequirePermissions('content.manage')
  @Patch('pricing/:id')
  async updatePlan(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePricingPlanDto,
  ) {
    return { success: true, data: await this.content.updatePlan(user, id, dto) };
  }

  @RequirePermissions('content.manage')
  @Delete('pricing/:id')
  async deletePlan(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, ...(await this.content.removePlan(user, id)) };
  }

  @RequirePermissions('content.manage')
  @Get('newsletter')
  async listSubscribers(@CurrentUser() user: AuthUser) {
    return { success: true, data: await this.content.listSubscribers(user) };
  }

  @RequirePermissions('content.manage')
  @Get('caas-plans')
  async listCaasPlans(@CurrentUser() user: AuthUser, @Query() q: any) {
    return { success: true, data: await this.content.listCaasPlans(user, q) };
  }

  @RequirePermissions('content.manage')
  @Post('caas-plans')
  async createCaasPlan(@CurrentUser() user: AuthUser, @Body() dto: CreateCaasPlanDto) {
    return { success: true, data: await this.content.createCaasPlan(user, dto) };
  }

  @RequirePermissions('content.manage')
  @Patch('caas-plans/:id')
  async updateCaasPlan(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateCaasPlanDto,
  ) {
    return { success: true, data: await this.content.updateCaasPlan(user, id, dto) };
  }

  @RequirePermissions('content.manage')
  @Delete('caas-plans/:id')
  async deleteCaasPlan(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, ...(await this.content.removeCaasPlan(user, id)) };
  }

  @RequirePermissions('content.manage')
  @Delete('newsletter/:id')
  async deleteSubscriber(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return { success: true, ...(await this.content.removeSubscriber(user, id)) };
  }
}

@ApiTags('public-content')
@Controller('public/content')
export class PublicContentController {
  constructor(
    private readonly content: ContentService,
    private readonly config: ConfigService,
    private readonly turnstile: TurnstileService,
  ) {}

  private companyId(requested?: string) {
    return requested || this.config.get<string>('app.seedCompanyId') || 'company_default';
  }

  private assertPublicKey(apiKey?: string) {
    const expected = this.config.get<string>('app.publicLeadApiKey') || '';
    if (!expected || apiKey !== expected) {
      throw new ForbiddenException('Invalid API key');
    }
  }

  @Public()
  @Get('blogs')
  async blogs(@Query() q: any) {
    return { success: true, data: await this.content.listPublicBlogs(this.companyId(q.companyId), q) };
  }

  @Public()
  @Get('blogs/:slug')
  async blog(@Param('slug') slug: string, @Query('companyId') companyId?: string) {
    return { success: true, data: await this.content.getPublicBlog(this.companyId(companyId), slug) };
  }

  @Public()
  @Get('pricing')
  async pricing(@Query('companyId') companyId?: string) {
    return { success: true, data: await this.content.listPublicPlans(this.companyId(companyId)) };
  }

  @Public()
  @Get('caas-plans')
  async caasPlans(@Query('companyId') companyId?: string) {
    return { success: true, data: await this.content.listPublicCaasPlans(this.companyId(companyId)) };
  }

  @Public()
  @Get('app-info')
  async appInfo(@Query('companyId') companyId?: string) {
    return { success: true, data: await this.content.getPublicAppInfo(this.companyId(companyId)) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('newsletter')
  async newsletter(
    @Body() dto: NewsletterSubscribeDto,
    @Headers('x-api-key') apiKey: string,
    @Query('companyId') companyId?: string,
    @Req() req?: any,
  ) {
    this.assertPublicKey(apiKey);
    await this.turnstile.verify(dto['cf-turnstile-response'], 'newsletter', req?.ip);
    return {
      success: true,
      data: await this.content.subscribeNewsletter(this.companyId(companyId), dto),
    };
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('consent')
  async consent(
    @Body() dto: ConsentDto,
    @Headers('x-api-key') apiKey: string,
    @Query('companyId') companyId: string | undefined,
    @Req() req: any,
  ) {
    this.assertPublicKey(apiKey);
    return {
      success: true,
      data: await this.content.recordConsent(this.companyId(companyId), dto, {
        ip: req.ip,
        userAgent: req.headers?.['user-agent'],
      }),
    };
  }
}
