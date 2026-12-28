import {
    abs,
    atan2,
    clamp,
    cos,
    exp,
    floor,
    max,
    min,
    mix,
    PI,
    pow,
    round,
    sin,
    sqrt,
    TAU,
} from "./math.ts";

type CurvePart = [amplitude: number, frequency: number, phase: number];
type TrackDefinition = {
    name: string;
    length: number;
    level: string;
    gates: number;
    curve: CurvePart[];
    light: [number, number, number];
    mist: number;
    ocean: number;
    cap: number;
    cliff: number;
    trim: number;
    glow: number;
};
type Hoop = { z: number; x: number; air: boolean; h: number; index: number };
type Marker = { z: number; x: number };
type Ship = {
    z: number;
    x: number;
    v: number;
    dx: number;
    roll: number;
    y: number;
    tilt: number;
    jump: number;
    paint: number;
    burst: number;
    i: number;
};
type RaceEvent = "hit" | "boost" | "jump" | "land" | "air" | "perfect" | "gate" | "miss" | "warp";
type Paint = { name: string; color: number; unlock?: string; free?: boolean };

function randomSource(seed: number): () => number {
    let n = seed >>> 0;
    return function () {
        n = (1664525 * n + 1013904223) >>> 0;
        return n / 4294967296;
    };
}
const tracks: TrackDefinition[] = [
    {
        name: "Azure Reach",
        length: 3600,
        level: "Easy",
        gates: 25,
        curve: [
            [29, 0.0101, 0],
            [12, 0.016, 1.2],
            [6, 0.022, 3],
        ],
        light: [0.96, 1, 0.99],
        mist: 0xabdcf1,
        ocean: 0x006982,
        cap: 0x7baf35,
        cliff: 0x354f60,
        trim: 0xffbd20,
        glow: 0x14efff,
    },
    {
        name: "Ember Strait",
        length: 4400,
        level: "Medium",
        gates: 34,
        curve: [
            [45, 0.009, 1.4],
            [20, 0.016, 4.7],
            [6, 0.025, 5],
        ],
        light: [1, 0.79, 0.63],
        mist: 0xf6a287,
        ocean: 0x3a3d68,
        cap: 0xe49052,
        cliff: 0x80485a,
        trim: 0xff6e19,
        glow: 0x50fbfc,
    },
    {
        name: "Polar Rift",
        length: 5400,
        level: "Hard",
        gates: 45,
        curve: [
            [47, 0.01, 1.2],
            [15, 0.021, 2],
            [6, 0.027, 2.5],
        ],
        light: [0.54, 0.74, 1],
        mist: 0x6294dd,
        ocean: 0x032955,
        cap: 0xd5f7ff,
        cliff: 0x4079b2,
        trim: 0x884cf9,
        glow: 0x48f5ff,
    },
];
const paints: Paint[] = [
    { name: "Solar flare", color: 0xffb900, unlock: "", free: true },
    { name: "Fire coral", color: 0xff3535, unlock: "", free: true },
    { name: "Lagoon", color: 0x00eee1, unlock: "", free: true },
    { name: "Ultraviolet", color: 0xac55ff, unlock: "Finish a race or time trial." },
    { name: "Glacier", color: 0xe8f6ff, unlock: "Collect 15 gates in one run." },
    { name: "Sakura", color: 0xff5ca9, unlock: "Win a race against the fleet." },
];
const names = ["MAKO", "NOVA", "KAI", "LYNX", "VEX"];
const timeString = (n: number): string =>
    n > 0
        ? floor(n / 60) +
          ":" +
          String(floor(n % 60)).padStart(2, "0") +
          "." +
          String(floor(n * 100) % 100).padStart(2, "0")
        : "0:00.00";
const rankString = (n: number): string => n + ["th", "st", "nd", "rd", "th", "th", "th"][n];
const JUMP = 78,
    JHEIGHT = 8.7;
function wave(z: number, x: number, t: number): number {
    return 0.18 * sin(z * 0.2 + x * 0.06 + t * 1.1) + 0.09 * sin(z * 0.32 - x * 0.35 + t * 2.5);
}
class Course {
    id: number;
    sector: number;
    seed: number;
    name: string;
    length: number;
    level: string;
    gates: number;
    curve: CurvePart[];
    light: [number, number, number];
    mist: number;
    ocean: number;
    cap: number;
    cliff: number;
    trim: number;
    glow: number;
    hoops: Hoop[];
    blocks: Marker[];
    ramps: Marker[];
    interval: number;

    constructor(id: number, sector = -1, seed = 0) {
        Object.assign(this, tracks[id]);
        this.id = id;
        this.sector = sector;
        this.seed = seed;
        if (sector >= 0) {
            this.length = max(1330, 1650 - 45 * sector);
            this.gates = 12;
            this.curve = this.curve.map(
                ([a, f, p], i) =>
                    [
                        a * (1 + min(0.31, 0.029 * sector)),
                        f,
                        p + (seed % 996) * 0.035 + i * sector,
                    ] as CurvePart,
            );
        }
        const rand = randomSource(580 + pseudoSeed(id) + seed + max(0, sector) * 101);
        this.hoops = [];
        this.blocks = [];
        this.ramps = [];
        let lane = 0;
        const dz = (this.interval = (this.length - 245) / (this.gates - 1));
        for (let i = 0; i < this.gates; i++) {
            const air = i > 1 && (i % (6 - id) === 3 - (id % 2) || i === this.gates - 1);
            if (i > 0) {
                let shift =
                    (6 + rand() * (5 + 2 * id)) *
                    (lane > 4 ? -1 : lane < -4 ? 1 : rand() > 0.5 ? 1 : -1);
                lane = clamp(lane + shift, -12, 12);
                if (id === 0 && sector < 0 && abs(lane) < 5 && i % 3 !== 0)
                    lane = lane < 0 ? -6 : 6;
                if (air && abs(lane) < 4) lane = lane < 0 ? -5 : 5;
                if (id === 0 && sector < 0 && i > 3 && i % 4 === 3) lane = lane < 0 ? -10 : 10;
            }
            const z = 108 + i * dz;
            const hoop = { z, x: lane, air, h: air ? JHEIGHT + 1.1 : 1.35, index: i };
            this.hoops.push(hoop);
            if (air) this.ramps.push({ z: z - JUMP / 2, x: lane });
            if (!air && i >= 2 && (id > 0 || i % 3 !== 1)) {
                let prev = this.hoops[i - 1];
                let mid = (prev.x + lane) * 0.5;
                let side = rand() > 0.5 ? 1 : -1;
                let bx = clamp(mid + side * (5.8 + rand() * 3), -15.5, 15.5);
                this.blocks.push({ z: z - dz * 0.48, x: bx });
                if (id === 2 && i % 3 === 0)
                    this.blocks.push({ z: z - dz * 0.48, x: clamp(mid - side * 8, -16, 16) });
            }
        }
    }
    center(z: number): number {
        let s = 0;
        for (const [a, f, p] of this.curve) s += a * sin(f * z + p);
        return s;
    }
    slope(z: number): number {
        let s = 0;
        for (const [a, f, p] of this.curve) s += a * f * cos(f * z + p);
        return s;
    }
    bend(z: number): number {
        let s = 0;
        for (const [a, f, p] of this.curve) s -= a * f * f * sin(f * z + p);
        return s;
    }
}
function pseudoSeed(n: number): number {
    return (n + 1) * 1249;
}
function body(i: number, paint: number): Ship {
    return {
        z: i < 0 ? 0 : 5 + floor(i / 2) * 6,
        x: i < 0 ? 0 : [-5, 5, -9, 9, 0][i],
        v: 0,
        dx: 0,
        roll: 0,
        y: 0,
        tilt: 0,
        jump: -200,
        paint,
        burst: 0,
        i,
    };
}
function flight(b: Ship): void {
    const u = clamp((b.z - b.jump) / JUMP);
    b.y = 4 * JHEIGHT * u * (1 - u);
    b.tilt = u > 0 && u < 1 ? 0.26 * (1 - u * 2) : 0;
}
class Race {
    course: Course;
    trial: boolean;
    endless: boolean;
    shields: number;
    score: number;
    warp: number;
    passed: number;
    bonus: number;
    ship: Ship;
    rivals: Ship[];
    replay: number[] | null;
    ghost: Ship | null;
    samples: number[];
    time: number;
    charge: number;
    turbo: number;
    hits: number;
    combo: number;
    recordChain: number;
    flash: number;
    shake: number;
    impact: number;
    place: number;
    event: (event: RaceEvent) => void;
    finished: boolean;
    target: number;
    distanceLeft: number;
    draft: number;
    topSpeed: number;
    jumps: number;
    speedKick: number;
    nextBlock: number;
    nextRamp: number;

    constructor(
        course: Course,
        trial: boolean,
        paint: number,
        replay: number[] | null,
        fx: (event: RaceEvent) => void,
    ) {
        this.course = course;
        this.trial = trial;
        this.endless = course.sector >= 0;
        this.shields = 3;
        this.score = 0;
        this.warp = 0;
        this.passed = 0;
        this.bonus = 0;
        this.ship = body(-1, paint);
        this.rivals =
            trial || this.endless
                ? []
                : Array.from({ length: 5 }, (_, i) => body(i, paints[[1, 3, 2, 5, 4][i]].color));
        this.replay = replay;
        this.ghost = trial && replay && replay.length > 12 ? body(6, 0xbbffff) : null;
        this.samples = [];
        this.time = 0;
        this.charge = 0;
        this.turbo = 0;
        this.hits = 0;
        this.combo = 0;
        this.recordChain = 0;
        this.flash = 0;
        this.shake = 0;
        this.impact = 0;
        this.place = trial || this.endless ? 1 : 6;
        this.event = fx;
        this.finished = false;
        this.target = 0;
        this.distanceLeft = course.length;
        this.draft = 0;
        this.topSpeed = 0;
        this.jumps = 0;
        this.speedKick = 0;
        this.nextBlock = 0;
        this.nextRamp = 0;
        if (this.ghost) this.playGhost();
    }
    playGhost() {
        const a = this.replay,
            h = this.ghost;
        let at = this.time * 10;
        let j = min(floor(at), a.length / 4 - 2) * 4,
            d = clamp(at - j / 4);
        const val = (i: number) => mix(a[j + i], a[j + i + 4], d);
        h.z = val(0) * 0.1;
        h.x = val(1) * 0.01;
        h.y = val(2) * 0.01;
        h.roll = val(3) * 0.01;
        h.v = 45;
    }
    bonk(side: number): void {
        let b = this.ship;
        if (this.impact > 0) return;
        b.v = max(17, b.v * 0.58);
        this.combo = 0;
        this.turbo = 0;
        this.speedKick = 0;
        this.impact = 0.69;
        this.shake = 1;
        b.dx = side * 9;
        this.event("hit");
    }
    ai(b: Ship, dt: number): void {
        let c = this.course,
            i = b.i,
            z = b.z,
            t = this.time;
        let n = clamp(Math.ceil((z - 108) / c.interval), 0, c.hoops.length - 1);
        let g = c.hoops[n],
            from = n ? c.hoops[n - 1].x : [-4, 6, -10, 10, 1][i];
        let u = clamp(1 - (g.z - z - (g.air ? 34 : 0)) / (c.interval - (g.air ? 34 : 0)));
        let target =
            mix(from, g.x, u * u * (3 - 2 * u)) + (i - 2) * 2.78 + sin(t * 1.55 + 3 * i) * 1.9;
        let speed =
            44.5 + 3.45 * c.id + 1.86 * i + sin(t * 0.81 + i) * 1.6 + sin(t * 0.59 + i) * 2.2;
        if (sin(t * 1.2 + i * 3.9) > 0.67 && t > 4) {
            speed += 7.5;
            b.burst = 0.2;
        }
        b.burst = max(0, b.burst - dt);
        b.v += clamp((speed - b.v) * 1.8, -13, 19 + i) * dt;
        b.dx += ((target - b.x) * 10 - b.dx * 5.1) * dt;
        b.x += b.dx * dt;
        b.roll = clamp(-b.dx * 0.03, -0.42, 0.42);
        b.z += b.v * dt;
        if (g.air && z <= g.z - JUMP * 0.5 && b.z > g.z - JUMP * 0.5 && abs(g.x - b.x) < 6)
            b.jump = g.z - JUMP * 0.5;
        flight(b);
    }
    tick(dt: number, input: number, boost: boolean): void {
        if (this.finished) return;
        const b = this.ship,
            c = this.course;
        this.time += dt;
        this.warp = max(0, this.warp - dt);
        this.impact = max(0, this.impact - dt);
        this.shake *= exp(-5 * dt);
        this.flash *= exp(-3.7 * dt);
        for (let other of this.rivals) this.ai(other, dt);
        if (this.ghost) this.playGhost();
        const drafting = this.rivals.some(
            (o) => o.z > b.z + 3 && o.z < b.z + 21 && abs(o.x - b.x) < 2.6 && abs(o.y - b.y) < 3,
        );
        this.draft = clamp(this.draft + dt * (drafting ? 2 : -4));
        if (drafting) this.charge += dt * 27;
        this.turbo = max(0, this.turbo - dt);
        if (this.turbo === 0 && this.charge >= 99.99 && boost) {
            this.turbo = 2.55;
            this.charge = 0;
            this.event("boost");
            this.flash = 0.85;
        }
        b.burst = this.turbo;
        this.speedKick = max(0, this.speedKick - 3.8 * dt);
        let top =
            44 +
            (this.endless ? min(c.sector * 2.1, 16) : 0) +
            min(this.combo, 7) * 0.95 +
            this.speedKick +
            (this.turbo > 0 ? 22 : 0) +
            this.draft * 4 +
            (b.y > 0 ? 4 : 0);
        b.v += clamp((top - b.v) * 2.6, -20, this.turbo > 0 ? 45 : 21) * dt;
        const before = b.z;
        b.z += b.v * dt;
        const push = c.bend(b.z) * b.v * b.v * (0.19 + c.id * 0.036);
        const response = input === 0 ? 9 : 6.1;
        b.dx +=
            (input * 18.9 * (b.y > 0 ? 0.84 : 1) - b.dx) * (1 - exp(-response * dt)) - push * dt;
        b.x += b.dx * dt;
        b.roll = mix(b.roll, clamp(-b.dx * 0.022 - push * 0.01, -0.53, 0.53), 1 - exp(-8 * dt));
        if (abs(b.x) > 19.7) {
            const side = Math.sign(b.x);
            b.x = side * 19.55;
            if (b.dx * side > 3.5) this.bonk(-side);
            b.dx = -side * 4;
        }
        let ramp = c.ramps[this.nextRamp];
        if (ramp && b.z >= ramp.z) {
            this.nextRamp++;
            if (abs(ramp.x - b.x) < 6.4) {
                b.jump = ramp.z;
                this.jumps++;
                this.speedKick = 11;
                this.event("jump");
                this.charge += 18;
            }
        }
        let was = b.y;
        flight(b);
        if (was > 0 && b.y === 0) {
            this.shake = 0.47;
            this.event("land");
        }
        let g = c.hoops[this.target];
        if (g && b.z >= g.z) {
            ++this.target;
            const delta = abs(b.x - g.x);
            if (delta <= 7.25 && abs(b.y + 1.1 - g.h) < 4.2) {
                let perfect = delta < 2.85;
                ++this.hits;
                ++this.combo;
                this.recordChain = max(this.recordChain, this.combo);
                this.charge += g.air ? 70 : perfect ? 53 : 37;
                this.speedKick = g.air ? 15 : perfect ? 9 : 6;
                this.flash = 0.6;
                this.bonus = (g.air ? 200 : perfect ? 150 : 100) * (this.turbo > 0 ? 2 : 1);
                this.score += this.bonus;
                this.event(g.air ? "air" : perfect ? "perfect" : "gate");
            } else {
                this.combo = 0;
                this.event("miss");
                if (this.endless && --this.shields === 0) this.finished = true;
            }
        }
        while (c.blocks[this.nextBlock] && b.z > c.blocks[this.nextBlock].z) {
            let block = c.blocks[this.nextBlock++];
            if (b.y < 2.4 && abs(b.x - block.x) < 3.65) this.bonk(b.x > block.x ? 1 : -1);
        }
        this.charge = clamp(this.charge, 0, 100);
        this.topSpeed = max(this.topSpeed, b.v);
        this.place = 1 + this.rivals.filter((o) => o.z > b.z).length;
        this.distanceLeft = c.length - b.z;
        if (this.endless) {
            if (b.z > c.length - 75 && !this.finished) {
                this.passed += c.gates;
                this.shields = min(3, this.shields + 1);
                this.course = new Course(
                    (c.id + 1) % 3,
                    c.sector + 1,
                    (c.seed + 178709) % 4294967296,
                );
                this.target = 0;
                this.nextBlock = 0;
                this.nextRamp = 0;
                this.warp = 0.87;
                b.jump = -200;
                b.z = 0;
                b.x *= 0.16;
                b.y = 0;
                b.dx = 0;
                b.roll = 0;
                this.event("warp");
            }
            return;
        }
        if (this.distanceLeft <= 0) {
            this.time -= max(0, (b.z - c.length) / (b.z - before)) * dt;
            b.z = c.length;
            this.finished = true;
        }
        if (this.samples.length / 4 <= this.time * 10 || this.finished)
            this.samples.push(
                round(b.z * 10),
                round(b.x * 100),
                round(b.y * 100),
                round(b.roll * 100),
            );
    }
}

export { Course, Race, body, names, paints, randomSource, rankString, timeString, tracks, wave };
export type { Hoop, Marker, RaceEvent, Ship, TrackDefinition };
