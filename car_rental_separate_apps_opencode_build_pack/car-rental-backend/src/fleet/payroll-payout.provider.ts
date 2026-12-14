import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'crypto';

export interface PayrollPayoutInput {
  companyId: string;
  payrollId: string;
  driverId: string;
  amount: number;
  month: string;
  reference?: string;
}

export interface PayrollPayoutResult {
  provider: string;
  status: 'paid' | 'processing';
  reference: string;
  payload?: Record<string, any>;
}

function isProduction() {
  return (process.env.NODE_ENV || '').toLowerCase() === 'production';
}

/**
 * Provider-neutral payroll payout seam.
 *
 * Local mode is deterministic and development-only. Production requires
 * PAYROLL_PROVIDER + credentials; the gateway never fabricates a paid result.
 */
@Injectable()
export class PayrollPayoutGateway {
  provider(): string {
    return String(process.env.PAYROLL_PROVIDER || 'local').trim().toLowerCase();
  }

  async initiate(input: PayrollPayoutInput): Promise<PayrollPayoutResult> {
    const provider = this.provider();
    if (provider === 'local') {
      if (isProduction()) {
        throw new ServiceUnavailableException(
          'Live payroll payout provider is not configured. Set PAYROLL_PROVIDER and credentials; local payouts are development-only.',
        );
      }
      const hash = createHash('sha256')
        .update(`${input.companyId}:${input.payrollId}:${input.amount}`)
        .digest('hex')
        .slice(0, 24);
      return {
        provider: 'local',
        status: 'paid',
        reference: input.reference || `local-payroll-${hash}`,
      };
    }
    if (provider === 'generic-http') {
      const base = process.env.PAYROLL_BASE_URL;
      const key = process.env.PAYROLL_API_KEY;
      if (!base || !key) {
        throw new ServiceUnavailableException(
          'PAYROLL_BASE_URL and PAYROLL_API_KEY are required for generic-http payroll payouts',
        );
      }
      const response = await fetch(`${base.replace(/\/$/, '')}/payouts`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
          'idempotency-key': `payroll:${input.payrollId}`,
        },
        body: JSON.stringify({
          amountINR: input.amount,
          driverId: input.driverId,
          month: input.month,
          reference: input.reference,
        }),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException(`Payroll provider rejected the payout (${response.status})`);
      }
      const body: any = await response.json().catch(() => ({}));
      const status = String(body?.status || '').toLowerCase();
      if (status !== 'paid' && status !== 'processing') {
        throw new ServiceUnavailableException('Payroll provider returned an unknown payout status');
      }
      return {
        provider: 'generic-http',
        status,
        reference: String(body?.reference || body?.id || `payroll:${input.payrollId}`),
        payload: body,
      };
    }
    throw new ServiceUnavailableException(
      `Unsupported PAYROLL_PROVIDER '${provider}'. Use 'generic-http' in production.`,
    );
  }
}
