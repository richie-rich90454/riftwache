import assert from "node:assert/strict";
import { Course, Race, timeString } from "../src/race.ts";
import { abs, clamp, round } from "../src/math.ts";

async function run(): Promise<void> {
    for (let i = 0; i < 3; i++) {
        const course = new Course(i);

        for (let kind = 0; kind < 5; kind++) {
            const events: string[] = [];
            const race = new Race(course, false, 0, null, (event) => events.push(event));
            let control = 0;
            let boost = false;

            for (let tick = 0; tick < 30000 && !race.finished; tick++) {
                const boat = race.ship;
                const hoop = course.hoops[race.target];

                if (tick % 20 === 0 && kind > 0) {
                    const delta = (hoop?.x ?? 0) - boat.x - boat.dx * 0.125;
                    control =
                        kind >= 3
                            ? clamp(delta * 0.525, -1, 1)
                            : abs(delta) > 1.8
                              ? Math.sign(delta)
                              : 0;
                }

                boost = kind === 2 || kind === 4;
                race.tick(1 / 120, control, boost);

                if (!Number.isFinite(boat.z) || !Number.isFinite(boat.x) || abs(boat.x) > 20.1) {
                    throw new Error("Ship left the course bounds.");
                }
            }

            if (!race.finished) {
                throw new Error("Race could not finish.");
            }

            console.log(
                course.name,
                kind,
                timeString(race.time),
                race.place,
                race.hits,
                race.jumps,
                race.recordChain,
                events.filter((event) => event === "hit").length,
                `${round(race.topSpeed * 3.6)} km/h`,
            );

            if (kind === 0) {
                assert.ok(race.place > 1);
            }

            if (kind === 4) {
                assert.equal(race.place, 1);
                assert.equal(race.hits, course.gates);
                assert.equal(race.jumps, course.ramps.length);

                const ghost = new Race(course, true, 0, race.samples, () => {});

                for (let tick = 0; tick < 25000 && !ghost.finished; tick++) {
                    ghost.tick(1 / 120, 0, false);
                }

                assert.ok(abs(ghost.ghost!.z - course.length) < 0.2);
                assert.equal(ghost.finished, true);
            }
        }
    }

    for (let seed = 0; seed < 10; seed++) {
        const race = new Race(new Course(seed % 3, 0, seed * 7331), false, 0, null, () => {});

        for (let tick = 0; tick < 40000 && race.course.sector < 4 && !race.finished; tick++) {
            const hoop = race.course.hoops[race.target];
            const control = clamp(
                ((hoop?.x ?? 0) - race.ship.x - race.ship.dx * 0.14) * 0.5,
                -1,
                1,
            );

            race.tick(1 / 120, control, true);
            assert.ok(race.shields <= 3 && race.shields >= 0);
            assert.ok(abs(race.ship.x) <= 20 && Number.isFinite(race.score));
        }

        assert.ok(race.course.sector >= 1 && race.hits > 6);

        for (let tick = 0; tick < 50000 && !race.finished; tick++) {
            race.tick(1 / 120, 1, false);
        }

        assert.equal(race.shields, 0);
        assert.ok(race.finished);
    }

    console.log("All course, ghost and survival checks passed.");
}

void run().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
