/**
 * Local Rides rider-namespace authentication reuse - Phase 0.5.
 *
 * Rides rider APIs (`/api/v1/rider/rides/*`) reuse the existing delivery rider
 * bearer guard instead of creating a second rider identity/token system:
 * - accepts only Authorization: Bearer rider tokens (kind/role rider)
 * - rejects staff and customer tokens
 * - requires riderId + companyId in the token payload
 * - attaches the principal on `req.deliveryRider`
 *
 * Rides controllers should import from this alias module so that when Phase 2
 * extracts a shared mobility rider auth module, only this file changes.
 */
export {
  RiderBearerGuard as RideRiderBearerGuard,
  CurrentDeliveryRider as CurrentRideRider,
  type DeliveryRiderPrincipal as RideRiderPrincipal,
} from '../../delivery/riders/rider-bearer.guard';
