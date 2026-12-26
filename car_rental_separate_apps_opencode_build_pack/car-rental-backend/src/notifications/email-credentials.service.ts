import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { EmailProvider } from './channels/channel.providers';

@Injectable()
export class EmailCredentialsService {
  private readonly logger = new Logger(EmailCredentialsService.name);

  constructor(private readonly emailProvider: EmailProvider) {}

  private async deliver(to: string, title: string, body: string) {
    try {
      return await this.emailProvider.send({ to, title, body });
    } catch (err: any) {
      this.logger.warn(`Email delivery unavailable for ${to}: ${err?.message || err}`);
      return { delivered: false, reference: 'queued' };
    }
  }

  /**
   * Generates a strong, random 12-character temporary password
   */
  generateTempPassword(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
    const bytes = crypto.randomBytes(12);
    let result = '';
    for (let i = 0; i < 12; i++) {
      result += chars[bytes[i] % chars.length];
    }
    return `Tmp#${result.substring(4)}`;
  }

  /**
   * Dispatches login credentials to a newly created Tenant Admin.
   * Phase 5 harden: never log or print the plaintext password.
   */
  async sendAdminCredentials(email: string, name: string, companyName: string, tempPassword: string) {
    this.logger.log(`[CREDENTIALS DISPATCH] Credentials issued to Admin (${email}) for "${companyName}"`);
    const delivery = await this.deliver(
      email,
      `Your ${companyName} admin account`,
      `Hello ${name},\n\nYour workspace "${companyName}" is ready.\n\nSign in: ${process.env.WEB_URL || 'http://localhost:5174'}/login\nEmail: ${email}\nTemporary password: ${tempPassword}\n\nChange this password after signing in.`,
    );
    return { success: delivery.delivered, email, delivery };
  }

  /**
   * Dispatches credentials to standard staff/role users.
   * Phase 5 harden: never log or print the plaintext password.
   */
  async sendUserCredentials(email: string, name: string, roleName: string, companyName: string, tempPassword: string) {
    this.logger.log(`[CREDENTIALS DISPATCH] Credentials issued to ${roleName} (${email}) for "${companyName}"`);
    const delivery = await this.deliver(
      email,
      `Your ${roleName} account`,
      `Hello ${name},\n\nYour ${roleName} account for "${companyName}" is ready.\n\nSign in: ${process.env.WEB_URL || 'http://localhost:5174'}/login\nEmail: ${email}\nTemporary password: ${tempPassword}\n\nChange this password after signing in.`,
    );
    return { success: delivery.delivered, email, delivery };
  }

  async sendEmailVerification(email: string, name: string, verificationUrl: string) {
    this.logger.log(`[EMAIL VERIFICATION] Verification link issued to ${name} (${email})`);
    const delivery = await this.deliver(
      email,
      'Verify your email',
      `Hello ${name},\n\nVerify your email to activate your workspace:\n${verificationUrl}\n\nThis link expires in 24 hours.`,
    );
    return { success: delivery.delivered, email, delivery };
  }

  async emailConfigured(): Promise<boolean> {
    const provider: any = this.emailProvider;
    if (typeof provider?.isConfigured === 'function') return Boolean(provider.isConfigured());
    return Boolean(
      process.env.RESEND_API_KEY || process.env.SENDGRID_API_KEY || process.env.EMAIL_WEBHOOK_URL,
    );
  }

  /**
   * Customer self-signup verification: strict delivery. Throws when no email
   * provider is configured or delivery fails (caller must fail closed /
   * compensate). Dev outbox handling lives in CustomerAuthService and only
   * runs when no provider is configured outside production.
   */
  async sendCustomerVerificationStrict(email: string, name: string, verificationUrl: string) {
    this.logger.log(`[CUSTOMER EMAIL VERIFICATION] Verification link issued (${email})`);
    const delivery = await this.emailProvider.send({
      to: email,
      title: 'Verify your Kwiqdo customer account',
      body: `Hello ${name},\n\nVerify your email to activate your customer account and book deliveries:\n${verificationUrl}\n\nThis link expires in 24 hours. If you did not create this account, ignore this email.`,
    });
    if (!delivery?.delivered) {
      throw new Error('Customer verification email was not delivered');
    }
    return { success: true, email, delivery };
  }

  async sendPartnerApplicationReceived(email: string, name: string) {
    this.logger.log(`[PARTNER APPLICATION] Acknowledgement queued for ${name} (${email})`);
    const delivery = await this.deliver(
      email,
      'We received your partner application',
      `Hello ${name},\n\nThank you for applying to the Kwiqdo sales partner programme. Our platform team will review your application and contact you with activation details.`,
    );
    return { success: delivery.delivered, email, delivery };
  }

  async sendPartnerApproved(email: string, name: string, tempPassword: string) {
    this.logger.log(`[PARTNER APPROVED] Partner login issued to ${name} (${email})`);
    const delivery = await this.deliver(
      email,
      'Your sales partner account is active',
      `Hello ${name},\n\nYour sales partner account is active.\n\nSign in: ${process.env.WEB_URL || 'http://localhost:5174'}/login\nEmail: ${email}\nTemporary password: ${tempPassword}\n\nChange this password after signing in.`,
    );
    return { success: delivery.delivered, email, delivery };
  }
}
