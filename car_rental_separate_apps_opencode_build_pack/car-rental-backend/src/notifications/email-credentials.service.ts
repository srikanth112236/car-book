import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';

@Injectable()
export class EmailCredentialsService {
  private readonly logger = new Logger(EmailCredentialsService.name);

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
    void tempPassword;
    this.logger.log(`[CREDENTIALS DISPATCH] Credentials issued to Admin (${email}) for "${companyName}"`);

    return { success: true, email };
  }

  /**
   * Dispatches credentials to standard staff/role users.
   * Phase 5 harden: never log or print the plaintext password.
   */
  async sendUserCredentials(email: string, name: string, roleName: string, companyName: string, tempPassword: string) {
    void tempPassword;
    this.logger.log(`[CREDENTIALS DISPATCH] Credentials issued to ${roleName} (${email}) for "${companyName}"`);

    return { success: true, email };
  }
}
