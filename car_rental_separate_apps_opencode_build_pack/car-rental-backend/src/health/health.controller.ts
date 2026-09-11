import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Public } from '../common/decorators/auth.decorators';
import { RedisService } from '../redis/redis.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private conn: Connection,
    private redis: RedisService,
  ) {}

  @Public()
  @Get()
  live() {
    return { success: true, status: 'ok', timestamp: new Date().toISOString() };
  }

  @Public()
  @Get('ready')
  async ready() {
    const mongo =
      this.conn.readyState === 1 ? 'connected' : 'disconnected';
    const redis = await this.redis.ping();
    const allReady = mongo === 'connected';
    return {
      success: allReady,
      mongo,
      redis,
      timestamp: new Date().toISOString(),
    };
  }
}
