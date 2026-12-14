/**
 * Volatile access-token memory. Tokens are never written to localStorage or
 * sessionStorage. On reload the HttpOnly refresh cookie restores a fresh
 * access token before protected screens render.
 */
let staffAccessToken: string | null = null;
let customerAccessToken: string | null = null;

export function setStaffAccessToken(token?: string | null) {
  staffAccessToken = token || null;
}
export function getStaffAccessToken(): string | null {
  return staffAccessToken;
}

export function setCustomerAccessToken(token?: string | null) {
  customerAccessToken = token || null;
}
export function getCustomerAccessToken(): string | null {
  return customerAccessToken;
}

export function clearAccessTokens() {
  staffAccessToken = null;
  customerAccessToken = null;
}
