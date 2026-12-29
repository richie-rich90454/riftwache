import assert from "node:assert/strict";
import { Course, formatRaceTime, Race } from "../src/race.ts";
import type { RaceEvent } from "../src/race.ts";
import { absoluteValue, clampToRange, roundToNearestInteger } from "../src/math.ts";

const COURSE_COUNT = 3;
const RACE_STRATEGY_COUNT = 5;
const TICKS_PER_SECOND = 120;
const SIMULATION_STEP_SECONDS = 1 / TICKS_PER_SECOND;
const MAXIMUM_RACE_TICKS = 30_000;
const MAXIMUM_GHOST_TICKS = 25_000;
const MAXIMUM_SURVIVAL_TICKS = 40_000;
const MAXIMUM_FINAL_RACE_TICKS = 50_000;
const STEERING_UPDATE_INTERVAL_TICKS = 20;
const RANDOM_COURSE_SEED_MULTIPLIER = 7_331;
const NO_STEERING_STRATEGY = 0;
const DEADZONE_STEERING_STRATEGY = 1;
const DEADZONE_STEERING_WITH_BOOST_STRATEGY = 2;
const SMOOTH_STEERING_STRATEGY = 3;
const SMOOTH_STEERING_WITH_BOOST_STRATEGY = 4;
const STEERING_LOOKAHEAD_SECONDS = 0.125;
const SURVIVAL_STEERING_LOOKAHEAD_SECONDS = 0.14;
const STEERING_DEADZONE_DISTANCE = 1.8;
const STEERING_GAIN = 0.525;
const SURVIVAL_STEERING_GAIN = 0.5;
const MAXIMUM_STEERING_INPUT = 1;
const MAXIMUM_SHIP_LATERAL_POSITION = 20.1;
const MAXIMUM_SURVIVAL_LATERAL_POSITION = 20;
const MINIMUM_SURVIVAL_SHIELDS = 0;
const MAXIMUM_SURVIVAL_SHIELDS = 3;
const MINIMUM_SURVIVAL_SECTOR = 1;
const MINIMUM_GHOST_FINISH_DISTANCE_ERROR = 0.2;
const REQUIRED_SURVIVAL_HIT_COUNT = 7;
const FINAL_SURVIVAL_SECTOR = 4;
const METERS_PER_SECOND_TO_KILOMETERS_PER_HOUR = 3.6;

function ignoreRaceEvent(_raceEvent: RaceEvent): void {}

function reportTestFailure(error: unknown): void {
    console.error(error);
    process.exitCode = 1;
}

async function runCourseRegressionChecks(): Promise<void> {
    for (let courseIndex = 0; courseIndex < COURSE_COUNT; courseIndex++) {
        const course = new Course(courseIndex);

        for (let strategyIndex = 0; strategyIndex < RACE_STRATEGY_COUNT; strategyIndex++) {
            let hitEventCount = 0;

            function countHitRaceEvent(raceEvent: RaceEvent): void {
                if (raceEvent === "hit") {
                    hitEventCount++;
                }
            }

            const race = new Race(course, false, 0, null, countHitRaceEvent);
            let steeringInput = 0;

            for (
                let simulationTick = 0;
                simulationTick < MAXIMUM_RACE_TICKS && !race.isFinished;
                simulationTick++
            ) {
                const ship = race.ship;
                const targetGate = course.gates[race.nextGateIndex];

                if (
                    simulationTick % STEERING_UPDATE_INTERVAL_TICKS === 0 &&
                    strategyIndex >= DEADZONE_STEERING_STRATEGY
                ) {
                    const lateralTargetOffset =
                        (targetGate?.lateralPosition ?? 0) -
                        ship.lateralPosition -
                        ship.lateralVelocity * STEERING_LOOKAHEAD_SECONDS;

                    if (strategyIndex >= SMOOTH_STEERING_STRATEGY) {
                        steeringInput = clampToRange(
                            lateralTargetOffset * STEERING_GAIN,
                            -MAXIMUM_STEERING_INPUT,
                            MAXIMUM_STEERING_INPUT,
                        );
                    } else if (absoluteValue(lateralTargetOffset) > STEERING_DEADZONE_DISTANCE) {
                        steeringInput = Math.sign(lateralTargetOffset);
                    } else {
                        steeringInput = 0;
                    }
                }

                const isBoosting =
                    strategyIndex === DEADZONE_STEERING_WITH_BOOST_STRATEGY ||
                    strategyIndex === SMOOTH_STEERING_WITH_BOOST_STRATEGY;
                race.advanceSimulation(SIMULATION_STEP_SECONDS, steeringInput, isBoosting);

                if (
                    !Number.isFinite(ship.distanceAlongCourse) ||
                    !Number.isFinite(ship.lateralPosition) ||
                    absoluteValue(ship.lateralPosition) > MAXIMUM_SHIP_LATERAL_POSITION
                ) {
                    throw new Error("Ship left the course bounds.");
                }
            }

            if (!race.isFinished) {
                throw new Error(
                    `Course ${course.courseName} did not finish with strategy ${strategyIndex} within ${MAXIMUM_RACE_TICKS} ticks.`,
                );
            }

            console.log(
                course.courseName,
                strategyIndex,
                formatRaceTime(race.elapsedTime),
                race.finishingPosition,
                race.gateHits,
                race.jumpCount,
                race.bestStreak,
                hitEventCount,
                `${roundToNearestInteger(race.highestSpeed * METERS_PER_SECOND_TO_KILOMETERS_PER_HOUR)} km/h`,
            );

            if (strategyIndex === NO_STEERING_STRATEGY) {
                assert.ok(
                    race.finishingPosition > 1,
                    "An unsteered race should not finish in first place.",
                );
            }

            if (strategyIndex === SMOOTH_STEERING_WITH_BOOST_STRATEGY) {
                assert.equal(
                    race.finishingPosition,
                    1,
                    "The assisted race should finish in first place.",
                );
                assert.equal(
                    race.gateHits,
                    course.gateCount,
                    "The assisted race should pass every course gate.",
                );
                assert.equal(
                    race.jumpCount,
                    course.jumpRamps.length,
                    "The assisted race should jump every course ramp.",
                );

                const ghostSimulation = new Race(
                    course,
                    true,
                    0,
                    race.recordedSamples,
                    ignoreRaceEvent,
                );

                for (
                    let replayTick = 0;
                    replayTick < MAXIMUM_GHOST_TICKS && !ghostSimulation.isFinished;
                    replayTick++
                ) {
                    ghostSimulation.advanceSimulation(SIMULATION_STEP_SECONDS, 0, false);
                }

                const replayedGhostShip = ghostSimulation.ghostShip;
                assert.ok(replayedGhostShip, "A recorded race should create a ghost ship.");
                assert.ok(
                    absoluteValue(replayedGhostShip.distanceAlongCourse - course.courseLength) <
                        MINIMUM_GHOST_FINISH_DISTANCE_ERROR,
                    "The replayed ghost ship should finish at the course endpoint.",
                );
                assert.equal(
                    ghostSimulation.isFinished,
                    true,
                    "The ghost replay should report that it finished.",
                );
            }
        }
    }

    for (let courseSeed = 0; courseSeed < 10; courseSeed++) {
        const survivalCourse = new Course(
            courseSeed % COURSE_COUNT,
            0,
            courseSeed * RANDOM_COURSE_SEED_MULTIPLIER,
        );
        const survivalRace = new Race(survivalCourse, false, 0, null, ignoreRaceEvent);

        for (
            let survivalTick = 0;
            survivalTick < MAXIMUM_SURVIVAL_TICKS &&
            survivalRace.course.endlessSectorIndex < FINAL_SURVIVAL_SECTOR &&
            !survivalRace.isFinished;
            survivalTick++
        ) {
            const targetGate = survivalRace.course.gates[survivalRace.nextGateIndex];
            const predictedLateralOffset =
                (targetGate?.lateralPosition ?? 0) -
                survivalRace.ship.lateralPosition -
                survivalRace.ship.lateralVelocity * SURVIVAL_STEERING_LOOKAHEAD_SECONDS;
            const steeringInput = clampToRange(
                predictedLateralOffset * SURVIVAL_STEERING_GAIN,
                -MAXIMUM_STEERING_INPUT,
                MAXIMUM_STEERING_INPUT,
            );

            survivalRace.advanceSimulation(SIMULATION_STEP_SECONDS, steeringInput, true);
            assert.ok(
                survivalRace.remainingShields <= MAXIMUM_SURVIVAL_SHIELDS &&
                    survivalRace.remainingShields >= MINIMUM_SURVIVAL_SHIELDS,
                `The survival race must keep shields between ${MINIMUM_SURVIVAL_SHIELDS} and ${MAXIMUM_SURVIVAL_SHIELDS}.`,
            );
            assert.ok(
                absoluteValue(survivalRace.ship.lateralPosition) <=
                    MAXIMUM_SURVIVAL_LATERAL_POSITION && Number.isFinite(survivalRace.score),
                "The survival ship must stay within the course and keep a finite score.",
            );
        }

        assert.ok(
            survivalRace.course.endlessSectorIndex >= MINIMUM_SURVIVAL_SECTOR &&
                survivalRace.gateHits >= REQUIRED_SURVIVAL_HIT_COUNT,
            `The survival race should reach sector ${MINIMUM_SURVIVAL_SECTOR} and record at least ${REQUIRED_SURVIVAL_HIT_COUNT} hits.`,
        );

        for (
            let finalRaceTick = 0;
            finalRaceTick < MAXIMUM_FINAL_RACE_TICKS && !survivalRace.isFinished;
            finalRaceTick++
        ) {
            survivalRace.advanceSimulation(SIMULATION_STEP_SECONDS, MAXIMUM_STEERING_INPUT, false);
        }

        assert.equal(
            survivalRace.remainingShields,
            MINIMUM_SURVIVAL_SHIELDS,
            "The final survival race should consume all shields.",
        );
        assert.ok(
            survivalRace.isFinished,
            "The final survival race should finish within the tick limit.",
        );
    }

    console.log("All course, ghost and survival checks passed.");
}

void runCourseRegressionChecks().catch(reportTestFailure);
