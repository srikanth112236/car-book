import { Global, Module } from '@nestjs/common';
import { TurnstileService } from './turnstile.service';

/** Global so any controller can inject TurnstileService without re-importing. */
@Global()
@Module({
  providers: [TurnstileService],
  exports: [TurnstileService],
})
export class TurnstileModule {}
