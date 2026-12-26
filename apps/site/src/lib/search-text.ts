export function normalise(value: string): string {
  return value.normalize('NFKD').replace(/\p{Mark}/gu, '').toLowerCase();
}
