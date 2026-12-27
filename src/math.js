const { abs, atan2, cos, exp, floor, max, min, PI, pow, round, sin, sqrt } = Math;

const TAU = PI * 2;
const clamp = (value, low = 0, high = 1) => min(high, max(low, value));
const mix = (start, end, amount) => start + (end - start) * amount;

export { abs, atan2, clamp, cos, exp, floor, max, min, mix, PI, pow, round, sin, sqrt, TAU };
