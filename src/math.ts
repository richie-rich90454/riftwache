const { abs, atan2, cos, exp, floor, max, min, PI, pow, round, sin, sqrt } = Math;

const TAU = PI * 2;
const clamp = (value: number, low = 0, high = 1): number => min(high, max(low, value));
const mix = (start: number, end: number, amount: number): number => start + (end - start) * amount;

export { abs, atan2, clamp, cos, exp, floor, max, min, mix, PI, pow, round, sin, sqrt, TAU };
