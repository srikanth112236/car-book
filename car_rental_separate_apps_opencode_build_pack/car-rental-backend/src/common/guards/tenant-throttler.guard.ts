import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Rate-limit by verified authenticated principal instead of IP alone.
 * Never trust or hash an unverified raw Authorization header.
 */
@Injectable()
export class TenantThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const userId = req?.user?._id ?? req?.user?.id ?? req?.user?.sub;
    if (userId) {
      return `usr:${String(userId)}`;
    }
    if (req?.rideCustomer?.customerId) {
      return `cust:${String(req.rideCustomer.companyId || '')}:${String(req.rideCustomer.customerId)}`;
    }
    if (req?.deliveryRider?.riderId) {
      return `rider:${String(req.deliveryRider.companyId || '')}:${String(req.deliveryRider.riderId)}`;
    }
    if (req?.pushPrincipal?.principalId) {
      return `push:${String(req.pushPrincipal.principalType || '')}:${String(req.pushPrincipal.principalId)}`;
    }
    return `ip:${req?.ip || 'unknown'}`;
  }
}
