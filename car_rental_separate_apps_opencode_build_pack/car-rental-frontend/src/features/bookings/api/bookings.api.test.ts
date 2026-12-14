import { describe, expect, it } from 'vitest';
import { isTransientUploadError } from '@/features/bookings/api/bookings.api';

describe('upload error classification', () => {
  it('treats transport and server errors as retryable', () => {
    expect(isTransientUploadError({ status: 0 })).toBe(true);
    expect(isTransientUploadError({ status: 503 })).toBe(true);
    expect(isTransientUploadError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientUploadError(new Error('Cannot reach the server'))).toBe(true);
  });

  it('does not retry validation errors', () => {
    expect(isTransientUploadError({ status: 400 })).toBe(false);
    expect(isTransientUploadError({ status: 403 })).toBe(false);
    expect(isTransientUploadError(new Error('File is too large'))).toBe(false);
  });
});
