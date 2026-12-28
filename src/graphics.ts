import { Course, randomSource, tracks, wave } from "./race.ts";
import type { Race, Ship } from "./race.ts";
import { abs, atan2, clamp, cos, floor, max, min, mix, PI, round, sin, sqrt, TAU } from "./math.ts";

// All model geometry is authored in metres. The track runs along positive Z.
type Vec3 = [number, number, number];
type Mesh = { v: WebGLVertexArrayObject | null; b: WebGLBuffer | null; count: number };
type Program = { program: WebGLProgram | null; [uniform: string]: any };
export type RenderItem = {
    o: Ship;
    x: number;
    y: number;
    z: number;
    yaw: number;
    roll: number;
    size: number;
};

const rgb = (k: number): Vec3 => [((k >> 16) & 255) / 255, ((k >> 8) & 255) / 255, (k & 255) / 255];
const tint = (k: number, f: number): Vec3 => rgb(k).map((v) => min(1, v * f)) as Vec3;
const vecSub = (a: number[], b: number[]): number[] => a.map((x, i) => x - b[i]);
const cross = (a: number[], b: number[]): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];
function normal(a: number[], b: number[], c: number[]): Vec3 {
    let k = cross(vecSub(b, a), vecSub(c, a));
    let l = Math.hypot(...k) || 1;
    return k.map((v) => v / l) as Vec3;
}
const steel = 0xc0d1dd,
    black = 0x102032,
    coal = 0x273749,
    white = 0xf5fbff,
    cyan = 0x21ecff;
class Model {
    v: number[] = [];

    constructor() {
        this.v = [];
    }
    tri(a: number[], b: number[], c: number[], color: number | number[], m = 0): void {
        let n = normal(a, b, c),
            col = Array.isArray(color) ? color : rgb(color);
        this.v.push(...a, ...n, ...col, m, ...b, ...n, ...col, m, ...c, ...n, ...col, m);
    }
    quad(
        a: number[],
        b: number[],
        c: number[],
        d: number[],
        color: number | number[],
        m = 0,
    ): void {
        this.tri(a, b, c, color, m);
        this.tri(c, d, a, color, m);
    }
    box(
        x: number,
        y: number,
        z: number,
        w: number,
        h: number,
        l: number,
        color: number | number[],
        m = 0,
    ): void {
        const X = x + w * 0.5,
            Y = y + h * 0.5,
            Z = z + l * 0.5;
        x -= w * 0.5;
        y -= h * 0.5;
        z -= l * 0.5;
        const a = [x, y, z],
            b = [X, y, z],
            c = [X, Y, z],
            d = [x, Y, z],
            e = [x, y, Z],
            f = [X, y, Z],
            g = [X, Y, Z],
            h0 = [x, Y, Z];
        this.quad(a, d, c, b, color, m);
        this.quad(e, f, g, h0, color, m);
        this.quad(a, e, h0, d, color, m);
        this.quad(b, c, g, f, color, m);
        this.quad(d, h0, g, c, color, m);
        this.quad(a, b, f, e, color, m);
    }
    // Layered bevelled sections, running aft to bow.
    hull(cx: number, sections: number[][], palette: (number | number[])[], m = 0): void {
        let last;
        for (const [z, w, y, b, t] of sections) {
            let ring = [
                [w * 0.7, t],
                [w, t * 0.55],
                [w, -b * 0.55],
                [w * 0.7, -b],
                [-w * 0.7, -b],
                [-w, -b * 0.55],
                [-w, t * 0.55],
                [-w * 0.7, t],
            ].map(([x, h]) => [cx + x, y + h, z]);
            if (last) {
                for (let j = 0; j < 8; j++) {
                    let c = palette[[1, 2, 3, 3, 3, 2, 1, 0][j]] ?? palette[0],
                        n = (j + 1) % 8;
                    this.quad(last[j], ring[j], ring[n], last[n], c, m);
                }
            } else
                for (let j = 1; j < 7; j++)
                    this.tri(ring[0], ring[j], ring[j + 1], palette[2] ?? palette[0], m);
            last = ring;
        }
        for (let j = 1; j < 7; j++) this.tri(last[0], last[j + 1], last[j], palette[0], m);
    }
    band(
        x: number,
        y: number,
        z: number,
        r: number,
        R: number,
        z1: number,
        z2: number,
        angle: number,
        end: number,
        steps: number,
        c: number | number[],
        m = 0,
    ): void {
        const point = (a: number, r0: number, v: number) => [
            x + r0 * cos(a),
            y + r0 * sin(a),
            z + v,
        ];
        for (let j = 0; j < steps; j++) {
            let a = mix(angle, end, j / steps),
                b = mix(angle, end, (j + 1) / steps);
            const u = point(a, r, z1),
                v = point(b, r, z1),
                w = point(b, R, z1),
                t = point(a, R, z1);
            const U = point(a, r, z2),
                V = point(b, r, z2),
                W = point(b, R, z2),
                T = point(a, R, z2);
            this.quad(u, v, w, t, c, m);
            this.quad(U, T, W, V, c, m);
            this.quad(u, U, V, v, c, m);
            this.quad(t, w, W, T, c, m);
            if (!j) this.quad(u, t, T, U, c, m);
            if (j === steps - 1) this.quad(v, V, W, w, c, m);
        }
    }
}
function skimmer(paint: number, simple = false): Model {
    const q = new Model();
    const gold = paint,
        shade = tint(gold, 0.68),
        light = tint(gold, 1.21);
    q.hull(
        0,
        [
            [-2, 0.48, 0.08, 0.24, 0.3],
            [-1.45, 1.08, 0.08, 0.36, 0.4],
            [0.35, 1.04, 0.09, 0.38, 0.46],
            [1.5, 0.7, 0.1, 0.34, 0.31],
            [3.43, 0.034, 0.24, 0.06, 0.06],
        ],
        [gold, light, shade, black],
    );
    q.hull(
        0,
        [
            [-2.08, 0.3, 0.21, 0.31, 0.16],
            [-1.15, 0.41, 0.23, 0.24, 0.27],
            [0.1, 0.4, 0.37, 0.1, 0.2],
            [1.35, 0.17, 0.34, 0.1, 0.15],
        ],
        [black, coal, black, black],
    );
    // Faceted smoked canopy and recess around its seal.
    for (let k = 0; k < 2; k++)
        q.hull(
            0,
            [
                [-0.52, 0.39 - k * 0.05, 0.55, 0.04, 0.02],
                [-0.09, 0.55 - k * 0.06, 0.51, 0.06, k ? 0.36 : 0.14],
                [0.64, 0.52 - k * 0.06, 0.52, 0.06, k ? 0.38 : 0.13],
                [1.23, 0.4 - k * 0.05, 0.45, 0.07, k ? 0.27 : 0.12],
                [1.98, 0.075, 0.379, 0.028, 0.018],
            ],
            [k ? 0x1c4364 : steel, k ? 0x346389 : coal, black, black],
            k ? 3 : 0,
        );
    for (const side of [-1, 1]) {
        const s = side;
        const p = (x: number, h: number, z: number) => [s * x, h, z];
        let a = p(0.73, 0.22, 1.15),
            b = p(2.94, 0.08, -1.56),
            c = p(3, 0.14, -2.04),
            d = p(1.01, 0.26, -1.8);
        q.quad(a, b, c, d, gold);
        q.quad(d, c, p(2.98, 0.02, -2.04), p(0.97, 0.08, -1.83), black);
        q.quad(a, b, p(2.94, -0.03, -1.56), p(0.74, 0.12, 1.15), light);
        q.tri(p(1, 0.16, -1.9), p(2.98, 0.01, -2.04), p(0.8, -0.12, 1.1), shade);
        for (let j = 0; j < 2; j++) {
            const tx = 1.63 + 0.21 * j,
                tz = 1.15 - (tx - 0.73) * 1.226,
                dz = -1.8 - (tx - 1.01) * 0.12;
            q.quad(
                p(tx, 0.257 - (tx - 1) * 0.054, dz),
                p(tx + 0.125, 0.25 - (tx - 1) * 0.054, dz - 0.017),
                p(tx + 0.052, 0.24 - 0.064 * (tx - 0.73), tz - 0.068),
                p(tx - 0.08, 0.244 - 0.064 * (tx - 0.73), tz + 0.094),
                white,
                1,
            );
        }
        q.quad(
            p(1.32, 0.245, -1.66),
            p(2.98, 0.129, -1.901),
            p(2.98, 0.159, -2.042),
            p(1.31, 0.285, -1.84),
            black,
        );
        // Raked stabilizer.
        const A = p(2.86, 0.08, -1.5),
            B = p(3.17, 0.92, -1.86),
            C = p(3.22, 0.945, -2.32),
            D = p(2.99, 0.13, -2.055);
        q.quad(A, B, C, D, gold);
        q.quad(D, C, p(3.16, 0.945, -2.32), p(2.92, 0.13, -2.055), light);
        q.quad(
            p(2.94, 0.205, -1.65),
            p(3.155, 0.837, -1.906),
            p(3.18, 0.855, -2.244),
            p(2.982, 0.215, -1.99),
            coal,
        );
        q.quad(
            p(3.1, 0.69, -1.83),
            p(3.13, 0.76, -1.88),
            p(3.16, 0.781, -2.21),
            p(3.14, 0.71, -2.17),
            white,
        );
        q.box(s * 2.92, 0.128, -2.054, 0.115, 0.058, 0.032, s === 1 ? 0x27ffea : 0xff3e20, 1);
        // Twin turbines, concentric nozzle housing and vanes.
        q.hull(
            0.86 * s,
            [
                [-2.12, 0.64, 0, 0.35, 0.41],
                [-1.71, 0.74, 0, 0.45, 0.51],
                [-0.83, 0.76, 0.015, 0.46, 0.5],
                [0.47, 0.53, 0.056, 0.41, 0.32],
                [1.35, 0.19, 0.18, 0.24, 0.1],
            ],
            [coal, steel, black, black],
        );
        q.hull(
            0.86 * s,
            [
                [-1.93, 0.42, 0.407, 0.1, 0.055],
                [-1.61, 0.548, 0.444, 0.13, 0.08],
                [-0.64, 0.58, 0.48, 0.095, 0.114],
                [0.54, 0.36, 0.4, 0.12, 0.112],
                [1.72, 0.095, 0.31, 0.14, 0.07],
            ],
            [gold, light, shade, black],
        );
        q.hull(
            0.86 * s,
            [
                [-2.39, 0.53, 0.04, 0.33, 0.32],
                [-2.17, 0.581, 0.043, 0.36, 0.35],
                [-2.095, 0.57, 0.04, 0.33, 0.31],
            ],
            [0x4c6881, steel, black, coal],
        );
        q.hull(
            0.86 * s,
            [
                [-2.405, 0.423, 0.04, 0.207, 0.207],
                [-2.39, 0.425, 0.04, 0.21, 0.21],
            ],
            [cyan, cyan, cyan, cyan],
            1,
        );
        q.hull(
            0.86 * s,
            [
                [-2.418, 0.368, 0.04, 0.147, 0.147],
                [-2.41, 0.37, 0.04, 0.15, 0.15],
            ],
            [white, white, white, white],
            1,
        );
        q.quad(
            p(1.37, -0.17, -1.67),
            p(1.18, -0.63, -1.13),
            p(1.22, -0.77, -0.13),
            p(1.35, -0.12, 0.35),
            black,
        );
        if (!simple) {
            q.box(s * 0.87, 0.552, -1.17, 0.56, 0.016, 0.69, black);
            for (let k = 0; k < 5; k++)
                q.box(s * 0.87, 0.573, -1.414 + k * 0.127, 0.501, 0.038, 0.044, 0x617589);
            for (let k = 0; k < 4; k++)
                q.box(s * 0.86, 0.41, -2.32 + k * 0.057, 0.66, 0.052, 0.026, coal);
            for (let k = 0; k < 3; k++)
                q.box(0.86 * s + (k - 1) * 0.17, 0.04, -2.424, 0.022, 0.28, 0.015, 0x1383a2, 1);
            q.quad(
                p(1.41, 0.449, -1.59),
                p(1.57, 0.39, -1.23),
                p(1.59, 0.38, -1.41),
                p(1.45, 0.427, -1.77),
                0xff4733,
                1,
            );
            q.box(s * 0.198, 0.461, -1.404, 0.032, 0.049, 0.53, gold);
            q.box(s * 0.1, 0.297, -2.09, 0.13, 0.04, 0.03, 0xff4823, 1);
        }
    }
    for (let i = 0; i < 6; i++)
        q.box(0, 0.478 + i * 0.01, -1.35 + i * 0.12, 0.35, 0.028, 0.064, coal);
    return q;
}
function gateModel(air: boolean): Model {
    let q = new Model(),
        r = 7.35;
    let color = air ? 0xffdb19 : 0x2afaff;
    let a0 = air ? 0 : -0.26,
        total = air ? TAU : PI + 0.52,
        parts = air ? 20 : 12;
    q.band(0, 0, 0, r, r + 0.91, -0.33, 0.41, a0, a0 + total, parts * 3, black);
    for (let j = 0; j < parts; j++) {
        let a = a0 + (total * j) / parts,
            b = a + total / parts;
        q.band(
            0,
            0,
            0,
            r + 0.4,
            r + 1.02,
            -0.45,
            0.5,
            a + 0.006,
            b - 0.006,
            2,
            j % 3 === 0 ? coal : white,
        );
        q.band(0, 0, 0, r - 0.05, r + 0.27, -0.48, 0.45, a + 0.008, b - 0.008, 2, color, 1);
        if (j % 3 === 0)
            q.band(0, 0, 0, r + 0.73, r + 0.89, -0.48, -0.46, a + 0.042, b - 0.042, 1, color, 1);
    }
    if (!air)
        for (let side of [-1, 1]) {
            q.box(side * 7.89, -0.45, 0, 1.45, 3, 2, coal);
            q.box(side * 7.89, 0.75, 0, 1.55, 0.3, 2.05, color, 1);
            q.box(side * 7.89, -1, 0, 1.89, 0.26, 2.38, color, 1);
        }
    for (let s of [-1, 1])
        for (let i = 0; i < 3; i++) {
            let x = 6.61 * s,
                y = i * 0.76 - 0.1;
            if (air) y -= 0.75;
            q.tri([x, y - 0.31, -0.44], [x, y + 0.31, -0.44], [x - s * 0.51, y, -0.44], color, 1);
        }
    return q;
}
function barrier() {
    let q = new Model();
    q.box(0, 1, 0, 5.8, 2.4, 1.3, black);
    q.box(0, 2.26, 0, 5.6, 0.22, 1.2, 0xff472f, 1);
    for (let j = -2; j <= 2; j++)
        q.quad(
            [j - 1, 0.28, -0.66],
            [j - 0.36, 0.28, -0.66],
            [j + 0.8, 1.98, -0.66],
            [j + 0.16, 1.98, -0.66],
            0xff3020,
            1,
        );
    for (let s of [-1, 1]) {
        q.box(s * 2.76, 1.46, 0, 0.55, 3.2, 1.52, coal);
        q.box(s * 2.76, 2.72, 0, 0.62, 0.78, 1.56, 0xff281a, 1);
    }
    return q;
}
function launchPad() {
    let q = new Model();
    const p = (x: number, z: number, top = 0.04) => [x, 0.08 + (z + 13) * 0.068 + top, z];
    q.quad(p(-6.25, -13, 0), p(6.25, -13, 0), p(6.25, 1, 0), p(-6.25, 1, 0), 0x232830);
    for (let s of [-1, 1]) {
        q.quad(p(5.53 * s, -13), p(6.25 * s, -13), p(6.25 * s, 1), p(5.53 * s, 1), 0xffbb09, 1);
        for (let i = 0; i < 3; i++) {
            let z = -12 + i * 4.07;
            q.quad(
                p(0, z + 2.34),
                p(0, z + 3.82),
                p(s * 4.91, z + 1.5),
                p(s * 4.91, z),
                0xffe728,
                1,
            );
        }
    }
    return q;
}
function portal() {
    let q = new Model();
    for (let j = 0; j < 6; j++)
        q.band(
            0,
            0,
            0,
            22 + j,
            22.5 + j,
            -j * 2,
            -j * 2 + 0.4,
            0,
            PI,
            40,
            j % 2 === 0 ? 0x52ffff : 0xac61ff,
            1,
        );
    return q;
}
function finishLine() {
    let q = new Model();
    for (let s of [-1, 1]) {
        q.box(20 * s, 7, 0, 1.4, 16, 2, black);
        q.box(20 * s, 7, -1, 0.38, 16, 0.1, white, 1);
    }
    q.box(0, 14, 0, 42, 4, 2, 0xffdc18);
    for (let i = -20; i < 20; i++)
        for (let j = 0; j < 3; j++)
            q.box(i + 0.5, 13 + j, -1.1, 1, 1, 0.12, (i + j) % 2 === 0 ? black : white, 1);
    for (let i = -20; i < 20; i++)
        for (let j = 0; j < 4; j++)
            q.box(i + 0.5, 0.11, j - 2, 1, 0.09, 1, (i + j) % 2 === 0 ? black : white, 1);
    return q;
}
function cliffs(
    q: Model,
    x: number,
    z: number,
    r: number,
    height: number,
    type: Course,
    rand: () => number,
): void {
    let m = 10;
    let last,
        angle = rand() * TAU;
    let crags = Array.from({ length: m }, () => [0.76 + rand() * 0.38, 0.87 + rand() * 0.21]);
    const forms =
        type.id === 2
            ? [
                  [-0.05, 1],
                  [0.12, 0.91],
                  [0.64, 0.62],
                  [0.86, 0.45],
                  [0.97, 0.22],
                  [1, 0.05],
              ]
            : [
                  [-0.07, 1.15],
                  [0.07, 1],
                  [0.33, 0.86],
                  [0.73, 0.79],
                  [0.92, 0.83],
                  [0.965, 0.74],
                  [1, 0.55],
              ];
    let ax = (rand() - 0.5) * r * 0.6,
        az = (rand() - 0.5) * r * 0.7;
    for (let [y, w] of forms) {
        let next = crags.map(([rr, hh], j) => {
            let a = angle + (j * TAU) / m,
                k = (rr + rand() * 0.128) * w * r;
            return [x + cos(a) * k + ax * y, height * y * hh, z + sin(a) * k + az * y];
        });
        if (last)
            for (let i = 0; i < m; i++) {
                let k = (i + 1) % m,
                    upper = y > 0.96;
                let col = tint(upper ? type.cap : type.cliff, 0.87 + rand() * 0.29);
                q.quad(last[i], next[i], next[k], last[k], col, upper ? 5 : 4);
            }
        last = next;
    }
    for (let j = 0; j < m; j++)
        q.tri(last[j], last[(j + 1) % m], [x + ax, height, z + az], type.cap, 5);
}
function tower(q: Model, x: number, z: number, h: number, style: Course, rand: () => number): void {
    let k = h / 25;
    q.box(x, h * 0.38, z, 5 * k, h * 0.89, 5 * k, coal);
    q.box(x + k * 0.6, h * 0.51, z, 3.2 * k, h * 1.02, 3.2 * k, steel);
    for (let side of [-1, 1]) {
        q.box(x + side * k * 1.9, h * 0.44, z - k * 2.54, k * 0.68, h * 0.89, 0.4 * k, white);
        q.box(
            x + side * k * 1.9,
            h * 0.69,
            z - k * 2.81,
            k * 0.44,
            h * 0.22,
            0.15 * k,
            style.trim,
            1,
        );
    }
    for (let i = 0; i < 6; i++)
        q.box(
            x,
            h * (0.43 + i * 0.068),
            z - 2.56 * k,
            k * 2.63,
            0.34 * k,
            0.23 * k,
            i % 2 === 0 ? style.glow : steel,
            1,
        );
    q.box(x, h * 1.09, z, 0.25 * k, h * 0.2, 0.29 * k, black);
    q.box(x, h * 1.19, z, 0.48 * k, 0.48 * k, 0.48 * k, 0xff493a, 1);
}
function chunkGeometry(c: Course, start: number): Model {
    const q = new Model(),
        rand = randomSource(9721 + start * 3471 + c.id);
    for (let s of [-1, 1]) {
        for (let d = 0; d < 180; d += 9) {
            let z = start + d,
                x = c.center(z) + 21.5 * s,
                X = c.center(z + 8) + 21.5 * s;
            q.quad(
                [x, 0.16, z],
                [X, 0.16, z + 8],
                [X + s * 0.31, 0.16, z + 8],
                [x + s * 0.31, 0.16, z],
                c.glow,
                1,
            );
            if (d % 27 === 0) {
                q.box(x, 0, z, 1.23, 1.55, 1.23, black);
                q.box(x, 0.71, z, 1.25, 0.19, 1.25, cyan, 1);
                q.box(x, 1.27, z, 0.36, 1.03, 0.36, white);
                q.box(x, 1.89, z, 0.39, 0.32, 0.39, c.trim, 1);
            }
        }
        for (let d = 0; d < 180; d += 60) {
            let z = start + d + rand() * 26,
                r = 7 + rand() * 19,
                x = c.center(z) + s * (32 + r * 1.4 + rand() * 22);
            let height = 14 + rand() * 60;
            if (rand() > 0.29) {
                cliffs(q, x, z, r, height, c, rand);
                for (let n = 0; n < 4; n++) {
                    let rr = r * (0.16 + rand() * 0.29);
                    cliffs(
                        q,
                        x - s * r * (0.42 + rand() * 0.63),
                        z + (rand() - 0.5) * r * 1.7,
                        rr,
                        height * (0.2 + rand() * 0.63),
                        c,
                        rand,
                    );
                }
                if (rand() > 0.74) tower(q, x, z, height * 1.44, c, rand);
                else if (c.id === 0 && height > 25) {
                    let xx = x - r * 0.82 * s;
                    for (let k = 0; k < 3; k++)
                        q.quad(
                            [xx - 0.9 * s, k ? 2 : 0, z + k * 1.24],
                            [xx - 0.9 * s, 0, z + k * 1.24 + 1.2],
                            [xx + s * 2, height * 0.88, z + k * 1.24 + 0.6],
                            [xx + s * 2, height * 0.88, z + k * 1.24],
                            0xa9eafa,
                            6,
                        );
                }
            } else tower(q, x - s * r, z, height, c, rand);
            for (let n = 0; n < 3; n++)
                cliffs(
                    q,
                    x + s * (rand() * 86 + 32),
                    z + (rand() - 0.5) * 92,
                    rand() * 27 + 8,
                    rand() * 106 + 26,
                    c,
                    rand,
                );
        }
        let zp = start + 27 + (s === 1 ? 54 : 0),
            xp = c.center(zp) + s * 23.6;
        q.box(xp, 4, zp, 0.23, 9, 0.24, coal);
        q.box(xp, 0.15, zp, 1.9, 1.94, 1.94, coal);
        q.quad([xp, 8.5, zp], [xp + 3.2 * s, 8.5, zp], [xp + 2 * s, 2, zp], [xp, 2, zp], c.trim, 1);
        for (let n = 0; n < 3; n++) {
            let h = 4.84 + n * 1.03;
            q.quad(
                [xp + 0.2 * s, h, zp - 0.04],
                [xp + 1.89 * s, h + 0.65, zp - 0.04],
                [xp + 1.89 * s, h + 1, zp - 0.04],
                [xp + 0.2 * s, h + 0.35, zp - 0.04],
                black,
            );
        }
        for (let i = 0; i < 12; i++) {
            let z = start + rand() * 180,
                x = c.center(z) + s * (26 + rand() * 17),
                r = rand() * 2.6;
            q.tri([x - r, -0.3, z - r], [x + r, -0.3, z - r], [x, r * 1.3, z], c.cliff, 4);
            q.tri([x + r, -0.3, z - r], [x - r, -0.3, z + r], [x, r * 1.3, z], c.cliff, 4);
        }
    }
    if (start >= 0 && start % 540 === 180) {
        let z = start + 80,
            x = c.center(z);
        for (let j = 0; j < 3; j++) {
            q.band(x, 0, z + j * 11, 39, 42, -2, 2, 0, PI, 36, coal);
            q.band(x, 0, z + j * 11, 38.8, 39.35, -2.06, 2.1, 0, PI, 36, c.glow, 1);
            for (let i = 0; i < 18; i++)
                q.band(
                    x,
                    0,
                    z + j * 11,
                    39.9,
                    42.3,
                    -2.24,
                    2.31,
                    (PI * i) / 18 + 0.01,
                    (PI * (i + 1)) / 18 - 0.01,
                    2,
                    i % 4 ? steel : c.trim,
                );
        }
    }
    return q;
}
function buildSpraySeed(): number[][] {
    let rand = randomSource(1024);
    return Array.from({ length: 290 }, (_, i) => [
        i % 2 === 0 ? 1 : -1,
        rand(),
        rand(),
        rand(),
        rand(),
    ]);
}
const spraySeed = buildSpraySeed();
const meshVS = `#version 300 es
precision highp float;
layout(location=0)in vec3 point;
layout(location=1)in vec3 normal;
layout(location=2)in vec3 albedo;
layout(location=3)in float mat;
uniform vec3 eye,offset,rot;
uniform vec4 lens;
uniform vec2 view;
uniform float reflection,scale;
out vec3 tint,N,P;
out float depth;
flat out float surface;
vec3 rotate3(vec3 v){
 float r=rot.z,p=rot.x,a=rot.y;
 v.xy=mat2(cos(r),sin(r),-sin(r),cos(r))*v.xy;
 v.yz=mat2(cos(p),-sin(p),sin(p),cos(p))*v.yz;
 v.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*v.xz;
 return v;
}
void main(){
 vec3 p=rotate3(point*scale)+offset;
 P=p;N=rotate3(normal);tint=albedo;surface=mat;
 p.y*=reflection;
 p-=eye;
 float d=dot(p.xz,view);
 float x=p.x*view.y-p.z*view.x;
 gl_Position=vec4(x*lens.x+lens.w*d,p.y*lens.y+lens.z*d,d*1.00025-.32,d);
 depth=d;
}`;
const meshFS = `#version 300 es
precision highp float;
in vec3 tint,N,P;
in float depth;
flat in float surface;
uniform vec3 eye,mist,light;
uniform sampler2D noiseMap;
uniform float time,studio,ghost,reflection;
out vec4 frag;
float noise(vec2 p){return texture(noiseMap,p*.00390625).r;}
void main(){
 if(P.y<-.03&&studio<.5)discard;
 vec3 v=normalize(eye-P),n=normalize(N);
 if(dot(v,n)<0.)n=-n;
 vec3 sun=normalize(vec3(.64,.82,.29));
 float nl=max(0.,dot(n,sun));
 float rim=pow(max(0.,1.-abs(dot(n,v))),3.);
 vec3 h=normalize(sun+v);
 float spec=pow(max(0.,dot(h,n)),28.);
 vec3 c=tint;
 if(surface<.5){
  c*=vec3(.31,.36,.47)+light*(.21+.48*nl)+n.y*.15;
  c+=rim*.17+spec*.51+pow(max(0.,dot(h,n)),110.)*.6;
 }else if(surface<1.5)c=tint*1.16+vec3(.017);
 else if(surface<3.5){
  vec3 rn=reflect(-v,n);
  float m=noise(rn.xy*13.);
  c=mix(vec3(.01,.041,.103),vec3(.27,.54,.86),smoothstep(.15,1.,rn.y));
  c+=m*.09+smoothstep(.77,.82,m)*.21+rim*.6+spec*1.4;
 }else if(surface<5.5){
  vec2 u=vec2(P.x+P.z*.76,P.y*.71);
  float b=noise(u*.25)*.4+noise(u*vec2(1.5,.32))*.28+noise(u*vec2(4.,1.1))*.22+noise(u*12.)*.10;
  c*=.4+b*1.14;
  c*=vec3(.24,.38,.52)+light*(.19+nl*.76)+n.y*.099;
  c+=step(.64,b)*.074;
  c=mix(vec3(.72,.94,1.),c,smoothstep(-.09,.54+noise(u)*.16,P.y));
 }else{
  float b=noise(P.xy*vec2(3.,.31)+vec2(.2,time*6.));
  c*=.8+.2*b;
 }
 float fog=1.-exp(-.00195*max(0.,depth-17.)-.0000080*depth*depth);
 fog=max(fog,smoothstep(340.,525.,depth));
 if(ghost>.5){c=vec3(.2,.99,1.)+rim*.44;if(mod(gl_FragCoord.y,4.)<1.)discard;}
 frag=vec4(mix(c,mist,fog),ghost>.5?.4:1.);
}`;
const oceanVS = `#version 300 es
out vec2 uv;
void main(){
 uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 gl_Position=vec4(uv*2.-1.,.9999,1.);
}`;
const oceanFS = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 frag;
uniform sampler2D sky,mirror,noiseMap;
uniform vec3 eye,mist,water,light,ship;
uniform vec4 lens;
uniform vec2 view;
uniform float time,level;
vec2 noise2(vec2 v){return texture(noiseMap,v/256.).rg-.5;}
vec3 clouds(vec2 q){
 float wide=clamp(lens.y/lens.x*0.335/(1.-lens.z),.134,.50);
 float u=clamp(.5+(q.x-lens.w)*wide+view.x*(.50-wide)*.45,.002,.998);
 float t=clamp(1.-(q.y-lens.z)/max(.1,1.-lens.z),0.,1.);
 float upper=level<.5?1.:(level<1.5?419.:837.);
 float horizon=level<.5?382.:(level<1.5?784.:1199.);
 return texture(sky,vec2(u,mix(upper+2.,horizon,t)/1254.)).rgb;
}
void main(){
 vec2 q=uv*2.-1.;
 vec2 ray=(q-lens.wz)/lens.xy;
 if(ray.y>=-.00002){frag=vec4(clouds(q),1.);return;}
 float d=-eye.y/ray.y;
 vec2 horiz=vec2(view.y*ray.x+view.x,view.y-view.x*ray.x);
 vec2 p=eye.xz+d*horiz;
 vec2 u=p*vec2(.48,1.31);
 vec2 a=noise2(u*.33+vec2(time*.11,-time*.29));
 vec2 b=noise2(u*1.5+vec2(-time*.31,time*.82));
 vec2 c=noise2(u*5.1+vec2(time*.68,-time*1.7));
 vec2 e=noise2(u*13.5+vec2(.43,time*3.));
 vec2 slope=(a*.52+b*.46+c*.29+e*.18);
 float farFade=1.-smoothstep(36.,300.,d);
 slope*=.69+.31*farFade;
 vec3 n=normalize(vec3(slope.x*.71,1.,slope.y));
 vec3 v=normalize(vec3(-horiz.x,-ray.y,-horiz.y));
 float f=pow(1.-max(0.,dot(n,v)),3.3);
 float sw=texture(noiseMap,p*.00026).b;
 vec3 base=water*(.68+sw*.48+.24*a.x)+light*vec3(.0,.1,.078)*farFade;
 vec3 refl=clouds(vec2(q.x+slope.x*.18,2.*lens.z-q.y+slope.y*.52));
 vec2 ref=clamp(uv+vec2(.021,.048)*slope,vec2(.002),vec2(.998));
 vec4 m=texture(mirror,ref);
 refl=mix(refl,m.rgb,m.a);
 vec3 color=mix(base,refl,.125+.63*f);
 color+=vec3(.03,.17,.16)*light*max(0.,-slope.y+abs(slope.x)*.43);
 vec3 sun=normalize(vec3(level>.5?-.41:.66,level>.5?.21:.6,1.));
 vec3 h=normalize(v+sun);
 float spec=max(0.,dot(n,h));
 float focus=pow(spec,148.)+.39*pow(spec,18.);
 color+=light*(level>1.5?.32:1.)*focus;
 color+=smoothstep(.31,.61,c.x+b.y*.45+e.x*.28)*vec3(.16,.24,.23)*farFade;
 vec2 diff=p-ship.xz;
 color*=1.-.6*exp(-dot(diff,diff)*.21)*exp(-ship.y*.23);
 color=mix(color,mist,smoothstep(125.,710.,d)*.88);
 frag=vec4(color,1.);
}`;
const atlas = new Image();
atlas.src = new URL("./assets/horizons.webp", import.meta.url).href;
const hangarCourse = new Course(0);
function buildProgram(g: WebGL2RenderingContext, vs: string, fs: string): Program {
    const pr = g.createProgram();
    const shaders: [number, string][] = [
        [g.VERTEX_SHADER, vs],
        [g.FRAGMENT_SHADER, fs],
    ];
    for (let [type, code] of shaders) {
        let shader = g.createShader(type);
        g.shaderSource(shader, code);
        g.compileShader(shader);
        if (!g.getShaderParameter(shader, g.COMPILE_STATUS))
            throw new Error(g.getShaderInfoLog(shader));
        g.attachShader(pr, shader);
        g.deleteShader(shader);
    }
    g.linkProgram(pr);
    if (!g.getProgramParameter(pr, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(pr));
    let u: Program = { program: pr };
    for (let j = 0; j < g.getProgramParameter(pr, g.ACTIVE_UNIFORMS); j++) {
        let name = g.getActiveUniform(pr, j).name;
        u[name] = g.getUniformLocation(pr, name);
    }
    return u;
}
class Renderer {
    canvas: HTMLCanvasElement;
    studio: boolean;
    meshes: Map<string, Mesh>;
    chunks: Map<number, Mesh>;
    scale: number;
    gl!: WebGL2RenderingContext;
    main!: Program;
    ocean!: Program;
    noise: WebGLTexture | null = null;
    sky: WebGLTexture | null = null;
    fb: WebGLFramebuffer | null = null;
    tex: WebGLTexture | null = null;
    dep: WebGLRenderbuffer | null = null;
    loaded = false;
    w = 0;
    h = 0;
    rw = 0;
    rh = 0;
    course!: Course;
    time = 0;
    eye: Vec3 = [0, 0, 0];
    s = 0;
    c = 1;
    lens: [number, number, number, number] = [0, 0, 0, 0];
    race!: Race;
    renderShips: RenderItem[] = [];

    constructor(canvas: HTMLCanvasElement, studio = false) {
        this.canvas = canvas;
        this.studio = studio;
        this.meshes = new Map();
        this.chunks = new Map();
        this.scale = 1;
        const g = (this.gl = canvas.getContext("webgl2", {
            antialias: true,
            alpha: studio,
            powerPreference: "high-performance",
            premultipliedAlpha: false,
        }));
        if (!g) throw new Error("WebGL unavailable");
        this.main = buildProgram(g, meshVS, meshFS);
        this.ocean = buildProgram(g, oceanVS, oceanFS);
        this.noise = g.createTexture();
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, this.noise);
        let a = new Uint8Array(256 * 256 * 4),
            r = randomSource(112);
        for (let j = 0; j < a.length; j++) a[j] = r() * 256;
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 256, 256, 0, g.RGBA, g.UNSIGNED_BYTE, a);
        g.generateMipmap(g.TEXTURE_2D);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR);
        this.sky = g.createTexture();
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, this.sky);
        g.texImage2D(
            g.TEXTURE_2D,
            0,
            g.RGBA,
            1,
            1,
            0,
            g.RGBA,
            g.UNSIGNED_BYTE,
            new Uint8Array([86, 178, 237, 255]),
        );
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
        this.fb = g.createFramebuffer();
        this.tex = g.createTexture();
        this.dep = g.createRenderbuffer();
        this.loadSky();
    }
    loadSky() {
        const g = this.gl;
        if (!atlas.complete || !atlas.naturalWidth || this.loaded) return;
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, this.sky);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, atlas);
        this.loaded = true;
    }
    bind(model: Model): Mesh {
        const g = this.gl,
            v = g.createVertexArray(),
            b = g.createBuffer();
        g.bindVertexArray(v);
        g.bindBuffer(g.ARRAY_BUFFER, b);
        g.bufferData(g.ARRAY_BUFFER, new Float32Array(model.v), g.STATIC_DRAW);
        for (let i = 0; i < 4; i++) {
            g.enableVertexAttribArray(i);
            g.vertexAttribPointer(i, i === 3 ? 1 : 3, g.FLOAT, false, 40, i * 12);
        }
        g.bindVertexArray(null);
        return { v, b, count: model.v.length / 10 };
    }
    release(model: Mesh): void {
        this.gl.deleteBuffer(model.b);
        this.gl.deleteVertexArray(model.v);
    }
    asset(key: string, make: () => Model): Mesh {
        if (!this.meshes.has(key)) this.meshes.set(key, this.bind(make()));
        return this.meshes.get(key)!;
    }
    resize() {
        const g = this.gl,
            cv = this.canvas;
        let dim =
            min(
                devicePixelRatio || 1,
                this.studio ? 2 : 1.65,
                sqrt(2450000 / (cv.clientWidth * cv.clientHeight)),
            ) * this.scale;
        let w = max(2, round(cv.clientWidth * dim)),
            h = max(2, round(cv.clientHeight * dim));
        if (w !== this.w || h !== this.h) {
            this.w = cv.width = w;
            this.h = cv.height = h;
            this.rw = round(w * 0.48);
            this.rh = round(h * 0.48);
            g.bindFramebuffer(g.FRAMEBUFFER, this.fb);
            g.activeTexture(g.TEXTURE2);
            g.bindTexture(g.TEXTURE_2D, this.tex);
            g.texImage2D(
                g.TEXTURE_2D,
                0,
                g.RGBA,
                this.rw,
                this.rh,
                0,
                g.RGBA,
                g.UNSIGNED_BYTE,
                null,
            );
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
            g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
            g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, this.tex, 0);
            g.bindRenderbuffer(g.RENDERBUFFER, this.dep);
            g.renderbufferStorage(g.RENDERBUFFER, g.DEPTH_COMPONENT16, this.rw, this.rh);
            g.framebufferRenderbuffer(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.RENDERBUFFER, this.dep);
            g.bindFramebuffer(g.FRAMEBUFFER, null);
        }
    }
    common(prog: Program): void {
        let g = this.gl;
        g.useProgram(prog.program);
        g.uniform3fv(prog.eye, this.eye);
        g.uniform2f(prog.view, this.s, this.c);
        g.uniform4fv(prog.lens, this.lens);
        g.uniform3fv(prog.mist, rgb(this.course.mist));
        g.uniform3fv(prog.light, this.course.light);
        g.uniform1i(prog.noiseMap, 0);
        g.uniform1f(prog.time, this.time);
    }
    draw(mesh: Mesh, x = 0, y = 0, z = 0, a = 0, b = 0, c = 0, size = 1): void {
        let g = this.gl,
            u = this.main;
        g.uniform3f(u.offset, x, y, z);
        g.uniform3f(u.rot, b, a, c);
        g.uniform1f(u.scale, size);
        g.bindVertexArray(mesh.v);
        g.drawArrays(g.TRIANGLES, 0, mesh.count);
    }
    shipModel(color: number, simple = false): Mesh {
        return this.asset(color + (simple ? "ai" : "me"), () => skimmer(color, simple));
    }
    displayShip(color: number, angle: number, t: number): void {
        this.resize();
        let g = this.gl;
        this.course = hangarCourse;
        this.time = t;
        this.eye = [0, 3.4, -8.6];
        this.s = 0;
        this.c = 1;
        const fy = min(1.73, (this.w / this.h) * 1.07);
        this.lens = [(fy * 2 * this.h) / this.w, fy * 2, 0.91 * fy, 0];
        g.viewport(0, 0, this.w, this.h);
        g.enable(g.DEPTH_TEST);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
        this.common(this.main);
        g.uniform1f(this.main.studio, 1);
        g.uniform1f(this.main.reflection, 1);
        this.draw(this.shipModel(color), 0, 0, 0, angle, 0.035, sin(t) * 0.035);
    }
    prepare(c: Course, z: number): void {
        if (this.course !== c) {
            for (let q of this.chunks.values()) this.release(q);
            this.chunks.clear();
            this.course = c;
        }
        let base = floor((z - 40) / 180) * 180;
        for (let [key, v] of this.chunks)
            if (key < base || key > base + 720) {
                this.release(v);
                this.chunks.delete(key);
            }
        for (let k = 0; k <= 720; k += 180)
            if (!this.chunks.has(base + k))
                this.chunks.set(base + k, this.bind(chunkGeometry(c, base + k)));
    }
    world(mirror: boolean): void {
        const gl = this.gl,
            r = this.race,
            b = r.ship,
            c = this.course;
        this.common(this.main);
        gl.uniform1f(this.main.reflection, mirror ? -1 : 1);
        gl.uniform1f(this.main.ghost, 0);
        gl.enable(gl.DEPTH_TEST);
        for (const [key, mesh] of this.chunks)
            if (key < b.z + (mirror ? 210 : 490)) this.draw(mesh);
        let place = (o: { x: number; z: number }, m: Mesh, y = 0) =>
            this.draw(m, c.center(o.z) + o.x, y, o.z, Math.atan(c.slope(o.z)) * 0.72);
        let visible = (o: { z: number }) => o.z > b.z - 14 && o.z < b.z + (mirror ? 140 : 390);
        for (let o of c.hoops)
            if (visible(o))
                place(
                    o,
                    this.asset(o.air ? "air" : "sea", () => gateModel(o.air)),
                    o.h,
                );
        for (let o of c.ramps) if (visible(o)) place(o, this.asset("pad", launchPad));
        for (let o of c.blocks)
            if (visible(o))
                place(o, this.asset("block", barrier), 0.1 + sin(this.time * 4 + o.z) * 0.1);
        if (r.endless && b.z > c.length - 240)
            place({ z: c.length - 74, x: 0 }, this.asset("portal", portal), 0);
        if (!r.endless && b.z > c.length - 420)
            place({ z: c.length, x: 0 }, this.asset("flag", finishLine));
        if (mirror) return;
        for (let item of this.renderShips) {
            let { o, x, y, z, yaw, roll, size } = item;
            if (o === r.ghost) {
                gl.uniform1f(this.main.ghost, 1);
                gl.enable(gl.BLEND);
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                gl.depthMask(false);
            }
            this.draw(this.shipModel(o.paint, o !== b), x, y, z, yaw, o.tilt, roll, size);
            if (o === r.ghost) {
                gl.depthMask(true);
                gl.disable(gl.BLEND);
                gl.uniform1f(this.main.ghost, 0);
            }
        }
        gl.bindVertexArray(null);
    }
    project(
        x: number,
        y: number,
        z: number,
        w: number,
        h: number,
    ): [number, number, number, number] | null {
        x -= this.eye[0];
        z -= this.eye[2];
        y -= this.eye[1];
        let d = x * this.s + z * this.c;
        if (d < 0.15) return null;
        let u = (this.lens[1] * h * 0.5) / d;
        return [
            (1 + this.lens[3]) * w * 0.5 + (x * this.c - z * this.s) * u,
            (1 - this.lens[2]) * h * 0.5 - y * u,
            u,
            d,
        ];
    }
    render(r: Race, t: number, staging: number, steady: boolean): void {
        this.resize();
        this.loadSky();
        this.race = r;
        this.time = t;
        const b = r.ship,
            c = r.course,
            g = this.gl;
        this.prepare(c, b.z);
        const sizeRatio = this.w / this.h;
        let boost = clamp(b.v / 69),
            x = c.center(b.z) + b.x;
        let yaw = Math.atan2(c.center(b.z + 32) - c.center(b.z) - b.x * 0.53, 32);
        this.s = sin(yaw);
        this.c = cos(yaw);
        const bounce = wave(b.z, b.x, t),
            shake = steady ? 0 : r.shake;
        let baseDist = 10.85 + clamp(1.45 - sizeRatio) * 2.1 + staging * 2.1;
        let side = clamp(b.dx * 0.072 + b.x * 0.045, -1.65, 1.65) * min(sizeRatio, 1);
        this.eye = [
            x - this.s * baseDist - this.c * side + shake * 0.14 * sin(t * 95),
            4.59 + staging * 1.05 + b.y * 0.8 + bounce * 0.54 + sin(t * 83) * shake * 0.16,
            b.z - this.c * baseDist + this.s * side,
        ];
        let fy = min(0.958 - 0.076 * boost, 1.03 * sizeRatio);
        this.lens = [
            (2 * fy) / sizeRatio,
            fy * 2,
            0.206 + staging * 0.07 + b.y * 0.0035 - clamp(1 - sizeRatio) * 0.31,
            0,
        ];
        this.renderShips = [];
        for (let o of [...r.rivals, b, r.ghost]) {
            if (!o || o.z < b.z - 5 || o.z > b.z + 260) continue;
            let sx = c.center(o.z) + o.x,
                sy = 1.03 + o.y + wave(o.z, o.x, t);
            let yaw0 = Math.atan(c.slope(o.z)) + 0.017 * o.dx;
            let size = o === b ? 1 : 0.79;
            if (o !== b && o.z < b.z + 4 && abs(o.x - b.x) < 4.75 && abs(o.y - b.y) < 2.5) continue;
            this.renderShips.push({ x: sx, y: sy, z: o.z, o, yaw: yaw0, roll: o.roll, size });
        }
        g.bindFramebuffer(g.FRAMEBUFFER, this.fb);
        g.viewport(0, 0, this.rw, this.rh);
        g.clearColor(0, 0, 0, 0);
        g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
        this.world(true);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.viewport(0, 0, this.w, this.h);
        g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
        g.disable(g.DEPTH_TEST);
        let u = this.ocean;
        this.common(u);
        g.uniform1i(u.sky, 1);
        g.uniform1i(u.mirror, 2);
        g.uniform3fv(u.water, rgb(c.ocean));
        g.uniform3f(u.ship, x, b.y, b.z);
        g.uniform1f(u.level, c.id);
        g.bindVertexArray(null);
        g.drawArrays(g.TRIANGLES, 0, 3);
        this.world(false);
    }
}

export { Renderer, atlas, rgb, skimmer, spraySeed };
