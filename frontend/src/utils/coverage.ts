/** Map colors for "how well do I hear this node": fewest hops its traffic took. */

/** Upper hop count of each bucket; real meshes put most nodes 3-6 hops out. */
export const COVERAGE_BUCKETS = [
  { label: 'direct', maxHops: 0, color: '#16a34a' },
  { label: '1-2', maxHops: 2, color: '#84cc16' },
  { label: '3-4', maxHops: 4, color: '#eab308' },
  { label: '5-6', maxHops: 6, color: '#f97316' },
  { label: '7+', maxHops: Infinity, color: '#dc2626' },
] as const;
export const COVERAGE_UNKNOWN_COLOR = '#64748b';

export function coverageColor(minHops: number | null | undefined): string {
  if (minHops == null || minHops < 0) return COVERAGE_UNKNOWN_COLOR;
  return (COVERAGE_BUCKETS.find((b) => minHops <= b.maxHops) ?? COVERAGE_BUCKETS[4]).color;
}

export function hopsLabel(minHops: number | null | undefined): string {
  if (minHops == null || minHops < 0) return 'not heard recently';
  if (minHops === 0) return 'heard direct';
  return `${minHops} hop${minHops === 1 ? '' : 's'}`;
}

/** Rough SNR quality for LoRa: above 5 dB is solid, below -5 dB is marginal. */
export function snrQuality(snr: number): 'strong' | 'fair' | 'weak' {
  if (snr >= 5) return 'strong';
  if (snr >= -5) return 'fair';
  return 'weak';
}
