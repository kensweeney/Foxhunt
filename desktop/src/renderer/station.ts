const CALL_SIGN_PATTERN = /^[A-Z0-9/-]{3,12}$/;

let callSign: string | null = null;

export function normalizeCallSign(raw: string): string | null {
  const value = raw.trim().toUpperCase();
  return CALL_SIGN_PATTERN.test(value) ? value : null;
}

export function getCallSign(): string | null {
  return callSign;
}

export function setCallSign(value: string): void {
  callSign = value;
}
