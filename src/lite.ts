import { body, randomSource, tracks, wave } from "./race.ts";
import type { Race, Ship } from "./race.ts";
import { abs, atan2, clamp, cos, floor, max, min, PI, round, sin, TAU } from "./math.ts";
import { atlas, rgb, skimmer } from "./graphics.ts";
import type { RenderItem } from "./graphics.ts";

// Canvas path for devices that cannot create a hardware-accelerated context.
// The same hull vertices, course geometry and race simulation drive both views.
function ink(color: number | number[], gain = 1): string {
    let col = Array.isArray(color) ? color : rgb(color);
    return "rgb(" + col.map((v) => round(min(255, v * gain * 255))).join(",") + ")";
}
class Lite {
    canvas: HTMLCanvasElement;
    g: CanvasRenderingContext2D;
    models: Map<string, ReturnType<typeof skimmer>>;
    scale: number;
    w = 0;
    h = 0;
    dim = 0;
    s = 0;
    c = 1;
    f = 0;
    oy = 0;
    x = 0;
    y = 0;
    z = 0;
    race!: Race;
    renderShips: RenderItem[] = [];

    constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        this.g = canvas.getContext("2d")!;
        this.models = new Map();
        this.scale = 1;
    }
    size() {
        let w = this.canvas.clientWidth,
            h = this.canvas.clientHeight;
        let dim = clamp(devicePixelRatio, 1, 1.4) * this.scale;
        if (w !== this.w || h !== this.h || this.dim !== dim) {
            this.w = w;
            this.h = h;
            this.dim = dim;
            this.canvas.width = w * dim;
            this.canvas.height = h * dim;
            this.g.setTransform(dim, 0, 0, dim, 0, 0);
        }
        this.g.clearRect(0, 0, w, h);
    }
    project(x: number, y: number, z: number): [number, number, number, number] | null {
        x -= this.x;
        y -= this.y;
        z -= this.z;
        let d = this.s * x + this.c * z;
        if (d < 0.5) return null;
        let scale = this.f / d;
        return [this.w * 0.5 + (x * this.c - z * this.s) * scale, this.oy - y * scale, scale, d];
    }
    poly(points: any[], fill: string): void {
        if (!points.every((p) => !!p)) return;
        let g = this.g;
        g.beginPath();
        g.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) g.lineTo(points[i][0], points[i][1]);
        g.closePath();
        g.fillStyle = fill;
        g.fill();
    }
    draw(item: RenderItem): void {
        let { o, x, y, z, size, yaw, roll } = item,
            ph = o.tilt;
        const ch = cos(yaw),
            sh = sin(yaw),
            cr = cos(roll),
            sr = sin(roll),
            ct = cos(ph),
            st = sin(ph);
        const identity = o.paint + ":" + (o.i >= 0);
        if (!this.models.has(identity)) this.models.set(identity, skimmer(o.paint, o.i >= 0));
        const v = this.models.get(identity).v;
        const tris: [number, number[][], string][] = [];
        for (let i = 0; i < v.length; i += 30) {
            let depth = 0,
                tri = [];
            for (let j = i; j < i + 30; j += 10) {
                let u = cr * v[j] - sr * v[j + 1],
                    b = sr * v[j] + cr * v[j + 1];
                let a = ct * b + st * v[j + 2],
                    d = ct * v[j + 2] - st * b;
                let p = this.project(
                    x + (u * ch + d * sh) * size,
                    y + a * size,
                    z + (d * ch - u * sh) * size,
                );
                if (!p) break;
                tri.push(p);
                depth += p[3];
            }
            if (tri.length !== 3) continue;
            let light = v[i + 9] === 1 ? 1.2 : 0.66 + abs(v[i + 4]) * 0.39 + v[i + 3] * 0.14;
            tris.push([depth, tri, ink(v.slice(i + 6, i + 9), light)]);
        }
        this.g.globalAlpha = o.i === 6 ? 0.48 : 1;
        tris.sort((a, b) => b[0] - a[0]);
        for (let face of tris) this.poly(face[1], face[2]);
        this.g.globalAlpha = 1;
    }
    displayShip(color: number, angle: number, t: number): void {
        this.size();
        this.s = 0;
        this.c = 1;
        this.f = min(this.w * 1.11, this.h * 1.65);
        this.oy = this.h * 0.5 - this.f * 0.39;
        this.x = 0;
        this.y = 3.4;
        this.z = -8.6;
        this.draw({
            x: 0,
            y: 0,
            z: 0,
            yaw: angle,
            roll: 0.03 * sin(t),
            size: 1,
            o: body(-1, color),
        });
    }
    render(r: Race, t: number, staging: number, _steady = false): void {
        this.race = r;
        this.size();
        let c = r.course,
            b = r.ship,
            g = this.g,
            w = this.w,
            h = this.h;
        let a = atan2(c.center(b.z + 32) - c.center(b.z) - b.x * 0.53, 32);
        this.f = min(0.91 * h, w);
        this.s = sin(a);
        this.c = cos(a);
        let d = 10.85 + clamp(1.45 - w / h) * 2.1 + staging * 2.1;
        this.x = c.center(b.z) + b.x - this.s * d - b.dx * 0.064;
        this.z = b.z - this.c * d;
        this.y = 4.59 + b.y * 0.8 + staging;
        this.oy = (0.39 + clamp(1 - w / h) * 0.155) * h;
        const horizon = this.oy,
            sw = max(w, 3.18 * horizon);
        g.fillStyle = ink(c.mist);
        g.fillRect(0, 0, w, horizon + 2);
        if (atlas.naturalWidth)
            g.drawImage(
                atlas,
                0,
                [1, 419, 836][c.id],
                1254,
                [382, 366, 365][c.id],
                (w - sw) * (0.5 + this.s * 0.23),
                0,
                sw,
                horizon + 1,
            );
        let lake = g.createLinearGradient(0, horizon, 0, h);
        lake.addColorStop(0, ink(c.mist));
        lake.addColorStop(0.27, ink(c.ocean, 1.6));
        lake.addColorStop(1, ink(c.ocean, 0.74));
        g.fillStyle = lake;
        g.fillRect(0, horizon, w, h);
        let rand = randomSource(188);
        for (let k = 0; k < 400; k++) {
            let yy = (rand() + b.z * 0.0009 + (0.05 + rand() * 0.015) * t) % 1;
            g.fillStyle = "rgba(189,240,255," + rand() * 0.25 + ")";
            g.fillRect(
                rand() * w,
                horizon + yy * yy * (h - horizon),
                rand() * (5 + yy * w * 0.09),
                0.55 + yy * 1.3,
            );
        }
        const proj = (o: { x: number; z: number }, v = 0, x = 0, z = 0) =>
            this.project(c.center(o.z) + o.x + x, v, o.z + z);
        const ships: (Ship | null)[] = [...r.rivals, b, r.ghost];
        this.renderShips = ships
            .filter(
                (o): o is Ship =>
                    o &&
                    o.z >= b.z - 3 &&
                    o.z <= b.z + 160 &&
                    (o === b || o.z > b.z + 4 || abs(o.x - b.x) > 4.5),
            )
            .map((o: Ship) => ({
                o,
                x: c.center(o.z) + o.x,
                y: 1.03 + o.y + wave(o.z, o.x, t),
                z: o.z,
                yaw: Math.atan(c.slope(o.z)) + 0.017 * o.dx,
                roll: o.roll,
                size: o === b ? 1 : 0.79,
            }));
        const draw: [number, () => void][] = [];
        for (let j = floor((b.z - 9) / 15); j * 15 < b.z + 345; j++)
            for (let s of [-1, 1]) {
                let z = j * 15,
                    x = c.center(z) + 22 * s,
                    pt = this.project(x, 0.2, z);
                if (!pt) continue;
                let [u, v, k] = pt;
                let next = this.project(c.center(z + 15) + 22 * s, 0.2, z + 15);
                if (next) {
                    g.lineWidth = max(1, k * 0.21);
                    g.strokeStyle = "#66edff";
                    g.beginPath();
                    g.moveTo(u, v);
                    g.lineTo(next[0], next[1]);
                    g.stroke();
                }
                draw.push([
                    z,
                    () => {
                        let l = 0.8 + 0.25 * sin(j * 323 + s);
                        if (j % 3 === 0) {
                            this.poly(
                                [
                                    [u + s * k * 7, v],
                                    [u + s * k * 15, v - k * 33 * l],
                                    [u + s * k * 28, v - k * 40 * l],
                                    [u + s * k * 44, v - k * 26 * l],
                                    [u + s * k * 50, v],
                                ],
                                ink(c.cliff, l),
                            );
                            this.poly(
                                [
                                    [u + s * k * 15, v - k * 33 * l],
                                    [u + s * k * 28, v - k * 40 * l],
                                    [u + s * k * 44, v - k * 26 * l],
                                    [u + s * k * 29, v - k * 31 * l],
                                ],
                                ink(c.cap),
                            );
                        }
                        g.fillStyle = "#0b2940";
                        g.fillRect(u - k * 0.49, v - 2 * k, k, 2 * k);
                        g.fillStyle = "#5efbff";
                        g.fillRect(u - 0.6 * k, v - 2 * k, 1.2 * k, k * 0.48);
                    },
                ]);
            }
        for (let item of this.renderShips) draw.push([item.z, () => this.draw(item)]);
        const markers: { z: number; x: number; h?: number; air?: boolean }[] = [
            ...c.hoops,
            ...c.ramps,
            ...c.blocks,
            { z: c.length - (r.endless ? 75 : 0), x: 0 },
        ];
        for (let o of markers) {
            if (o.z < b.z - 6 || o.z > b.z + 340) continue;
            const p = proj(o, o.h || 0);
            if (!p) continue;
            let [u, v, k] = p;
            draw.push([
                o.z,
                () => {
                    if (o.h) {
                        const ringStyles: [number, number, string][] = [
                            [7.9, 1.26, "#08233d"],
                            [8.1, 0.62, "#e6f2fe"],
                            [7.54, 0.39, o.air ? "#ffdb19" : "#35ffff"],
                        ];
                        for (let [rad, width, color] of ringStyles) {
                            g.strokeStyle = color;
                            g.lineWidth = k * width;
                            g.beginPath();
                            g.arc(u, v, rad * k, o.air ? 0 : PI - 0.18, TAU + 0.18);
                            g.stroke();
                        }
                    } else if (c.ramps.includes(o)) {
                        this.poly(
                            [
                                proj(o, 1, -6),
                                proj(o, 1, 6),
                                proj(o, 0.1, 6, -13),
                                proj(o, 0.1, -6, -13),
                            ],
                            "#092030",
                        );
                        for (let j = 0; j < 3; j++) {
                            let z = -j * 3 - 0.8;
                            this.poly(
                                [
                                    proj(o, 0.9, 0, z),
                                    proj(o, 0.6, 5, z - 2),
                                    proj(o, 0.5, 5, z - 3),
                                    proj(o, 0.8, 0, z - 1),
                                    proj(o, 0.5, -5, z - 3),
                                    proj(o, 0.6, -5, z - 2),
                                ],
                                "#ffdd00",
                            );
                        }
                    } else if (c.blocks.includes(o)) {
                        g.fillStyle = "#fb2f25";
                        g.fillRect(u - 3 * k, v - 2.7 * k, 6 * k, 2.7 * k);
                        for (let j = -2; j < 3; j++)
                            this.poly(
                                [
                                    [u + (j - 0.8) * k, v],
                                    [u + (j - 0.35) * k, v],
                                    [u + (j + 0.45) * k, v - k * 2],
                                    [u + j * k, v - k * 2],
                                ],
                                "#081c2d",
                            );
                    } else if (r.endless) {
                        g.strokeStyle = "#91d1ff";
                        g.lineWidth = k;
                        g.beginPath();
                        g.arc(u, v, k * 22, PI, TAU);
                        g.stroke();
                    } else {
                        for (let i = -20; i < 20; i++)
                            for (let j = 0; j < 3; j++) {
                                g.fillStyle = (i + j) % 2 === 0 ? "white" : "#001327";
                                g.fillRect(u + i * k, v - k * (14 - j), k + 1, k + 1);
                            }
                    }
                },
            ]);
        }
        draw.sort((a, b) => b[0] - a[0]);
        for (let [, fn] of draw) fn();
    }
}

export { Lite };
