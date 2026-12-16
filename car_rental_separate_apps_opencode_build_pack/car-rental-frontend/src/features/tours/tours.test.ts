import { describe, expect, it } from 'vitest';
import { TOURS, getTourById, getTourForPath } from './tours';

describe('guided tour registry', () => {
  it('has unique ids, non-empty steps and covers the complex pages', () => {
    const ids = TOURS.map((tour) => tour.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(TOURS.length).toBeGreaterThanOrEqual(14);
    for (const tour of TOURS) {
      expect(tour.title.trim().length).toBeGreaterThan(0);
      expect(tour.steps.length).toBeGreaterThanOrEqual(2);
      for (const step of tour.steps) {
        expect(step.title.trim().length).toBeGreaterThan(0);
        expect(step.body.trim().length).toBeGreaterThan(0);
      }
      expect(getTourById(tour.id)?.id).toBe(tour.id);
    }
  });

  it('matches the expected route families', () => {
    expect(getTourForPath('/admin/dashboard')?.id).toBe('dashboard');
    expect(getTourForPath('/admin/bookings/new')?.id).toBe('booking-create');
    expect(getTourForPath('/admin/bookings')?.id).toBe('bookings');
    expect(getTourForPath('/admin/bookings/abc123')?.id).toBe('bookings');
    expect(getTourForPath('/admin/vehicles')?.id).toBe('vehicles');
    expect(getTourForPath('/admin/fleet')?.id).toBe('vehicles');
    expect(getTourForPath('/admin/dispatch')?.id).toBe('dispatch');
    expect(getTourForPath('/admin/leads/pipeline')?.id).toBe('leads');
    expect(getTourForPath('/admin/saas-billing')?.id).toBe('billing');
    expect(getTourForPath('/admin/entitlements')?.id).toBe('billing');
    expect(getTourForPath('/superadmin/tenants')?.id).toBe('superadmin-tenants');
    expect(getTourForPath('/superadmin/tenants/abc123/360')?.id).toBe('tenant-360');
    expect(getTourForPath('/superadmin/plans')?.id).toBe('superadmin-plans');
    expect(getTourForPath('/admin/unknown-page')).toBeNull();
  });
});
