/**
 * Zero-subscription Pilot Monetization Rule ("2 Cash/Online -> 1 Platform Only").
 *
 * Unlike subscription platforms, Kwiqdo charges ₹0 upfront. Instead, every
 * Nth ride per pilot (default N = 3 via `RIDES_MANDATORY_ONLINE_EVERY_N`) is
 * strictly Platform Online Only (`online_100`, no Cash allowed).
 *
 * Anti-cherry-pick guarantee:
 *   We count completed rides since the pilot's last completed
 *   `mandatoryPlatformPay: true` ride. Rejecting or cancelling a mandatory
 *   offer NEVER resets or advances the counter — the next ride stays mandatory
 *   until a platform-online ride is actually completed and verified paid.
 */

export const MANDATORY_PLATFORM_ERROR_CODE = 'MANDATORY_PLATFORM_PAYMENT';

export function getMandatoryPlatformInterval(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = Number(env?.RIDES_MANDATORY_ONLINE_EVERY_N ?? 3);
  if (!Number.isFinite(raw) || raw <= 0) return 0; // 0 disables the rule
  return Math.max(2, Math.trunc(raw));
}

export function getMaxCashCommissionPaise(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = Number(env?.RIDES_MAX_CASH_COMMISSION_PAISE ?? 20_000); // ₹200 default cap
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.trunc(raw);
}

export function isMandatoryByValueCap(
  unpaidCommissionPaise: number,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const cap = getMaxCashCommissionPaise(env);
  if (cap <= 0) return false;
  return Math.max(0, Math.trunc(Number(unpaidCommissionPaise) || 0)) >= cap;
}

export function isNextRideMandatoryPlatform(
  completedSinceLastPlatform: number,
  env: NodeJS.ProcessEnv = process.env,
  unpaidCommissionPaise = 0,
): boolean {
  if (isMandatoryByValueCap(unpaidCommissionPaise, env)) return true;
  const n = getMandatoryPlatformInterval(env);
  if (n <= 0) return false;
  const count = Math.max(0, Math.trunc(Number(completedSinceLastPlatform) || 0));
  return count >= n - 1;
}

export function isRideMandatoryPlatform(ride: Record<string, any> | null | undefined): boolean {
  if (!ride || typeof ride !== 'object') return false;
  if (ride.mandatoryPlatformPay === true) return true;
  if (
    Array.isArray(ride.allowedPaymentModes) &&
    ride.allowedPaymentModes.length > 0 &&
    !ride.allowedPaymentModes.includes('cash')
  ) {
    return true;
  }
  return false;
}

export function buildMandatoryPlatformPatch(ride: Record<string, any> | null | undefined): Record<string, any> {
  return {
    mandatoryPlatformPay: true,
    paymentMode: 'online',
    bookingPaymentMode: 'online_100',
    allowedPaymentModes: ['online', 'company_qr'],
    ...(ride?.splitSnapshot && typeof ride.splitSnapshot === 'object'
      ? {
          splitSnapshot: {
            ...ride.splitSnapshot,
            bookingPaymentMode: 'online_100',
            companyCollectPaise:
              Number(ride?.fareSnapshot?.totalChargePaise ?? ride?.amountDuePaise ?? 0) || 0,
            pilotDirectPaise: 0,
          },
        }
      : {}),
  };
}

/**
 * Computes unpaid cash commission owed since the pilot's last completed
 * mandatory-platform ride (handles ₹20 fake short rides gracefully without
 * blocking legitimate recurring commuter bookings).
 */
export async function computeUnpaidCashCommissionPaise(
  rideModel: any,
  companyId: string,
  riderId: string,
): Promise<number> {
  if (!rideModel?.find) return 0;
  try {
    const query = rideModel
      .find(
        {
          companyId,
          'assignment.riderId': riderId,
          status: { $in: ['completed', 'closed'] },
        },
        {
          mandatoryPlatformPay: 1,
          paymentMode: 1,
          commissionBasePaise: 1,
          amountDuePaise: 1,
          'fareSnapshot.totalChargePaise': 1,
          createdAt: 1,
        },
      )
      .sort({ createdAt: -1 })
      .limit(30);
    const rows: any[] = typeof query.lean === 'function' ? await query.lean() : await query;
    let unpaidPaise = 0;
    for (const row of rows || []) {
      if (row?.mandatoryPlatformPay === true) break;
      const mode = String(row?.paymentMode || '').trim().toLowerCase();
      if (mode === 'cash') {
        const farePaise = Number(
          row?.commissionBasePaise ?? row?.fareSnapshot?.totalChargePaise ?? row?.amountDuePaise ?? 0,
        );
        if (Number.isFinite(farePaise) && farePaise > 0) {
          // Conservative 15% estimate for cash-owed commission floor check.
          unpaidPaise += Math.round(farePaise * 0.15);
        }
      }
    }
    return unpaidPaise;
  } catch {
    return 0;
  }
}

/**
 * Counts post-accept driver cancellations on mandatory-platform rides within
 * a rolling window (flags side-deal cancel-and-collect-cash behavior).
 */
export async function countRecentMandatoryCancels(
  rideModel: any,
  companyId: string,
  riderId: string,
  windowMinutes = 60,
  now: Date = new Date(),
): Promise<number> {
  if (!rideModel?.find) return 0;
  try {
    const since = new Date(now.getTime() - Math.max(5, windowMinutes) * 60_000);
    const query = rideModel.find(
      {
        companyId,
        'assignment.riderId': riderId,
        mandatoryPlatformPay: true,
        status: 'cancelled_by_driver',
        updatedAt: { $gte: since },
      },
      { rideId: 1 },
    );
    const rows: any[] = typeof query.lean === 'function' ? await query.lean() : await query;
    return Array.isArray(rows) ? rows.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Soft, non-blocking fraud signal for fake short friend rides on mandatory
 * slots. Legitimate recurring commuters (>= 1 km) are never flagged or blocked.
 */
export async function isSuspiciousRepeatMandatoryMicroTrip(
  rideModel: any,
  ride: Record<string, any> | null | undefined,
  companyId: string,
  riderId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!rideModel?.find || !ride?.customerId) return false;
  const distKm = Number(ride?.distanceKm ?? 0);
  if (!Number.isFinite(distKm) || distKm <= 0 || distKm >= 1.0) return false;
  try {
    const since = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
    const query = rideModel
      .find(
        {
          companyId,
          customerId: String(ride.customerId),
          'assignment.riderId': riderId,
          mandatoryPlatformPay: true,
          status: { $in: ['completed', 'closed'] },
          createdAt: { $gte: since },
        },
        { distanceKm: 1 },
      )
      .limit(5);
    const rows: any[] = typeof query.lean === 'function' ? await query.lean() : await query;
    const microTrips = (rows || []).filter((r) => {
      const d = Number(r?.distanceKm ?? 0);
      return Number.isFinite(d) && d > 0 && d < 1.0;
    });
    return microTrips.length >= 2;
  } catch {
    return false;
  }
}

/**
 * Counts how many completed rides a pilot has finished since their last
 * completed mandatory-platform ride. Pure Mongo query helper so both
 * offer-time previews and accept-time enforcement stay 100% consistent.
 */
export async function countCompletedSinceLastPlatform(
  rideModel: any,
  companyId: string,
  riderId: string,
): Promise<number> {
  if (!rideModel?.find) return 0;
  try {
    const query = rideModel
      .find(
        {
          companyId,
          'assignment.riderId': riderId,
          status: { $in: ['completed', 'closed'] },
        },
        { mandatoryPlatformPay: 1, completedAt: 1, createdAt: 1 },
      )
      .sort({ createdAt: -1 })
      .limit(20);
    const rows: any[] = typeof query.lean === 'function' ? await query.lean() : await query;
    let count = 0;
    for (const row of rows || []) {
      if (row?.mandatoryPlatformPay === true) break;
      count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}
