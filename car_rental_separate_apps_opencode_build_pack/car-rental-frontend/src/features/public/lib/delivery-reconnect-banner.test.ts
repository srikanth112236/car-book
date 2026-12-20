import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DeliveryReconnectBanner } from '../components/delivery/DeliveryReconnectBanner';

const render = (props: Parameters<typeof DeliveryReconnectBanner>[0]) =>
  renderToStaticMarkup(createElement(DeliveryReconnectBanner, props));

describe('delivery reconnect banner (Chunk 4.7)', () => {
  it('renders nothing when online and not reconnecting with no queued actions', () => {
    expect(
      render({ online: true, transport: 'live', pendingActions: 0, failedActions: 0 }),
    ).toBe('');
    expect(render({ online: true, transport: 'polling' })).toBe('');
  });

  it('shows offline/reconnecting states and queued action counts honestly', () => {
    const offline = render({ online: false, transport: 'polling' });
    expect(offline).toContain('data-testid="delivery-reconnect-banner"');
    expect(offline).toContain('data-state="offline"');
    expect(offline).toContain('data-online="false"');
    expect(offline).toContain('You are offline');

    const reconnecting = render({ online: true, transport: 'reconnecting' });
    expect(reconnecting).toContain('data-state="reconnecting"');
    expect(reconnecting).toContain('Reconnecting to live updates');

    const queued = render({
      online: true,
      transport: 'live',
      pendingActions: 2,
      failedActions: 1,
    });
    expect(queued).toContain('data-state="queued"');
    expect(queued).toContain('data-pending-actions="2"');
    expect(queued).toContain('data-failed-actions="1"');
    expect(queued).toContain('2 actions queued for replay');
    expect(queued).toContain('1 failed action need review');

    const syncing = render({
      online: true,
      transport: 'live',
      pendingActions: 1,
      syncing: true,
    });
    expect(syncing).toContain('data-state="syncing"');
    expect(syncing).toContain('Replaying queued actions');
    expect(syncing).toContain('1 action queued for replay');
  });
});
