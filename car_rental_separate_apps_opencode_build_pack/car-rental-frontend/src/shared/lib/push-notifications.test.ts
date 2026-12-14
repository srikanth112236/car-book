import { describe, expect, it } from 'vitest';
import { urlBase64ToUint8Array } from './push-notifications';

describe('Web Push subscription keys', () => {
  it('converts a base64url VAPID key without padding', () => {
    expect([...urlBase64ToUint8Array('AQID')]).toEqual([1, 2, 3]);
    expect([...urlBase64ToUint8Array('-_8')]).toEqual([251, 255]);
  });
});
