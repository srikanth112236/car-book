import { createHash } from 'crypto';
import { OtpProvider, SendOtpInput, SendOtpResult } from './provider.interfaces';

/** Deterministic OTP adapter for local/dev/staging only. Never selected in production. */
export class DevOtpProvider implements OtpProvider {
  readonly name = 'dev-otp';
  readonly live = false;
  readonly devMode = true;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  fixtureCode(): string {
    const raw = String(this.env.DELIVERY_DEV_OTP_CODE || '123456').trim();
    return /^[0-9]{4,6}$/.test(raw) ? raw : '123456';
  }

  async sendOtp(input: SendOtpInput): Promise<SendOtpResult> {
    const digest = createHash('sha1')
      .update(`${input.phone}|${input.channel}|${input.purpose}|${input.code}`)
      .digest('hex')
      .slice(0, 12);
    return {
      delivered: true,
      provider: this.name,
      channel: input.channel,
      messageId: `dev-otp-${digest}`,
      devMode: true,
      fixtureCode: input.code,
    };
  }
}
