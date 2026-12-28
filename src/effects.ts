import { names } from "./race.ts";
import type { Race, Ship } from "./race.ts";
import { spraySeed } from "./graphics.ts";
import { Lite } from "./lite.ts";
import type { RenderItem, Renderer } from "./graphics.ts";
import { abs, clamp, cos, max, min, mix, PI, round, sin, TAU } from "./math.ts";

const fxCV = document.getElementById("spray") as HTMLCanvasElement,
    ctx = fxCV.getContext("2d")!;
let vw = 0,
    vh = 0;
function sizeFx() {
    const d = min(devicePixelRatio, 1.6);
    if (vw !== innerWidth || vh !== innerHeight) {
        vw = innerWidth;
        vh = innerHeight;
        fxCV.width = round(vw * d);
        fxCV.height = round(vh * d);
        ctx.setTransform(d, 0, 0, d, 0, 0);
    }
    ctx.clearRect(0, 0, vw, vh);
}
function glow(x: number, y: number, rad: number, alpha: number, channels = "77,235,255"): void {
    let a = ctx.createRadialGradient(x, y, 0, x, y, rad);
    a.addColorStop(0, "rgba(" + channels + "," + alpha + ")");
    a.addColorStop(0.32, "rgba(" + channels + "," + alpha * 0.52 + ")");
    a.addColorStop(1, "rgba(" + channels + ",0)");
    ctx.fillStyle = a;
    ctx.fillRect(x - rad, y - rad, 2 * rad, 2 * rad);
}
function sparks(t: number): void {
    sizeFx();
    const w = vw,
        h = vh;
    if (w < h) return;
    ctx.globalCompositeOperation = "lighter";
    for (let j = 0; j < 126; j++) {
        let [s, r, p, k, o] = spraySeed[j],
            u = (t * (0.18 + 0.22 * o) + r) % 1;
        let x = w * (0.49 - 0.31 * u + p * 0.18),
            y = h * (0.65 + 0.02 * p - 0.17 * u + 0.24 * u * u + s * k * 0.17);
        ctx.fillStyle = "rgba(168,222,246," + sin(PI * u) * 0.6 * k + ")";
        ctx.beginPath();
        ctx.arc(x, y, k * 1.45, 0, TAU);
        ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
}
function projected(render: Renderer | Lite, x: number, y: number, z: number) {
    return render instanceof Lite ? render.project(x, y, z) : render.project(x, y, z, vw, vh);
}
function label(x: number, y: number, name: string, ghost: boolean): void {
    let size = clamp(vw / 130, 10, 15);
    ctx.font = "800 italic " + size + "px Arial";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(0,21,41,.58)";
    let width = ctx.measureText(name).width;
    ctx.fillRect(x - width * 0.5 - 7, y - size * 1.1, width + 14, size * 1.43);
    ctx.fillStyle = ghost ? "#6cffff" : "#fff";
    ctx.fillText(name, x, y);
    ctx.beginPath();
    ctx.moveTo(x - 4, y + 7);
    ctx.lineTo(x + 4, y + 7);
    ctx.lineTo(x, y + 11);
    ctx.fill();
}
function plumes(renderer: Renderer | Lite, body: RenderItem, t: number, active: boolean): void {
    let { x, y, z, yaw, roll, size, o } = body;
    const b = renderer.race.ship,
        isMe = o === b,
        ghost = o.i === 6;
    let pos = projected(renderer, x, y, z);
    if (!pos || (!isMe && pos[3] < 7) || pos[3] > 104) return;
    let strength = clamp(o.v / 43);
    const sx = sin(yaw),
        cx = cos(yaw);
    function map(dx: number, dy: number, dz: number) {
        let u = dx * size * cos(roll) - (dy - dz * sin(o.tilt)) * size * sin(roll);
        let v = dx * size * sin(roll) + (dy - dz * sin(o.tilt)) * size * cos(roll);
        let w = (dz * cos(o.tilt) + dy * sin(o.tilt)) * size;
        return projected(renderer, x + cx * u + sx * w, y + v, z - sx * u + cx * w);
    }
    if (!isMe && pos[3] < 62 && pos[3] > 12) {
        let top = map(0, 1.6, 0);
        if (top) label(top[0], top[1] - 12, ghost ? "BEST" : names[o.i], ghost);
    }
    if (ghost) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (let s of [-1, 1]) {
        let noz = map(s * 0.86, 0.04, -2.43);
        if (!noz) continue;
        let [px, py, R] = noz;
        R *= size;
        let boost = o.burst > 0;
        let power = boost ? 1.39 : 1;
        let len = min(pos[3] * 0.56, 2.48 + (boost ? 9 : 4.17) * strength);
        let away = map(s * 0.86, 0.05, -2.43 - len);
        if (!away) continue;
        let [ex, ey] = away;
        let u = 0.98 + 0.17 * sin(t * 80 + o.i);
        let halo = ctx.createLinearGradient(px, py, ex, ey);
        let col = boost ? "66,181,255" : "35,155,255";
        halo.addColorStop(0, "rgba(" + col + ",.84)");
        halo.addColorStop(0.48, "rgba(16,123,255,.44)");
        halo.addColorStop(1, "rgba(33,99,255,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.moveTo(px - R * 0.35, py);
        ctx.lineTo(px + R * 0.35, py);
        ctx.lineTo(ex + R * power, ey + 2);
        ctx.lineTo(ex - R * power, ey + 2);
        ctx.fill();
        glow(px, py, R * (0.98 + strength * 0.4) * power * u, 0.7, "13,108,255");
        glow(px, py, R * 0.66, 0.64);
        if (!isMe && pos[3] < 13) continue;
        ctx.lineCap = "round";
        ctx.lineWidth = max(1, R * 0.05);
        for (let j = 0; j < (isMe ? 16 : 4); j++) {
            let [side, r, p, k, speed] = spraySeed[j + 8];
            let v = (t * (3.5 + speed * 2) + r) % 1;
            let org = map(s * 0.86 + side * k * 0.31, 0.04, -2.42 - len * 0.64 * v);
            if (org) {
                ctx.beginPath();
                ctx.moveTo(org[0], org[1]);
                ctx.lineTo(mix(org[0], ex, 0.22), mix(org[1], ey, 0.22));
                ctx.strokeStyle = "rgba(79,226,255," + (1 - v) * 0.31 + ")";
                ctx.stroke();
            }
        }
    }
    if (o.y < 1 && strength > 0.04) {
        let count = isMe ? 270 : 45;
        let fall = 1 - clamp(o.y);
        for (let j = 0; j < count; j++) {
            let [s, r, h, k, speed] = spraySeed[j];
            let u = (t * (1.65 + speed * 1.9) + r) % 1;
            let distance = (isMe ? 7 : 10) * u;
            let off = 1.36 + u * (2.4 + h * 4.95);
            let v0 = 4 * u * (1 - u);
            let trail = projected(
                renderer,
                x + cx * s * off - sx * distance,
                0.06 + v0 * k * k * 2.25 * strength,
                z - cx * distance - sx * s * off - 1.5,
            );
            if (!trail || trail[3] < 1 || trail[1] > vh + 4) continue;
            const scale = clamp(trail[2] * 0.014, 0.55, 3.35);
            ctx.fillStyle =
                "rgba(190,236,255," + (0.19 + 0.67 * h) * fall * strength * (1 - u * 0.67) + ")";
            ctx.beginPath();
            ctx.ellipse(trail[0], trail[1], scale * (0.65 + speed), scale * 0.64, s * 0.45, 0, TAU);
            ctx.fill();
        }
    }
    ctx.restore();
}
function effects(renderer: Renderer | Lite, r: Race, t: number, steady: boolean): void {
    sizeFx();
    for (let craft of renderer.renderShips) plumes(renderer, craft, t, true);
    let g = r.course.hoops[r.target],
        b = r.ship;
    if (g) {
        let pt = projected(renderer, g.x + r.course.center(g.z), g.h + 6.85, g.z);
        if (pt && pt[3] > 14 && pt[3] < 180) {
            let x = pt[0],
                y = pt[1] - 4,
                sc = clamp(95 / pt[3], 0.68, 1.35);
            if (x > 0 && x < vw) {
                ctx.save();
                ctx.translate(x, y);
                ctx.scale(sc, sc);
                ctx.shadowColor = "#042c41";
                ctx.shadowBlur = 5;
                ctx.fillStyle = g.air ? "#ffe32d" : "#66ffff";
                ctx.strokeStyle = "#032b47";
                ctx.lineWidth = 1.65;
                ctx.beginPath();
                ctx.moveTo(-11, -15);
                ctx.lineTo(0, -10);
                ctx.lineTo(11, -15);
                ctx.lineTo(0, 0);
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
                ctx.restore();
            }
        }
    }
    if (r.endless && !steady) {
        let k = max(r.warp / 0.87, clamp(1 - (r.distanceLeft - 75) / 43));
        if (k > 0) {
            ctx.fillStyle = "rgba(143,251,255," + k + ")";
            ctx.fillRect(0, 0, vw, vh);
        }
    }
    if (steady) return;
    let fast = b.burst > 0;
    if (b.v > 32)
        for (let i = 0; i < (fast ? 73 : 24); i++) {
            let [s, r0, k, h, speed] = spraySeed[i],
                u = (r0 + t * (0.94 + speed * 0.8)) % 1;
            let p = 0.29 + 0.28 * u,
                py = (k - 0.45) * 1.1;
            ctx.beginPath();
            ctx.moveTo(vw * (0.5 + s * p), vh * (0.43 + py * p * 2));
            let e = p + (fast ? 0.17 : 0.069) * h;
            ctx.lineTo(vw * (0.5 + s * e), vh * (0.43 + py * e * 2));
            ctx.lineWidth = 0.35 + h * 1.3;
            ctx.strokeStyle = "rgba(234,253,255," + u * (fast ? 0.49 : 0.22) + ")";
            ctx.stroke();
        }
    let f = max(r.flash, r.shake, fast ? 0.45 : 0);
    if (f > 0.025) {
        let v = ctx.createRadialGradient(
            vw * 0.5,
            vh * 0.52,
            vh * 0.19,
            vw * 0.5,
            vh * 0.52,
            Math.hypot(vw, vh) * 0.54,
        );
        v.addColorStop(0, "transparent");
        v.addColorStop(1, "rgba(" + (r.impact > 0 ? "255,45,9," : "2,225,255,") + f * 0.62 + ")");
        ctx.fillStyle = v;
        ctx.fillRect(0, 0, vw, vh);
    }
}
// Engines and surf use filtered noise plus speed-dependent turbine harmonics.
class Sound {
    enabled: boolean;
    ac: AudioContext | null = null;
    master!: GainNode;
    engine!: GainNode;
    buf!: AudioBuffer;
    filter!: BiquadFilterNode;
    wash!: GainNode;
    voices: [OscillatorNode, number][] = [];

    constructor(enabled: boolean) {
        this.enabled = enabled;
        this.ac = null;
    }
    wake() {
        if (!this.enabled) return;
        try {
            if (!this.ac) {
                const AudioContextConstructor =
                    window.AudioContext ||
                    (window as Window & { webkitAudioContext?: typeof AudioContext })
                        .webkitAudioContext;
                if (!AudioContextConstructor) throw new Error("Web Audio is unavailable");
                const ac = (this.ac = new AudioContextConstructor());
                this.master = ac.createGain();
                this.master.connect(ac.destination);
                this.master.gain.value = 0.61;
                this.engine = ac.createGain();
                this.engine.connect(this.master);
                this.engine.gain.value = 0;
                this.voices = [0.501, 1, 1.02, 2.006].map((k, i) => {
                    let osc = ac.createOscillator(),
                        g = ac.createGain();
                    g.gain.value = [0.16, 0.09, 0.076, 0.036][i];
                    osc.type = i === 0 ? "triangle" : "sine";
                    osc.frequency.value = 100;
                    osc.connect(g).connect(this.engine);
                    osc.start();
                    return [osc, k];
                });
                let buf = (this.buf = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate)),
                    data = buf.getChannelData(0);
                for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
                let surf = ac.createBufferSource();
                surf.buffer = buf;
                surf.loop = true;
                let filter = (this.filter = ac.createBiquadFilter());
                filter.type = "lowpass";
                filter.frequency.value = 930;
                this.wash = ac.createGain();
                this.wash.gain.value = 0.32;
                surf.connect(filter).connect(this.wash).connect(this.engine);
                surf.start();
            }
            if (this.ac.state === "suspended") this.ac.resume().catch(() => {});
            this.master.gain.setTargetAtTime(0.61, this.ac.currentTime, 0.025);
        } catch (e) {
            this.enabled = false;
        }
    }
    toggle() {
        this.enabled = !this.enabled;
        if (this.enabled) this.wake();
        else if (this.ac) this.master.gain.setTargetAtTime(0, this.ac.currentTime, 0.02);
    }
    engineSound(ship: Ship | null): void {
        if (!this.ac) return;
        let t = this.ac.currentTime;
        this.engine.gain.setTargetAtTime(ship?.v > 0 ? 0.61 : ship ? 0.22 : 0, t, 0.06);
        if (!ship) return;
        let f = 73 + ship.v * 2.32 + abs(ship.dx) * 0.29;
        for (let [o, k] of this.voices) o.frequency.setTargetAtTime(f * k, t, 0.056);
        this.filter.frequency.setTargetAtTime(400 + ship.v * 31, t, 0.05);
        this.wash.gain.setTargetAtTime(ship.y > 0.1 ? 0.14 : 0.32, t, 0.14);
    }
    fx(id: string): void {
        if (!this.ac || !this.enabled) return;
        let ac = this.ac;
        const sweep = (
            a: number,
            b: number,
            d: number,
            v: number,
            type: OscillatorType | "noise" = "sine",
            delay = 0,
        ) => {
            let t = ac.currentTime + delay,
                src,
                out;
            if (type === "noise") {
                src = ac.createBufferSource();
                src.buffer = this.buf;
                src.loop = true;
                out = ac.createBiquadFilter();
                out.type = "lowpass";
                src.connect(out);
            } else {
                src = out = ac.createOscillator();
                src.type = type;
            }
            out.frequency.setValueAtTime(a, t);
            out.frequency.exponentialRampToValueAtTime(b, t + d);
            const gain = ac.createGain();
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(v, t + 0.013);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + d);
            out.connect(gain).connect(this.master);
            src.start(t);
            src.stop(t + d + 0.05);
        };
        switch (id) {
            case "tick":
                sweep(625, 590, 0.18, 0.21);
                break;
            case "start":
                sweep(1050, 1080, 0.47, 0.25);
                sweep(145, 600, 0.71, 0.14);
                break;
            case "perfect":
            case "air":
            case "gate":
                sweep(610, id === "air" ? 1950 : id === "perfect" ? 1580 : 1030, 0.36, 0.22);
                sweep(3500, 280, 0.6, 0.48, "noise");
                break;
            case "warp":
            case "boost":
                sweep(120, 680, 0.96, 0.28, "triangle");
                sweep(8200, 600, 1.5, 0.84, "noise");
                break;
            case "jump":
                sweep(300, 3600, 0.97, 0.86, "noise");
                break;
            case "hit":
                sweep(117, 24, 0.45, 0.8, "triangle");
                sweep(2200, 60, 0.64, 1.5, "noise");
                break;
            case "land":
                sweep(3900, 240, 0.55, 0.64, "noise");
                break;
            case "finish":
                sweep(235, 1150, 1, 0.3, "triangle");
                sweep(800, 3000, 1.25, 0.65, "noise");
                sweep(700, 1900, 0.8, 0.1, "sine", 0.23);
                break;
            case "tap":
                sweep(520, 830, 0.088, 0.12);
                break;
        }
    }
}

export { Sound, effects, sizeFx, sparks };
