import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAbortError, uploadInspectionPhotoBlob } from './bookings.api';

class MockXhr {
  static last: MockXhr | null = null;
  upload: { onprogress: ((event: any) => void) | null } = { onprogress: null };
  status = 0;
  responseText = '';
  timeout = 0;
  withCredentials = false;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onload: (() => void) | null = null;
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort?.());

  constructor() {
    MockXhr.last = this;
  }
}

describe('inspection upload cancellation', () => {
  const original = globalThis.XMLHttpRequest;

  afterEach(() => {
    (globalThis as any).XMLHttpRequest = original;
    MockXhr.last = null;
  });

  it('identifies an AbortError as a cancellation, not a network retry', () => {
    expect(isAbortError({ name: 'AbortError' })).toBe(true);
    expect(isAbortError(new Error('Upload canceled.'))).toBe(true);
    expect(isAbortError(new Error('Failed to fetch'))).toBe(false);
  });

  it('aborts an in-progress photo request without retrying', async () => {
    (globalThis as any).XMLHttpRequest = MockXhr;
    const controller = new AbortController();
    const promise = uploadInspectionPhotoBlob(
      new Blob(['photo'], { type: 'image/jpeg' }),
      'photo.jpg',
      undefined,
      controller.signal,
    );
    const xhr = MockXhr.last;
    expect(xhr?.send).toHaveBeenCalledTimes(1);

    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(xhr?.abort).toHaveBeenCalledTimes(1);
    expect(xhr?.send).toHaveBeenCalledTimes(1);
  });
});
