const FOUR_DIGIT_CODE = /^\d{4}$/;

export function normalizeAccessCode(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidAccessCode(value: string): boolean {
  const code = normalizeAccessCode(value);
  return FOUR_DIGIT_CODE.test(code);
}
