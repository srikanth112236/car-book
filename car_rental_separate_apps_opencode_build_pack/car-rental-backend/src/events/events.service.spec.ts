import { EventsService } from './events.service';

function gateway() {
  return {
    emitToCompany: jest.fn(),
    emitToBranch: jest.fn(),
    emitToSuperadmin: jest.fn(),
    emitToSupport: jest.fn(),
    emitToDriver: jest.fn(),
    emitToCustomerId: jest.fn(),
    emitToCustomer: jest.fn(),
    emitToPartner: jest.fn(),
  };
}

describe('EventsService principal routing', () => {
  it('routes driver and customer events to their principal rooms', () => {
    const realtime = gateway();
    const events = new EventsService(realtime as any, undefined);
    events.publish('booking.status_changed', 'comp1', {
      bookingId: 'b1',
      branchId: 'br1',
      driverId: 'drv1',
      customerId: 'cust1',
    });
    expect(realtime.emitToCompany).toHaveBeenCalledWith('comp1', 'booking.status_changed', expect.any(Object));
    expect(realtime.emitToBranch).toHaveBeenCalledWith('br1', 'booking.status_changed', expect.any(Object));
    expect(realtime.emitToDriver).toHaveBeenCalledWith('drv1', 'booking.status_changed', expect.any(Object));
    expect(realtime.emitToCustomerId).toHaveBeenCalledWith('cust1', 'booking.status_changed', expect.any(Object));
  });

  it('keeps the normalised phone fallback for legacy events', () => {
    const realtime = gateway();
    const events = new EventsService(realtime as any, undefined);
    events.publish('subscription.renewed', 'comp1', { customerPhone: '+91 98765 43210' });
    expect(realtime.emitToCustomerId).not.toHaveBeenCalled();
    expect(realtime.emitToCustomer).toHaveBeenCalledWith(
      '+91 98765 43210',
      'subscription.renewed',
      expect.any(Object),
    );
  });

  it('still broadcasts to all staff on company events', () => {
    const realtime = gateway();
    const events = new EventsService(realtime as any, undefined);
    events.publish('lead.created', 'comp1', { leadId: 'l1', branchId: 'br1' });
    expect(realtime.emitToCompany).toHaveBeenCalled();
    expect(realtime.emitToBranch).toHaveBeenCalled();
    expect(realtime.emitToDriver).not.toHaveBeenCalled();
  });
});
