// Exact arithmetic on decimal strings. OETM sets no limit on the digits of a price (specification
// §3.2), so no fixed precision would do. Results have no trailing zero.

interface Scaled {
  readonly units: bigint;
  readonly scale: number;
}

/** `value` is a decimal string: an integer over a power of ten. */
function scaled(value: string): Scaled {
  const [integer, fraction = ''] = value.split('.');
  return { units: BigInt(`${integer}${fraction}`), scale: fraction.length };
}

function write({ units, scale }: Scaled): string {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0');
  const point = digits.length - scale;
  const fraction = digits.slice(point).replace(/0+$/, '');
  const sign = units < 0n ? '-' : '';
  return `${sign}${digits.slice(0, point)}${fraction === '' ? '' : `.${fraction}`}`;
}

/** The shortest writing of a decimal string, the same for equal numbers. */
export const shortest = (value: string): string => write(scaled(value));

export function product(a: string, b: string): string {
  const [x, y] = [scaled(a), scaled(b)];
  return write({ units: x.units * y.units, scale: x.scale + y.scale });
}

export function sum(values: readonly string[]): string {
  const terms = values.map(scaled);
  const scale = terms.reduce((largest, term) => Math.max(largest, term.scale), 0);
  const units = terms.reduce((t, term) => t + term.units * 10n ** BigInt(scale - term.scale), 0n);
  return write({ units, scale });
}
