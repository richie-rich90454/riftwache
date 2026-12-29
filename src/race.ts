import {
    absoluteValue,
    clampToRange,
    cosine,
    exponential,
    floorToInteger,
    maximum,
    minimum,
    interpolateLinearly,
    roundToNearestInteger,
    sine,
} from "./math.ts";

/** Stores lateral amplitude, radians per course unit, and phase in radians. */
type CourseCurveComponent = [amplitude: number, frequency: number, phaseRadians: number];
type CourseDifficulty = "Easy" | "Medium" | "Hard";

type CourseDefinition = {
    courseName: string;
    courseLength: number;
    difficulty: CourseDifficulty;
    gateCount: number;
    curveComponents: CourseCurveComponent[];
    lightingMultipliers: [redMultiplier: number, greenMultiplier: number, blueMultiplier: number];
    mistColor: number;
    oceanColor: number;
    terrainTopColor: number;
    cliffColor: number;
    trimColor: number;
    glowColor: number;
};

type Gate = {
    distanceAlongCourse: number;
    lateralPosition: number;
    isAerial: boolean;
    centerHeight: number;
    gateIndex: number;
};

type CourseMarker = {
    distanceAlongCourse: number;
    lateralPosition: number;
};

type CourseObstacle = CourseMarker;
type JumpRamp = CourseMarker;

/** Distance and positions use course-world units; speed uses course units per second. */
type Ship = {
    distanceAlongCourse: number;
    lateralPosition: number;
    forwardSpeed: number;
    lateralVelocity: number;
    rollAngleRadians: number;
    verticalPosition: number;
    pitchAngleRadians: number;
    jumpStartDistance: number;
    paintColor: number;
    boostDuration: number;
    rivalIndex: number;
};

type RaceEvent = "hit" | "boost" | "jump" | "land" | "air" | "perfect" | "gate" | "miss" | "warp";

type ShipPaint = {
    paintName: string;
    paintColor: number;
    unlockRequirement?: string;
    isFree?: boolean;
};

/** Keeps generated gate layouts stable for the same course index and seed. */
function createSeededRandomGenerator(seed: number): () => number {
    let generatorState = seed >>> 0;

    function generateNextRandomValue(): number {
        generatorState =
            (SEEDED_RANDOM_MULTIPLIER * generatorState + SEEDED_RANDOM_INCREMENT) >>> 0;
        return generatorState / UINT32_RANGE;
    }

    return generateNextRandomValue;
}

const courseDefinitions: CourseDefinition[] = [
    {
        courseName: "Azure Reach",
        courseLength: 3600,
        difficulty: "Easy",
        gateCount: 25,
        curveComponents: [
            [29, 0.0101, 0],
            [12, 0.016, 1.2],
            [6, 0.022, 3],
        ],
        lightingMultipliers: [0.96, 1, 0.99],
        mistColor: 0xabdcf1,
        oceanColor: 0x006982,
        terrainTopColor: 0x7baf35,
        cliffColor: 0x354f60,
        trimColor: 0xffbd20,
        glowColor: 0x14efff,
    },
    {
        courseName: "Ember Strait",
        courseLength: 4400,
        difficulty: "Medium",
        gateCount: 34,
        curveComponents: [
            [45, 0.009, 1.4],
            [20, 0.016, 4.7],
            [6, 0.025, 5],
        ],
        lightingMultipliers: [1, 0.79, 0.63],
        mistColor: 0xf6a287,
        oceanColor: 0x3a3d68,
        terrainTopColor: 0xe49052,
        cliffColor: 0x80485a,
        trimColor: 0xff6e19,
        glowColor: 0x50fbfc,
    },
    {
        courseName: "Polar Rift",
        courseLength: 5400,
        difficulty: "Hard",
        gateCount: 45,
        curveComponents: [
            [47, 0.01, 1.2],
            [15, 0.021, 2],
            [6, 0.027, 2.5],
        ],
        lightingMultipliers: [0.54, 0.74, 1],
        mistColor: 0x6294dd,
        oceanColor: 0x032955,
        terrainTopColor: 0xd5f7ff,
        cliffColor: 0x4079b2,
        trimColor: 0x884cf9,
        glowColor: 0x48f5ff,
    },
];

const shipPaints: ShipPaint[] = [
    { paintName: "Solar flare", paintColor: 0xffb900, unlockRequirement: "", isFree: true },
    { paintName: "Fire coral", paintColor: 0xff3535, unlockRequirement: "", isFree: true },
    { paintName: "Lagoon", paintColor: 0x00eee1, unlockRequirement: "", isFree: true },
    {
        paintName: "Ultraviolet",
        paintColor: 0xac55ff,
        unlockRequirement: "Finish a race or time trial.",
    },
    {
        paintName: "Glacier",
        paintColor: 0xe8f6ff,
        unlockRequirement: "Collect 15 gates in one run.",
    },
    {
        paintName: "Sakura",
        paintColor: 0xff5ca9,
        unlockRequirement: "Win a race against the fleet.",
    },
];

const rivalNames = ["MAKO", "NOVA", "KAI", "LYNX", "VEX"];
const rivalPaintIndices = [1, 3, 2, 5, 4];
const rivalStartingLateralPositions = [-5, 5, -9, 9, 0];
const rivalPreferredGatePositions = [-4, 6, -10, 10, 1];
const JUMP_DISTANCE = 78;
const JUMP_APEX_HEIGHT = 8.7;
const FIRST_GATE_DISTANCE = 108;
const GATE_SPACING_END_MARGIN = 245;
const ENDLESS_COURSE_BASE_LENGTH = 1650;
const ENDLESS_COURSE_LENGTH_REDUCTION_PER_SECTOR = 45;
const MINIMUM_ENDLESS_COURSE_LENGTH = 1330;
const ENDLESS_GATE_COUNT = 12;
const MAXIMUM_GATE_LATERAL_POSITION = 12;
const AERIAL_GATE_APPROACH_DISTANCE = 34;
const MAXIMUM_GATE_LATERAL_ERROR = 7.25;
const MAXIMUM_GATE_VERTICAL_ERROR = 4.2;
const PERFECT_GATE_LATERAL_ERROR = 2.85;
const MAXIMUM_OBSTACLE_VERTICAL_POSITION = 2.4;
const MAXIMUM_OBSTACLE_LATERAL_ERROR = 3.65;
const ENDLESS_COURSE_WRAP_DISTANCE = 75;
const COURSE_LAYOUT_SEED_OFFSET = 580;
const ENDLESS_SECTOR_SEED_MULTIPLIER = 101;
const CURVE_PHASE_SEED_MODULUS = 996;
const CURVE_PHASE_SEED_SCALE = 0.035;
const COURSE_SEED_STEP_PER_SECTOR = 178709;
const UINT32_RANGE = 4294967296;
const SEEDED_RANDOM_MULTIPLIER = 1664525;
const SEEDED_RANDOM_INCREMENT = 1013904223;
const COURSE_INDEX_SEED_MULTIPLIER = 1249;

function formatRaceTime(timeSeconds: number): string {
    if (timeSeconds > 0) {
        const wholeMinutes = floorToInteger(timeSeconds / 60);
        const wholeSeconds = floorToInteger(timeSeconds % 60);
        const hundredths = floorToInteger(timeSeconds * 100) % 100;

        return (
            wholeMinutes +
            ":" +
            String(wholeSeconds).padStart(2, "0") +
            "." +
            String(hundredths).padStart(2, "0")
        );
    }

    return "0:00.00";
}

function formatOrdinalRank(finishingPosition: number): string {
    return finishingPosition + ["th", "st", "nd", "rd", "th", "th", "th"][finishingPosition];
}

/** Combines two fixed sine waves so the water stays deterministic during a race. */
function calculateWaterWaveHeight(
    distanceAlongCourse: number,
    lateralPosition: number,
    elapsedTime: number,
): number {
    return (
        0.18 * sine(distanceAlongCourse * 0.2 + lateralPosition * 0.06 + elapsedTime * 1.1) +
        0.09 * sine(distanceAlongCourse * 0.32 - lateralPosition * 0.35 + elapsedTime * 2.5)
    );
}

class Course {
    courseIndex: number;
    endlessSectorIndex: number;
    courseSeed: number;
    courseName: string;
    courseLength: number;
    difficulty: CourseDifficulty;
    gateCount: number;
    curveComponents: CourseCurveComponent[];
    lightingMultipliers: [redMultiplier: number, greenMultiplier: number, blueMultiplier: number];
    mistColor: number;
    oceanColor: number;
    terrainTopColor: number;
    cliffColor: number;
    trimColor: number;
    glowColor: number;
    gates: Gate[];
    obstacles: CourseObstacle[];
    jumpRamps: JumpRamp[];
    gateSpacing: number;

    constructor(courseIndex: number, endlessSectorIndex = -1, courseSeed = 0) {
        const definition = courseDefinitions[courseIndex];

        this.courseIndex = courseIndex;
        this.endlessSectorIndex = endlessSectorIndex;
        this.courseSeed = courseSeed;
        this.courseName = definition.courseName;
        this.courseLength = definition.courseLength;
        this.difficulty = definition.difficulty;
        this.gateCount = definition.gateCount;
        this.curveComponents = definition.curveComponents;
        this.lightingMultipliers = definition.lightingMultipliers;
        this.mistColor = definition.mistColor;
        this.oceanColor = definition.oceanColor;
        this.terrainTopColor = definition.terrainTopColor;
        this.cliffColor = definition.cliffColor;
        this.trimColor = definition.trimColor;
        this.glowColor = definition.glowColor;

        if (endlessSectorIndex >= 0) {
            this.courseLength = maximum(
                MINIMUM_ENDLESS_COURSE_LENGTH,
                ENDLESS_COURSE_BASE_LENGTH -
                    ENDLESS_COURSE_LENGTH_REDUCTION_PER_SECTOR * endlessSectorIndex,
            );
            this.gateCount = ENDLESS_GATE_COUNT;

            const adjustedCurveComponents: CourseCurveComponent[] = [];
            for (
                let componentIndex = 0;
                componentIndex < this.curveComponents.length;
                componentIndex++
            ) {
                const curveComponent = this.curveComponents[componentIndex];
                const amplitude = curveComponent[0];
                const frequency = curveComponent[1];
                const phaseRadians = curveComponent[2];

                adjustedCurveComponents.push([
                    amplitude * (1 + minimum(0.31, 0.029 * endlessSectorIndex)),
                    frequency,
                    phaseRadians +
                        (courseSeed % CURVE_PHASE_SEED_MODULUS) * CURVE_PHASE_SEED_SCALE +
                        componentIndex * endlessSectorIndex,
                ]);
            }

            this.curveComponents = adjustedCurveComponents;
        }

        const randomGenerator = createSeededRandomGenerator(
            COURSE_LAYOUT_SEED_OFFSET +
                deriveCourseSeed(courseIndex) +
                courseSeed +
                maximum(0, endlessSectorIndex) * ENDLESS_SECTOR_SEED_MULTIPLIER,
        );
        this.gates = [];
        this.obstacles = [];
        this.jumpRamps = [];
        let previousGateLateralPosition = 0;
        this.gateSpacing = (this.courseLength - GATE_SPACING_END_MARGIN) / (this.gateCount - 1);

        for (let gateIndex = 0; gateIndex < this.gateCount; gateIndex++) {
            const isAerial =
                gateIndex > 1 &&
                (gateIndex % (6 - courseIndex) === 3 - (courseIndex % 2) ||
                    gateIndex === this.gateCount - 1);

            if (gateIndex > 0) {
                const laneShiftMagnitude = 6 + randomGenerator() * (5 + 2 * courseIndex);
                let laneShiftDirection: number;

                if (previousGateLateralPosition > 4) {
                    laneShiftDirection = -1;
                } else if (previousGateLateralPosition < -4) {
                    laneShiftDirection = 1;
                } else {
                    laneShiftDirection = randomGenerator() > 0.5 ? 1 : -1;
                }

                const laneShift = laneShiftMagnitude * laneShiftDirection;
                previousGateLateralPosition = clampToRange(
                    previousGateLateralPosition + laneShift,
                    -MAXIMUM_GATE_LATERAL_POSITION,
                    MAXIMUM_GATE_LATERAL_POSITION,
                );

                if (
                    courseIndex === 0 &&
                    endlessSectorIndex < 0 &&
                    absoluteValue(previousGateLateralPosition) < 5 &&
                    gateIndex % 3 !== 0
                ) {
                    previousGateLateralPosition = previousGateLateralPosition < 0 ? -6 : 6;
                }

                if (isAerial && absoluteValue(previousGateLateralPosition) < 4) {
                    previousGateLateralPosition = previousGateLateralPosition < 0 ? -5 : 5;
                }

                if (
                    courseIndex === 0 &&
                    endlessSectorIndex < 0 &&
                    gateIndex > 3 &&
                    gateIndex % 4 === 3
                ) {
                    previousGateLateralPosition = previousGateLateralPosition < 0 ? -10 : 10;
                }
            }

            const distanceAlongCourse = FIRST_GATE_DISTANCE + gateIndex * this.gateSpacing;
            const gate: Gate = {
                distanceAlongCourse,
                lateralPosition: previousGateLateralPosition,
                isAerial,
                centerHeight: isAerial ? JUMP_APEX_HEIGHT + 1.1 : 1.35,
                gateIndex,
            };
            this.gates.push(gate);

            if (isAerial) {
                this.jumpRamps.push({
                    distanceAlongCourse: distanceAlongCourse - JUMP_DISTANCE / 2,
                    lateralPosition: previousGateLateralPosition,
                });
            }

            if (!isAerial && gateIndex >= 2 && (courseIndex > 0 || gateIndex % 3 !== 1)) {
                const previousGate = this.gates[gateIndex - 1];
                const midpointLateralPosition =
                    (previousGate.lateralPosition + previousGateLateralPosition) * 0.5;
                const obstacleSide = randomGenerator() > 0.5 ? 1 : -1;
                const obstacleLateralPosition = clampToRange(
                    midpointLateralPosition + obstacleSide * (5.8 + randomGenerator() * 3),
                    -15.5,
                    15.5,
                );

                this.obstacles.push({
                    distanceAlongCourse: distanceAlongCourse - this.gateSpacing * 0.48,
                    lateralPosition: obstacleLateralPosition,
                });

                if (courseIndex === 2 && gateIndex % 3 === 0) {
                    this.obstacles.push({
                        distanceAlongCourse: distanceAlongCourse - this.gateSpacing * 0.48,
                        lateralPosition: clampToRange(
                            midpointLateralPosition - obstacleSide * 8,
                            -16,
                            16,
                        ),
                    });
                }
            }
        }
    }

    /** Evaluates the centerline's lateral offset by summing its sinusoidal curve components. */
    centerlineOffsetAtDistance(distanceAlongCourse: number): number {
        let accumulatedLateralOffset = 0;

        for (const curveComponent of this.curveComponents) {
            const amplitude = curveComponent[0];
            const frequency = curveComponent[1];
            const phaseRadians = curveComponent[2];
            accumulatedLateralOffset +=
                amplitude * sine(frequency * distanceAlongCourse + phaseRadians);
        }

        return accumulatedLateralOffset;
    }

    /** Returns the first derivative of the centerline offset with respect to course distance. */
    centerlineSlopeAtDistance(distanceAlongCourse: number): number {
        let accumulatedSlope = 0;

        for (const curveComponent of this.curveComponents) {
            const amplitude = curveComponent[0];
            const frequency = curveComponent[1];
            const phaseRadians = curveComponent[2];
            accumulatedSlope +=
                amplitude * frequency * cosine(frequency * distanceAlongCourse + phaseRadians);
        }

        return accumulatedSlope;
    }

    /** Returns the signed second derivative used by the ship's curve-drift response. */
    centerlineCurvatureAtDistance(distanceAlongCourse: number): number {
        let accumulatedCurvature = 0;

        for (const curveComponent of this.curveComponents) {
            const amplitude = curveComponent[0];
            const frequency = curveComponent[1];
            const phaseRadians = curveComponent[2];
            accumulatedCurvature -=
                amplitude *
                frequency *
                frequency *
                sine(frequency * distanceAlongCourse + phaseRadians);
        }

        return accumulatedCurvature;
    }
}

function deriveCourseSeed(courseIndex: number): number {
    return (courseIndex + 1) * COURSE_INDEX_SEED_MULTIPLIER;
}

function createShip(rivalIndex: number, paintColor: number): Ship {
    return {
        distanceAlongCourse: rivalIndex < 0 ? 0 : 5 + floorToInteger(rivalIndex / 2) * 6,
        lateralPosition: rivalIndex < 0 ? 0 : rivalStartingLateralPositions[rivalIndex],
        forwardSpeed: 0,
        lateralVelocity: 0,
        rollAngleRadians: 0,
        verticalPosition: 0,
        pitchAngleRadians: 0,
        jumpStartDistance: -200,
        paintColor,
        boostDuration: 0,
        rivalIndex,
    };
}

/** Evaluates a parabolic jump from course distance, independent of frame timing. */
function updateShipFlight(ship: Ship): void {
    const normalizedJumpProgress = clampToRange(
        (ship.distanceAlongCourse - ship.jumpStartDistance) / JUMP_DISTANCE,
    );
    ship.verticalPosition =
        4 * JUMP_APEX_HEIGHT * normalizedJumpProgress * (1 - normalizedJumpProgress);
    ship.pitchAngleRadians =
        normalizedJumpProgress > 0 && normalizedJumpProgress < 1
            ? 0.26 * (1 - normalizedJumpProgress * 2)
            : 0;
}

class Race {
    course: Course;
    isTimeTrial: boolean;
    isEndlessRun: boolean;
    remainingShields: number;
    score: number;
    warpDuration: number;
    gatesPassed: number;
    bonusPoints: number;
    ship: Ship;
    rivalShips: Ship[];
    replaySamples: number[] | null;
    ghostShip: Ship | null;
    recordedSamples: number[];
    elapsedTime: number;
    boostCharge: number;
    boostDuration: number;
    gateHits: number;
    currentStreak: number;
    bestStreak: number;
    flashDuration: number;
    screenShake: number;
    impactDuration: number;
    finishingPosition: number;
    onEvent: (event: RaceEvent) => void;
    isFinished: boolean;
    nextGateIndex: number;
    distanceRemaining: number;
    draftStrength: number;
    highestSpeed: number;
    jumpCount: number;
    speedBoostKick: number;
    nextObstacleIndex: number;
    nextRampIndex: number;

    constructor(
        course: Course,
        isTimeTrial: boolean,
        paintColor: number,
        replaySamples: number[] | null,
        onEvent: (event: RaceEvent) => void,
    ) {
        this.course = course;
        this.isTimeTrial = isTimeTrial;
        this.isEndlessRun = course.endlessSectorIndex >= 0;
        this.remainingShields = 3;
        this.score = 0;
        this.warpDuration = 0;
        this.gatesPassed = 0;
        this.bonusPoints = 0;
        this.ship = createShip(-1, paintColor);
        this.rivalShips = [];

        if (!isTimeTrial && !this.isEndlessRun) {
            for (let rivalIndex = 0; rivalIndex < rivalPaintIndices.length; rivalIndex++) {
                const paintIndex = rivalPaintIndices[rivalIndex];
                this.rivalShips.push(createShip(rivalIndex, shipPaints[paintIndex].paintColor));
            }
        }

        this.replaySamples = replaySamples;
        this.ghostShip =
            isTimeTrial && replaySamples && replaySamples.length > 12
                ? createShip(6, 0xbbffff)
                : null;
        this.recordedSamples = [];
        this.elapsedTime = 0;
        this.boostCharge = 0;
        this.boostDuration = 0;
        this.gateHits = 0;
        this.currentStreak = 0;
        this.bestStreak = 0;
        this.flashDuration = 0;
        this.screenShake = 0;
        this.impactDuration = 0;
        this.finishingPosition = isTimeTrial || this.isEndlessRun ? 1 : 6;
        this.onEvent = onEvent;
        this.isFinished = false;
        this.nextGateIndex = 0;
        this.distanceRemaining = course.courseLength;
        this.draftStrength = 0;
        this.highestSpeed = 0;
        this.jumpCount = 0;
        this.speedBoostKick = 0;
        this.nextObstacleIndex = 0;
        this.nextRampIndex = 0;

        if (this.ghostShip) this.updateGhostShipFromReplay();
    }

    updateGhostShipFromReplay(): void {
        const replaySamples = this.replaySamples;
        const ghostShip = this.ghostShip;
        if (!replaySamples || !ghostShip) return;
        const availableReplaySamples: number[] = replaySamples;

        const samplePosition = this.elapsedTime * 10;
        const firstSampleOffset =
            minimum(floorToInteger(samplePosition), availableReplaySamples.length / 4 - 2) * 4;
        const interpolationAmount = clampToRange(samplePosition - firstSampleOffset / 4);

        // Replay samples are packed as distance, lateral position, height, and roll.
        function interpolateReplayComponent(componentOffset: number): number {
            return interpolateLinearly(
                availableReplaySamples[firstSampleOffset + componentOffset],
                availableReplaySamples[firstSampleOffset + componentOffset + 4],
                interpolationAmount,
            );
        }

        ghostShip.distanceAlongCourse = interpolateReplayComponent(0) * 0.1;
        ghostShip.lateralPosition = interpolateReplayComponent(1) * 0.01;
        ghostShip.verticalPosition = interpolateReplayComponent(2) * 0.01;
        ghostShip.rollAngleRadians = interpolateReplayComponent(3) * 0.01;
        ghostShip.forwardSpeed = 45;
    }

    applyCollisionImpact(collisionDirection: number): void {
        const playerShip = this.ship;
        if (this.impactDuration > 0) return;

        playerShip.forwardSpeed = maximum(17, playerShip.forwardSpeed * 0.58);
        this.currentStreak = 0;
        this.boostDuration = 0;
        this.speedBoostKick = 0;
        this.impactDuration = 0.69;
        this.screenShake = 1;
        playerShip.lateralVelocity = collisionDirection * 9;
        this.onEvent("hit");
    }

    updateRivalShip(rivalShip: Ship, deltaTimeSeconds: number): void {
        const course = this.course;
        const rivalIndex = rivalShip.rivalIndex;
        const courseDistanceBeforeUpdate = rivalShip.distanceAlongCourse;
        const elapsedTime = this.elapsedTime;
        const nextGateIndex = clampToRange(
            Math.ceil((courseDistanceBeforeUpdate - FIRST_GATE_DISTANCE) / course.gateSpacing),
            0,
            course.gates.length - 1,
        );
        const targetGate = course.gates[nextGateIndex];
        const previousGateLateralPosition =
            nextGateIndex > 0
                ? course.gates[nextGateIndex - 1].lateralPosition
                : rivalPreferredGatePositions[rivalIndex];
        const aerialApproachDistance = targetGate.isAerial ? AERIAL_GATE_APPROACH_DISTANCE : 0;
        const normalizedGateProgress = clampToRange(
            1 -
                (targetGate.distanceAlongCourse -
                    courseDistanceBeforeUpdate -
                    aerialApproachDistance) /
                    (course.gateSpacing - aerialApproachDistance),
        );
        const smoothedGateProgress =
            normalizedGateProgress * normalizedGateProgress * (3 - 2 * normalizedGateProgress);
        const targetLateralPosition =
            interpolateLinearly(
                previousGateLateralPosition,
                targetGate.lateralPosition,
                smoothedGateProgress,
            ) +
            (rivalIndex - 2) * 2.78 +
            sine(elapsedTime * 1.55 + 3 * rivalIndex) * 1.9;
        let targetForwardSpeed =
            44.5 +
            3.45 * course.courseIndex +
            1.86 * rivalIndex +
            sine(elapsedTime * 0.81 + rivalIndex) * 1.6 +
            sine(elapsedTime * 0.59 + rivalIndex) * 2.2;

        if (sine(elapsedTime * 1.2 + rivalIndex * 3.9) > 0.67 && elapsedTime > 4) {
            targetForwardSpeed += 7.5;
            rivalShip.boostDuration = 0.2;
        }

        rivalShip.boostDuration = maximum(0, rivalShip.boostDuration - deltaTimeSeconds);
        rivalShip.forwardSpeed +=
            clampToRange(
                (targetForwardSpeed - rivalShip.forwardSpeed) * 1.8,
                -13,
                19 + rivalIndex,
            ) * deltaTimeSeconds;
        rivalShip.lateralVelocity +=
            ((targetLateralPosition - rivalShip.lateralPosition) * 10 -
                rivalShip.lateralVelocity * 5.1) *
            deltaTimeSeconds;
        rivalShip.lateralPosition += rivalShip.lateralVelocity * deltaTimeSeconds;
        rivalShip.rollAngleRadians = clampToRange(-rivalShip.lateralVelocity * 0.03, -0.42, 0.42);
        rivalShip.distanceAlongCourse += rivalShip.forwardSpeed * deltaTimeSeconds;

        if (
            targetGate.isAerial &&
            courseDistanceBeforeUpdate <= targetGate.distanceAlongCourse - JUMP_DISTANCE * 0.5 &&
            rivalShip.distanceAlongCourse > targetGate.distanceAlongCourse - JUMP_DISTANCE * 0.5 &&
            absoluteValue(targetGate.lateralPosition - rivalShip.lateralPosition) < 6
        ) {
            rivalShip.jumpStartDistance = targetGate.distanceAlongCourse - JUMP_DISTANCE * 0.5;
        }

        updateShipFlight(rivalShip);
    }

    advanceSimulation(deltaTimeSeconds: number, steeringInput: number, shouldBoost: boolean): void {
        if (this.isFinished) return;

        const playerShip = this.ship;
        const course = this.course;
        this.elapsedTime += deltaTimeSeconds;
        this.warpDuration = maximum(0, this.warpDuration - deltaTimeSeconds);
        this.impactDuration = maximum(0, this.impactDuration - deltaTimeSeconds);
        this.screenShake *= exponential(-5 * deltaTimeSeconds);
        this.flashDuration *= exponential(-3.7 * deltaTimeSeconds);

        for (const rivalShip of this.rivalShips) {
            this.updateRivalShip(rivalShip, deltaTimeSeconds);
        }
        if (this.ghostShip) this.updateGhostShipFromReplay();

        let isDrafting = false;
        for (const rivalShip of this.rivalShips) {
            if (
                rivalShip.distanceAlongCourse > playerShip.distanceAlongCourse + 3 &&
                rivalShip.distanceAlongCourse < playerShip.distanceAlongCourse + 21 &&
                absoluteValue(rivalShip.lateralPosition - playerShip.lateralPosition) < 2.6 &&
                absoluteValue(rivalShip.verticalPosition - playerShip.verticalPosition) < 3
            ) {
                isDrafting = true;
                break;
            }
        }

        this.draftStrength = clampToRange(
            this.draftStrength + deltaTimeSeconds * (isDrafting ? 2 : -4),
        );
        if (isDrafting) this.boostCharge += deltaTimeSeconds * 27;
        this.boostDuration = maximum(0, this.boostDuration - deltaTimeSeconds);

        if (this.boostDuration === 0 && this.boostCharge >= 99.99 && shouldBoost) {
            this.boostDuration = 2.55;
            this.boostCharge = 0;
            this.onEvent("boost");
            this.flashDuration = 0.85;
        }

        playerShip.boostDuration = this.boostDuration;
        this.speedBoostKick = maximum(0, this.speedBoostKick - 3.8 * deltaTimeSeconds);

        const targetTopSpeed =
            44 +
            (this.isEndlessRun ? minimum(course.endlessSectorIndex * 2.1, 16) : 0) +
            minimum(this.currentStreak, 7) * 0.95 +
            this.speedBoostKick +
            (this.boostDuration > 0 ? 22 : 0) +
            this.draftStrength * 4 +
            (playerShip.verticalPosition > 0 ? 4 : 0);
        playerShip.forwardSpeed +=
            clampToRange(
                (targetTopSpeed - playerShip.forwardSpeed) * 2.6,
                -20,
                this.boostDuration > 0 ? 45 : 21,
            ) * deltaTimeSeconds;

        const distanceBeforeUpdate = playerShip.distanceAlongCourse;
        playerShip.distanceAlongCourse += playerShip.forwardSpeed * deltaTimeSeconds;
        const curvatureForce =
            course.centerlineCurvatureAtDistance(playerShip.distanceAlongCourse) *
            playerShip.forwardSpeed *
            playerShip.forwardSpeed *
            (0.19 + course.courseIndex * 0.036);
        const steeringResponseRate = steeringInput === 0 ? 9 : 6.1;
        playerShip.lateralVelocity +=
            (steeringInput * 18.9 * (playerShip.verticalPosition > 0 ? 0.84 : 1) -
                playerShip.lateralVelocity) *
                (1 - exponential(-steeringResponseRate * deltaTimeSeconds)) -
            curvatureForce * deltaTimeSeconds;
        playerShip.lateralPosition += playerShip.lateralVelocity * deltaTimeSeconds;
        playerShip.rollAngleRadians = interpolateLinearly(
            playerShip.rollAngleRadians,
            clampToRange(-playerShip.lateralVelocity * 0.022 - curvatureForce * 0.01, -0.53, 0.53),
            1 - exponential(-8 * deltaTimeSeconds),
        );

        if (absoluteValue(playerShip.lateralPosition) > 19.7) {
            const courseEdgeSide = Math.sign(playerShip.lateralPosition);
            playerShip.lateralPosition = courseEdgeSide * 19.55;
            if (playerShip.lateralVelocity * courseEdgeSide > 3.5) {
                this.applyCollisionImpact(-courseEdgeSide);
            }
            playerShip.lateralVelocity = -courseEdgeSide * 4;
        }

        const nextJumpRamp = course.jumpRamps[this.nextRampIndex];
        if (nextJumpRamp && playerShip.distanceAlongCourse >= nextJumpRamp.distanceAlongCourse) {
            this.nextRampIndex++;
            if (absoluteValue(nextJumpRamp.lateralPosition - playerShip.lateralPosition) < 6.4) {
                playerShip.jumpStartDistance = nextJumpRamp.distanceAlongCourse;
                this.jumpCount++;
                this.speedBoostKick = 11;
                this.onEvent("jump");
                this.boostCharge += 18;
            }
        }

        const verticalPositionBeforeFlight = playerShip.verticalPosition;
        updateShipFlight(playerShip);
        if (verticalPositionBeforeFlight > 0 && playerShip.verticalPosition === 0) {
            this.screenShake = 0.47;
            this.onEvent("land");
        }

        const targetGate = course.gates[this.nextGateIndex];
        if (targetGate && playerShip.distanceAlongCourse >= targetGate.distanceAlongCourse) {
            this.nextGateIndex++;
            const lateralDistanceFromGate = absoluteValue(
                playerShip.lateralPosition - targetGate.lateralPosition,
            );

            if (
                lateralDistanceFromGate <= MAXIMUM_GATE_LATERAL_ERROR &&
                absoluteValue(playerShip.verticalPosition + 1.1 - targetGate.centerHeight) <
                    MAXIMUM_GATE_VERTICAL_ERROR
            ) {
                const isPerfectGatePass = lateralDistanceFromGate < PERFECT_GATE_LATERAL_ERROR;
                this.gateHits++;
                this.currentStreak++;
                this.bestStreak = maximum(this.bestStreak, this.currentStreak);
                let chargeEarned = 37;
                let speedBoostKick = 6;
                let baseBonusPoints = 100;
                let gateEvent: RaceEvent = "gate";

                if (targetGate.isAerial) {
                    chargeEarned = 70;
                    speedBoostKick = 15;
                    baseBonusPoints = 200;
                    gateEvent = "air";
                } else if (isPerfectGatePass) {
                    chargeEarned = 53;
                    speedBoostKick = 9;
                    baseBonusPoints = 150;
                    gateEvent = "perfect";
                }

                this.boostCharge += chargeEarned;
                this.speedBoostKick = speedBoostKick;
                this.flashDuration = 0.6;
                const activeBoostMultiplier = this.boostDuration > 0 ? 2 : 1;
                this.bonusPoints = baseBonusPoints * activeBoostMultiplier;
                this.score += this.bonusPoints;
                this.onEvent(gateEvent);
            } else {
                this.currentStreak = 0;
                this.onEvent("miss");
                if (this.isEndlessRun && --this.remainingShields === 0) {
                    this.isFinished = true;
                }
            }
        }

        while (
            course.obstacles[this.nextObstacleIndex] &&
            playerShip.distanceAlongCourse >
                course.obstacles[this.nextObstacleIndex].distanceAlongCourse
        ) {
            const obstacle = course.obstacles[this.nextObstacleIndex++];
            if (
                playerShip.verticalPosition < MAXIMUM_OBSTACLE_VERTICAL_POSITION &&
                absoluteValue(playerShip.lateralPosition - obstacle.lateralPosition) <
                    MAXIMUM_OBSTACLE_LATERAL_ERROR
            ) {
                this.applyCollisionImpact(
                    playerShip.lateralPosition > obstacle.lateralPosition ? 1 : -1,
                );
            }
        }

        this.boostCharge = clampToRange(this.boostCharge, 0, 100);
        this.highestSpeed = maximum(this.highestSpeed, playerShip.forwardSpeed);

        let rivalsAheadCount = 0;
        for (const rivalShip of this.rivalShips) {
            if (rivalShip.distanceAlongCourse > playerShip.distanceAlongCourse) {
                rivalsAheadCount++;
            }
        }
        this.finishingPosition = 1 + rivalsAheadCount;
        this.distanceRemaining = course.courseLength - playerShip.distanceAlongCourse;

        if (this.isEndlessRun) {
            if (
                playerShip.distanceAlongCourse >
                    course.courseLength - ENDLESS_COURSE_WRAP_DISTANCE &&
                !this.isFinished
            ) {
                this.gatesPassed += course.gateCount;
                this.remainingShields = minimum(3, this.remainingShields + 1);
                this.course = new Course(
                    (course.courseIndex + 1) % 3,
                    course.endlessSectorIndex + 1,
                    (course.courseSeed + COURSE_SEED_STEP_PER_SECTOR) % UINT32_RANGE,
                );
                this.nextGateIndex = 0;
                this.nextObstacleIndex = 0;
                this.nextRampIndex = 0;
                this.warpDuration = 0.87;
                playerShip.jumpStartDistance = -200;
                playerShip.distanceAlongCourse = 0;
                playerShip.lateralPosition *= 0.16;
                playerShip.verticalPosition = 0;
                playerShip.lateralVelocity = 0;
                playerShip.rollAngleRadians = 0;
                this.onEvent("warp");
            }
            return;
        }

        if (this.distanceRemaining <= 0) {
            this.elapsedTime -=
                maximum(
                    0,
                    (playerShip.distanceAlongCourse - course.courseLength) /
                        (playerShip.distanceAlongCourse - distanceBeforeUpdate),
                ) * deltaTimeSeconds;
            playerShip.distanceAlongCourse = course.courseLength;
            this.isFinished = true;
        }

        if (this.recordedSamples.length / 4 <= this.elapsedTime * 10 || this.isFinished) {
            this.recordedSamples.push(
                roundToNearestInteger(playerShip.distanceAlongCourse * 10),
                roundToNearestInteger(playerShip.lateralPosition * 100),
                roundToNearestInteger(playerShip.verticalPosition * 100),
                roundToNearestInteger(playerShip.rollAngleRadians * 100),
            );
        }
    }
}

export {
    calculateWaterWaveHeight,
    Course,
    createSeededRandomGenerator,
    createShip,
    formatOrdinalRank,
    formatRaceTime,
    Race,
    rivalNames,
    shipPaints,
    courseDefinitions,
};
export type {
    CourseCurveComponent,
    CourseDefinition,
    CourseDifficulty,
    CourseMarker,
    CourseObstacle,
    Gate,
    JumpRamp,
    RaceEvent,
    Ship,
    ShipPaint,
};
