export type DriverUiStatus =
  | 'Assigned'
  | 'Accepted'
  | 'Arrived'
  | 'In Progress'
  | 'Completed'
  | 'Cancelled'
  | 'Unknown';

/**
 * The backend keeps the full booking state-machine vocabulary. Driver screens
 * use shorter action labels, so every comparison must go through this adapter.
 * Never compare a raw backend status against a driver action label.
 */
export function driverUiStatus(status?: string | null): DriverUiStatus {
  const raw = String(status || '').trim().toLowerCase();
  if (!raw) return 'Unknown';
  if (raw === 'driver assigned' || raw === 'assigned' || raw === 'scheduled') return 'Assigned';
  if (raw === 'driver accepted' || raw === 'accepted') return 'Accepted';
  if (raw === 'driver arrived' || raw === 'arrived') return 'Arrived';
  if (
    raw === 'ride started' ||
    raw === 'ride in progress' ||
    raw === 'started' ||
    raw === 'in progress'
  ) {
    return 'In Progress';
  }
  if (raw === 'completed') return 'Completed';
  if (raw === 'cancelled' || raw === 'canceled' || raw === 'rejected') return 'Cancelled';
  return 'Unknown';
}

export function driverBackendStatus(uiStatus: string): string {
  switch (uiStatus) {
    case 'Accepted':
      return 'Driver Accepted';
    case 'Arrived':
      return 'Driver Arrived';
    case 'In Progress':
      return 'Ride In Progress';
    case 'Completed':
      return 'Completed';
    default:
      return uiStatus;
  }
}

export function driverRideAction(uiStatus: string): string {
  switch (uiStatus) {
    case 'Accepted':
      return 'Accept';
    case 'Arrived':
      return 'Arrived';
    case 'In Progress':
      return 'Start';
    case 'Completed':
      return 'Complete';
    default:
      return uiStatus;
  }
}
