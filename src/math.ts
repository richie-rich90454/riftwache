const absoluteValue = Math.abs;
const arctangent2 = Math.atan2;
const cosine = Math.cos;
const exponential = Math.exp;
const floorToInteger = Math.floor;
const maximum = Math.max;
const minimum = Math.min;
const power = Math.pow;
const roundToNearestInteger = Math.round;
const sine = Math.sin;
const squareRoot = Math.sqrt;
const PI_RADIANS = Math.PI;
const FULL_TURN_RADIANS = PI_RADIANS * 2;

function clampToRange(value: number, minimumValue = 0, maximumValue = 1): number {
    return minimum(maximumValue, maximum(minimumValue, value));
}

function interpolateLinearly(startValue: number, endValue: number, amount: number): number {
    return startValue + (endValue - startValue) * amount;
}

export {
    absoluteValue,
    arctangent2,
    clampToRange,
    cosine,
    exponential,
    floorToInteger,
    FULL_TURN_RADIANS,
    maximum,
    minimum,
    interpolateLinearly,
    PI_RADIANS,
    power,
    roundToNearestInteger,
    sine,
    squareRoot,
};
