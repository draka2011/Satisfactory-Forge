import type { RationalValue } from '../types/solver';

/**
 * Continued-fraction rational approximation at solver boundary.
 * Snaps float64 noise (e.g. 9.9999999998 -> 10, 33.3333333 -> 100/3 formatted as "33.33").
 */
export function snapRational(
  raw: number,
  maxDenominator = 1000,
  epsilon = 1e-7
): RationalValue {
  if (!Number.isFinite(raw) || Math.abs(raw) < epsilon) {
    return { value: 0, numerator: 0, denominator: 1, formatted: '0' };
  }

  const sign = raw < 0 ? -1 : 1;
  const x = Math.abs(raw);

  // Fast check for near-integer
  const nearestInt = Math.round(x);
  if (Math.abs(x - nearestInt) <= epsilon) {
    const n = sign * nearestInt;
    return {
      value: n,
      numerator: n,
      denominator: 1,
      formatted: `${n}`,
    };
  }

  // Continued fraction expansion
  let h1 = 1;
  let h2 = 0;
  let k1 = 0;
  let k2 = 1;
  let b = x;

  for (let iter = 0; iter < 32; iter++) {
    const a = Math.floor(b);
    const h = a * h1 + h2;
    const k = a * k1 + k2;
    if (k > maxDenominator) {
      // Check best semiconvergent within maxDenominator
      const maxA = Math.floor((maxDenominator - k2) / k1);
      if (maxA > 0) {
        const sh = maxA * h1 + h2;
        const sk = maxA * k1 + k2;
        if (Math.abs(x - sh / sk) < Math.abs(x - h1 / k1)) {
          h1 = sh;
          k1 = sk;
        }
      }
      break;
    }
    h2 = h1;
    h1 = h;
    k2 = k1;
    k1 = k;
    const err = Math.abs(x - h1 / k1);
    if (err <= epsilon) break;
    const rem = b - a;
    if (rem <= 1e-12) break;
    b = 1 / rem;
  }

  // Only snap to the rational if within epsilon (or tight tolerance for repeating decimals like 33.3333333)
  const approx = h1 / k1;
  const snappedErr = Math.abs(x - approx);
  const useRational = snappedErr <= Math.max(epsilon, 1e-5 * x) && k1 <= maxDenominator;

  if (!useRational) {
    const rounded = Math.round(raw * 100) / 100;
    return {
      value: raw,
      numerator: Math.round(raw * 1000),
      denominator: 1000,
      formatted: `${rounded}`,
    };
  }

  const num = sign * h1;
  const den = k1;
  const val = num / den;

  if (den === 1) {
    return { value: val, numerator: num, denominator: 1, formatted: `${num}` };
  }

  // Check if denominator terminates cleanly in base 10 with <= 3 decimal places (factors of 2 and 5)
  let tmp = den;
  while (tmp % 2 === 0) tmp /= 2;
  while (tmp % 5 === 0) tmp /= 5;
  if (tmp === 1) {
    const dec = Number(val.toFixed(4));
    const decStr = `${dec}`;
    if (decStr.length <= 8) {
      return { value: val, numerator: num, denominator: den, formatted: decStr };
    }
  }

  const shortDec =
    Math.abs(val) < 0.01
      ? `${Number(val.toFixed(4))}`
      : `${Number(val.toFixed(2))}`;
  return {
    value: val,
    numerator: num,
    denominator: den,
    formatted: shortDec,
  };
}
