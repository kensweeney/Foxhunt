// Retention periods such as "6h", "30m", or "2d". Used for APRS stations and bearing reports.

const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

// Reads a retention period. An unset value uses the fallback. null means keep forever.
export function parseRetention(value: string | undefined, name: string, fallback: number | null): number | null {
  if (value === undefined || value.trim() === '') return fallback;
  const match = /^(\d+)([smhd])$/.exec(value.trim().toLowerCase());
  if (!match || Number(match[1]) <= 0) {
    throw new Error(`${name} must be a whole number followed by s, m, h, or d, such as 6h`);
  }
  return Number(match[1]) * UNIT_MS[match[2] as keyof typeof UNIT_MS];
}
