import { describe, expect, it } from 'vitest';
import { driverBackendStatus, driverRideAction, driverUiStatus } from './driver-status';

describe('driver status adapter', () => {
  it('maps backend booking statuses to the driver action labels', () => {
    expect(driverUiStatus('Driver Assigned')).toBe('Assigned');
    expect(driverUiStatus('Driver Accepted')).toBe('Accepted');
    expect(driverUiStatus('Driver Arrived')).toBe('Arrived');
    expect(driverUiStatus('Ride In Progress')).toBe('In Progress');
    expect(driverUiStatus('Completed')).toBe('Completed');
  });

  it('keeps short local override values stable', () => {
    expect(driverUiStatus('Assigned')).toBe('Assigned');
    expect(driverUiStatus('Accepted')).toBe('Accepted');
    expect(driverUiStatus('In Progress')).toBe('In Progress');
  });

  it('maps driver action labels back to backend statuses', () => {
    expect(driverBackendStatus('Accepted')).toBe('Driver Accepted');
    expect(driverBackendStatus('Arrived')).toBe('Driver Arrived');
    expect(driverBackendStatus('In Progress')).toBe('Ride In Progress');
  });

  it('maps driver action labels to ride actions', () => {
    expect(driverRideAction('Accepted')).toBe('Accept');
    expect(driverRideAction('Arrived')).toBe('Arrived');
    expect(driverRideAction('In Progress')).toBe('Start');
    expect(driverRideAction('Completed')).toBe('Complete');
  });

  it('does not invent a state for unknown values', () => {
    expect(driverUiStatus('Pending')).toBe('Unknown');
    expect(driverUiStatus('')).toBe('Unknown');
  });
});
