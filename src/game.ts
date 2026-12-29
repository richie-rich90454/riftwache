import { Lite } from "./lite.ts";
import { effects, sizeFx, Sound, sparks } from "./effects.ts";
import { Course, paints, Race, rankString, timeString, tracks } from "./race.ts";
import type { RaceEvent } from "./race.ts";
import { abs, clamp, floor, max, min, mix, round } from "./math.ts";
import { Renderer } from "./graphics.ts";

type SaveData = {
    times?: Record<string, { race?: number; trial?: number; place?: number }>;
    ghosts?: Record<string, number[]>;
    track?: number;
    mode?: number;
    paint?: number;
    audio?: boolean;
    finished?: boolean;
    expert?: boolean;
    won?: boolean;
    wins?: number;
    streak?: number;
    speed?: number;
    high?: number;
};
type CustomSteer = { id: number; x: number; base: number; target: number };

const $ = (id: string): HTMLElement & { disabled?: boolean } =>
        document.getElementById(id) as HTMLElement & { disabled?: boolean },
    $all = (s: string): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(s));
const ui = Object.fromEntries($all("[id]").map((el) => [el.id, el])) as Record<
    string,
    HTMLElement & { disabled?: boolean }
>;
const symbol = (id: string): string => '<span class="icon ' + id + '" aria-hidden="true"></span>';
const touch = () => matchMedia("(pointer:coarse)").matches || innerWidth <= 780;
const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
let memory: SaveData = {},
    storage = true;
try {
    memory =
        JSON.parse(
            localStorage.getItem("riftwache.v3") || localStorage.getItem("riftwake.v3") || "{}",
        ) || {};
} catch (e) {
    storage = false;
}
function save() {
    try {
        localStorage.setItem("riftwache.v3", JSON.stringify(memory));
    } catch (e) {
        storage = false;
    }
}
const times = (memory.times ??= {}),
    ghostRuns = (memory.ghosts ??= {});
let courseId = tracks[memory.track] ? memory.track : 0,
    mode = [1, 2].includes(memory.mode) ? memory.mode : 0;
let paint = paints[memory.paint] ? memory.paint : 0,
    draftPaint = paint;
let state = "menu",
    dialog = "",
    race: Race | null = null,
    renderer: Renderer | Lite | null = null,
    studio: Renderer | Lite | null = null,
    studioCV: HTMLCanvasElement | null = null;
let sound = new Sound(memory.audio !== false);
let angle = 0.59,
    dragShip = false,
    dragX = 0;
let count = 0,
    previousTick = -1,
    phase = 0,
    stopTime = 0,
    played = 0,
    lastNow = performance.now(),
    accumulator = 0;
let time = 0,
    eventText = "",
    eventUntil = 0,
    ready = false,
    noticeColor = "";
let held = new Set<string>(),
    pointers = new Map<number, string>(),
    customSteer: CustomSteer | null = null,
    boostTap = 0;
const clockStep = 1 / 120,
    trial = () => mode === 1,
    endless = () => mode === 2,
    modeName = () => (endless() ? "Rift run" : trial() ? "Time trial" : "Fleet race");
const achieved = (i: number): boolean =>
    paints[i].free || [false, false, false, !!memory.finished, !!memory.expert, !!memory.won][i];
function controlName(el: HTMLElement, icon: string, label: string): void {
    el.innerHTML = symbol(icon);
    el.title = label;
    el.setAttribute("aria-label", label);
}
function soundButton() {
    controlName(
        ui.audio,
        sound.enabled ? "sound" : "mute",
        sound.enabled ? "Mute" : "Enable sound",
    );
}
function mute() {
    sound.toggle();
    memory.audio = sound.enabled;
    save();
    soundButton();
    sound.fx("tap");
    let muteButton = $("muteInRace");
    if (muteButton)
        muteButton.innerHTML =
            symbol(sound.enabled ? "sound" : "mute") +
            (sound.enabled ? "Mute sound" : "Enable sound");
}
function fullscreen() {
    try {
        let act = document.fullscreenElement
            ? document.exitFullscreen?.()
            : document.documentElement.requestFullscreen?.();
        act?.catch(() => {
            ui.expand.hidden = true;
        });
    } catch (e) {
        ui.expand.hidden = true;
    }
}
function resetKeys() {
    held.clear();
    pointers.clear();
    customSteer = null;
    boostTap = 0;
    $all(".pressed").forEach((b) => b.classList.remove("pressed"));
}
function tap() {
    sound.wake();
    sound.fx("tap");
}
function displayCourse() {
    ui.place.textContent = tracks[courseId].name;
    ui.modeLabel.textContent = "Course 0" + (courseId + 1) + " / 03";
    ui.track
        .querySelector<HTMLElement>(".thumb")!
        .style.setProperty("--offset", courseId * 50 + "%");
    ui.modeButton.innerHTML =
        symbol(trial() ? "time" : "flag") +
        "<span>" +
        (endless() ? "Rift run" : trial() ? "Time trial" : "Race mode") +
        "</span>";
    ui.race.innerHTML =
        symbol(trial() ? "time" : "flag") +
        "<span>" +
        (endless() ? "Start run" : trial() ? "Start trial" : "Start race") +
        "</span><i></i>";
    memory.track = courseId;
    memory.mode = mode;
}
function changeTrack(d: number): void {
    courseId = (courseId + d + 3) % 3;
    displayCourse();
    save();
    tap();
}
function primary(id: string, title: string, icon = "flag"): string {
    return '<button id="' + id + '" class="primary">' + symbol(icon) + title + "</button>";
}
function secondary(id: string, title: string, icon: string): string {
    return '<button class="secondary" id="' + id + '">' + symbol(icon) + title + "</button>";
}
function modal(name: string, title: string, contents: string, width = "", close = true): void {
    dialog = name;
    ui.overlay.hidden = false;
    ui.panel.className = width;
    ui.panel.innerHTML =
        (close
            ? '<button id="exitPanel" class="circle" aria-label="Close">' +
              symbol("close") +
              "</button>"
            : "") +
        '<h2 id="panelTitle">' +
        title +
        "</h2>" +
        contents;
    ui.panel.scrollTop = 0;
    if (close)
        $("exitPanel").onclick = () => {
            if (name === "paused") resume();
            else dismiss();
            tap();
        };
    ui.homeScreen.inert = true;
    ui.hud.inert = true;
    ui.utilities.inert = true;
    ui.panel.focus({ preventScroll: true });
}
function dismiss() {
    if (dragShip) dragShip = false;
    ui.panel.innerHTML = "";
    ui.overlay.hidden = true;
    dialog = "";
    ui.homeScreen.inert = false;
    ui.hud.inert = false;
    ui.utilities.inert = false;
}
function menu() {
    resetKeys();
    dismiss();
    state = "menu";
    ui.poster.hidden = false;
    ui.scene.hidden = true;
    ui.hud.hidden = true;
    ui.homeScreen.hidden = false;
    ui.utilities.hidden = false;
    displayCourse();
    sound.engineSound(null);
    sizeFx();
    lastNow = performance.now();
    ui.race.blur();
}
function howTo() {
    const row = (icon: string, title: string, info: string) =>
        '<div class="row">' +
        symbol(icon) +
        "<div><h3>" +
        title +
        "</h3><p>" +
        info +
        "</p></div></div>";
    modal(
        "how",
        "How to play",
        row(
            "gamepad",
            "Steer to the finish",
            touch()
                ? "Hold the left and right buttons, or drag sideways. The engines accelerate for you."
                : "Use <kbd>A</kbd> <kbd>D</kbd>, the arrow keys, or drag sideways. You accelerate automatically.",
        ) +
            row(
                "route",
                "Line up with blue gates",
                "Fly through the middle for extra charge. Keep a streak to raise your speed. Red barriers and the course edges slow you down.",
            ) +
            row(
                "bolt",
                "Catch a slipstream",
                "Follow close behind a rival to charge faster. At full charge, " +
                    (touch()
                        ? "tap the lightning button"
                        : "press <kbd>Space</kbd> or <kbd>Shift</kbd>") +
                    " to boost. Hold to use each boost automatically.",
            ) +
            row(
                "jet",
                "Ride the gold ramps",
                "Aim for the yellow chevrons. Your craft launches automatically through the high rings.",
            ) +
            row(
                "time",
                "Beat your ghost",
                "Set a time in Time trial. Your fastest run returns as a translucent rival. " +
                    (touch() ? "Tap pause to take a break." : "Press <kbd>Esc</kbd> to pause."),
            ) +
            primary("understood", "Got it", "check"),
    );
    $("understood").onclick = () => {
        dismiss();
        tap();
    };
}
function chooseCourse() {
    let selection = courseId,
        setting = mode;
    modal(
        "tracks",
        "Choose your race",
        '<div class="routeList">' +
            tracks
                .map(
                    (c, i) =>
                        '<button class="routeCard" data-track="' +
                        i +
                        '"><div class="picture" style="--offset:' +
                        50 * i +
                        '%"></div><b>' +
                        c.name +
                        "</b><small>" +
                        (c.length / 1000).toFixed(1) +
                        " km · " +
                        c.level +
                        "</small></button>",
                )
                .join("") +
            "</div>" +
            '<div class="options modes"><button data-mode="0">' +
            symbol("flag") +
            'Fleet race</button><button data-mode="1">' +
            symbol("time") +
            'Time trial</button><button data-mode="2">' +
            symbol("bolt") +
            'Rift run</button></div><p class="explain" id="modeHelp"></p>' +
            primary("selectCourse", "Confirm", "check"),
        "wide",
    );
    function update() {
        $all("[data-track],[data-mode]").forEach((el) => {
            let on =
                el.dataset.track != null
                    ? +el.dataset.track === selection
                    : +el.dataset.mode === setting;
            el.classList.toggle("active", on);
            el.setAttribute("aria-pressed", String(on));
        });
        $("modeHelp").textContent =
            setting === 2
                ? "Survive endless randomized gates. Each miss costs a shield. Portals restore one shield. Boost for double points."
                : setting === 0
                  ? "Outrun five pilots. Use their wakes to charge your boost and take the lead."
                  : ghostRuns[selection]
                    ? "Chase your personal best of " +
                      timeString(times[selection]?.trial ?? 0) +
                      " on " +
                      tracks[selection].name +
                      "."
                    : "Race alone against the clock. Finish a run to record your ghost on " +
                      tracks[selection].name +
                      ".";
    }
    $all("[data-track]").forEach(
        (b) =>
            (b.onclick = () => {
                selection = Number(b.dataset.track);
                tap();
                update();
            }),
    );
    $all("[data-mode]").forEach(
        (b) =>
            (b.onclick = () => {
                setting = Number(b.dataset.mode);
                tap();
                update();
            }),
    );
    $("selectCourse").onclick = () => {
        courseId = selection;
        mode = setting;
        dismiss();
        displayCourse();
        save();
        tap();
    };
    update();
}
function records() {
    modal(
        "records",
        "Personal records",
        tracks
            .map((c, i) => {
                let q = times[i] || {};
                return (
                    '<div class="record"><div><small>' +
                    (q.place
                        ? "Best finish · " + rankString(q.place)
                        : c.level + " · " + (c.length / 1000).toFixed(1) + " km") +
                    "</small><b>" +
                    c.name +
                    "</b></div><div><small>Fleet race</small><b>" +
                    (q.race ? timeString(q.race) : "—") +
                    "</b></div><div><small>Time trial</small><b>" +
                    (q.trial ? timeString(q.trial) : "—") +
                    "</b></div></div>"
                );
            })
            .join("") +
            '<div class="record"><div><small>Races won</small><b>' +
            (memory.wins || 0) +
            "</b></div><div><small>Best streak</small><b>" +
            (memory.streak || 0) +
            "</b></div><div><small>Top speed</small><b>" +
            (memory.speed || 0) +
            ' km/h</b></div></div><p class="gold">Rift run best · ' +
            (memory.high || 0).toLocaleString() +
            " points</p><p>" +
            (storage
                ? "Records and ghosts are saved in this browser."
                : "Private storage is unavailable. Records last until you close this page.") +
            "</p>",
        "wide",
    );
}
function hangar() {
    draftPaint = paint;
    angle = 0.62;
    modal(
        "hangar",
        "Hangar",
        '<div id="studioWell"></div><h3 id="paintTitle"></h3><p id="paintDesc"></p><div class="paints">' +
            paints
                .map(
                    (p, i) =>
                        '<button aria-label="' +
                        p.name +
                        '" data-paint="' +
                        i +
                        '" class="paint"><span style="--color:#' +
                        p.color.toString(16).padStart(6, "0") +
                        '">' +
                        (!achieved(i) ? symbol("lock") : paint === i ? symbol("check") : "") +
                        "</span></button>",
                )
                .join("") +
            "</div>" +
            primary("equip", "Equip", "check"),
    );
    if (!studioCV) {
        studioCV = document.createElement("canvas");
        studioCV.id = "shipView";
        try {
            studio = new Renderer(studioCV, true);
        } catch (e) {
            studioCV = document.createElement("canvas");
            studioCV.id = "shipView";
            studio = new Lite(studioCV);
        }
        studioCV.onpointerdown = (e) => {
            studioCV.setPointerCapture(e.pointerId);
            dragX = e.clientX;
            dragShip = true;
        };
        studioCV.onpointermove = (e) => {
            if (dragShip) {
                angle += (e.clientX - dragX) * 0.014;
                dragX = e.clientX;
            }
        };
        studioCV.onpointerup = studioCV.onpointercancel = () => {
            dragShip = false;
        };
    }
    $("studioWell").appendChild(studioCV);
    function update() {
        let p = paints[draftPaint];
        $("paintTitle").textContent = p.name + (!achieved(draftPaint) ? " · Locked" : "");
        $("paintDesc").textContent = achieved(draftPaint)
            ? "Drag the craft to rotate it. All colors share the same handling."
            : p.unlock;
        $all("[data-paint]").forEach((el, i) => {
            el.classList.toggle("active", i === draftPaint);
            el.setAttribute("aria-pressed", String(draftPaint === i));
        });
        $("equip").innerHTML = achieved(draftPaint)
            ? symbol("check") + (draftPaint === paint ? "Done" : "Equip")
            : symbol("lock") + "Locked";
        $("equip").disabled = !achieved(draftPaint);
        $("equip").style.opacity = achieved(draftPaint) ? "1" : "0.5";
    }
    $all("[data-paint]").forEach(
        (b) =>
            (b.onclick = () => {
                draftPaint = +b.dataset.paint;
                tap();
                update();
            }),
    );
    $("equip").onclick = () => {
        paint = draftPaint;
        memory.paint = paint;
        save();
        tap();
        dismiss();
    };
    update();
}
function showNotice(msg: string, seconds: number, color = "#fff"): void {
    eventText = msg;
    eventUntil = race.time + seconds;
    noticeColor = color;
}
function onEvent(e: RaceEvent): void {
    sound.fx(e);
    if (e === "warp") {
        showNotice(race.course.name, 1.83, "#ffef6a");
        return;
    }
    if (endless() && ["perfect", "air", "gate"].includes(e)) {
        showNotice(
            (e === "air" ? "Sky " : e === "perfect" ? "Perfect " : "Gate ") + "+" + race.bonus,
            0.77,
            "#87ffff",
        );
        return;
    }
    switch (e) {
        case "perfect":
            showNotice("Perfect gate", 0.81, "#85ffff");
            break;
        case "gate":
            showNotice("Gate +1", 0.65);
            break;
        case "air":
            showNotice("Sky gate", 0.92, "#ffe326");
            break;
        case "jump":
            showNotice("Liftoff", 0.62, "#ffe326");
            break;
        case "hit":
            showNotice("Impact", 0.85, "#ff9472");
            break;
        case "boost":
            showNotice("Boost", 1, "#ffe326");
            break;
        case "miss":
            showNotice("Gate missed", 0.67);
            break;
    }
}
function begin() {
    if (state !== "menu" && state !== "paused" && state !== "results") return;
    sound.wake();
    resetKeys();
    dismiss();
    state = "transition";
    (document.activeElement as HTMLElement | null)?.blur();
    ui.wipe.classList.remove("run");
    void ui.wipe.offsetHeight;
    ui.wipe.classList.add("run");
    if (!renderer) {
        try {
            renderer = new Renderer(ui.scene as HTMLCanvasElement);
        } catch (e) {
            console.warn("Using canvas graphics.", e instanceof Error ? e.message : e);
            const cv = document.createElement("canvas");
            cv.id = "scene";
            ui.scene.replaceWith(cv);
            ui.scene = cv;
            renderer = new Lite(cv);
        }
    }
    let c = endless()
        ? new Course(courseId, 0, floor(Math.random() * 4294967296))
        : new Course(courseId);
    race = new Race(c, trial(), paints[paint].color, ghostRuns[courseId] ?? null, onEvent);
    count = 3;
    previousTick = -1;
    accumulator = 0;
    eventText = "";
    eventUntil = 0;
    ready = false;
    played = 0;
    setTimeout(
        () => {
            state = "count";
            ui.homeScreen.hidden = true;
            ui.utilities.hidden = true;
            ui.poster.hidden = true;
            ui.scene.hidden = false;
            ui.hud.hidden = false;
            ui.raceName.textContent = c.name;
            ui.posName.textContent = endless() ? "Score" : trial() ? "Time trial" : "Position";
            ui.position.textContent = trial() ? "Solo" : "6";
            ui.position.style.fontSize = trial() || endless() ? "clamp(22px,3vw,42px)" : "";
            ui.field.hidden = trial() || endless();
            ui.gateHUD.querySelector(".kicker").textContent = endless() ? "Shields" : "Gates";
            ui.line.innerHTML =
                '<i class="me"></i>' +
                race.rivals.map(() => "<i></i>").join("") +
                (race.ghost ? '<i style="background:cyan"></i>' : "");
            ui.callout.textContent = "";
            ui.notice.textContent = "";
            ui.hint.textContent = "";
            lastNow = performance.now();
            if (document.hidden) pause();
        },
        calm ? 0 : 245,
    );
}
let resumeState = "menu";
function pause() {
    if (state !== "count" && state !== "racing") return;
    resumeState = state;
    state = "paused";
    resetKeys();
    sound.engineSound(null);
    modal(
        "paused",
        "Paused",
        "<p>" +
            race.course.name +
            " · " +
            modeName() +
            "</p>" +
            primary("resume", "Resume", "start") +
            secondary("retry", "Restart", "repeat") +
            secondary(
                "muteInRace",
                sound.enabled ? "Mute sound" : "Enable sound",
                sound.enabled ? "sound" : "mute",
            ) +
            secondary("quit", "Main menu", "home"),
        "narrow",
    );
    $("resume").onclick = () => {
        tap();
        resume();
    };
    $("retry").onclick = begin;
    $("quit").onclick = () => {
        tap();
        menu();
    };
    $("muteInRace").onclick = mute;
}
function resume() {
    if (state !== "paused") return;
    resetKeys();
    dismiss();
    state = resumeState;
    lastNow = performance.now();
    sound.wake();
}
function finish() {
    state = "coast";
    stopTime = 0;
    sound.fx("finish");
    resetKeys();
    ui.callout.textContent = endless()
        ? "OUT"
        : trial()
          ? "TIME"
          : rankString(race.place).toUpperCase();
    ui.callout.style.fontSize = "clamp(60px,10vw,132px)";
    ui.hint.textContent = "";
    ui.notice.textContent = endless() ? "Shields depleted" : "FINISH";
}
function results() {
    state = "results";
    sound.engineSound(null);
    ui.callout.style.fontSize = "";
    if (endless()) {
        const best = memory.high || 0;
        memory.high = max(best, race.score);
        memory.streak = max(memory.streak || 0, race.recordChain);
        memory.speed = max(memory.speed || 0, round(race.topSpeed * 3.6));
        const unlock = !memory.expert && race.hits >= 15;
        if (unlock) memory.expert = true;
        save();
        modal(
            "results",
            "Rift run",
            '<span class="kicker">' +
                (race.score > best ? "New record" : "Best · " + best.toLocaleString()) +
                '</span><div class="results"><div><small>Score</small><b>' +
                race.score.toLocaleString() +
                "</b></div><div><small>Gates</small><b>" +
                race.hits +
                "</b></div><div><small>Portals</small><b>" +
                race.course.sector +
                "</b></div></div><p>" +
                (unlock ? "Glacier paint unlocked. " : "") +
                "Each portal restores one shield. Boost through a gate to double its points.</p>" +
                primary("again", "New run", "repeat") +
                secondary("homeAgain", "Menu", "home"),
            "",
            false,
        );
        $("again").onclick = begin;
        $("homeAgain").onclick = () => {
            tap();
            menu();
        };
        return;
    }
    const old = paints.map((_, i) => !!achieved(i)),
        isWin = !trial() && race.place === 1;
    let q = (times[courseId] ??= {}),
        key: "trial" | "race" = trial() ? "trial" : "race",
        was = q[key];
    if (!was || race.time < was) {
        q[key] = race.time;
        if (trial()) ghostRuns[courseId] = race.samples;
    }
    if (!trial()) q.place = min(q.place || 6, race.place);
    memory.finished = true;
    if (isWin) {
        memory.won = true;
        memory.wins = (memory.wins || 0) + 1;
    }
    if (race.hits >= 15) memory.expert = true;
    memory.streak = max(memory.streak || 0, race.recordChain);
    memory.speed = max(memory.speed || 0, round(race.topSpeed * 3.6));
    save();
    let earned = paints.filter((p, i) => !old[i] && achieved(i)).map((p) => p.name);
    let title = trial() ? "Trial complete" : isWin ? "Victory" : rankString(race.place) + " place";
    let tip = trial()
        ? "Race again to chase your fastest ghost."
        : isWin
          ? "You beat the fleet. Try a time trial for a clean run."
          : "Center each gate and hold boost to use a full charge.";
    modal(
        "results",
        title,
        '<span class="kicker">' +
            race.course.name +
            " · " +
            (!was ? "First finish" : was > race.time ? "New record" : "Best " + timeString(was)) +
            "</span>" +
            '<div class="results"><div><small>Time</small><b>' +
            timeString(race.time) +
            "</b></div><div><small>Gates</small><b>" +
            race.hits +
            " / " +
            race.course.gates +
            "</b></div><div><small>Top speed</small><b>" +
            round(race.topSpeed * 3.6) +
            " km/h</b></div></div>" +
            (earned.length
                ? '<p class="gold">New paint unlocked · ' + earned.join(" · ") + "</p>"
                : "") +
            "<p>" +
            tip +
            "</p>" +
            primary("again", trial() ? "Chase ghost" : "Race again", "repeat") +
            '<div class="options"><button id="homeAgain">' +
            symbol("home") +
            'Menu</button><button id="newCourse">' +
            symbol("route") +
            "Next course</button></div>",
        "",
        false,
    );
    $("again").onclick = begin;
    $("homeAgain").onclick = () => {
        tap();
        menu();
    };
    $("newCourse").onclick = () => {
        changeTrack(1);
        begin();
    };
}
function hud() {
    let r = race,
        b = r.ship,
        course = r.course;
    if (r.endless) ui.position.textContent = r.score.toLocaleString();
    else if (!trial()) ui.position.textContent = String(r.place);
    else
        ui.position.textContent = r.ghost
            ? (b.z >= r.ghost.z ? "+" : "−") + round(abs(b.z - r.ghost.z)) + " m"
            : "Solo";
    ui.clock.textContent = timeString(r.time);
    ui.raceName.textContent = course.name;
    ui.distance.textContent = r.endless
        ? "Rift " + (course.sector + 1)
        : max(0, round(course.length - b.z)) + " m";
    ui.kmh.textContent = String(round(b.v * 3.6));
    ui.gates.textContent = r.endless
        ? "♦".repeat(r.shields) + "♢".repeat(3 - r.shields)
        : r.hits + " / " + course.gates;
    ui.chain.textContent = r.endless
        ? r.hits + (r.hits === 1 ? " gate" : " gates")
        : r.combo > 1
          ? r.combo + " in a row"
          : "";
    ui.fuel.style.width = r.charge + "%";
    ui.fuel.style.background = r.charge >= 99.99 ? "var(--gold)" : "var(--aqua)";
    ui.chargeLabel.textContent = r.turbo > 0 ? "Boosting" : r.charge >= 99.99 ? "Ready" : "Boost";
    ui.boost.classList.toggle("ready", r.charge >= 99.99);
    let u = [b, ...r.rivals];
    if (r.ghost) u.push(r.ghost);
    for (let i = 0; i < u.length; i++)
        (ui.line.children[i] as HTMLElement).style.left = clamp(u[i].z / course.length) * 100 + "%";
    let pct = clamp(b.z / course.length) * 100 + "%";
    ui.line.style.background =
        "linear-gradient(to right,#ffdb19 " + pct + ",#cde4eb77 " + pct + ")";
    let text = r.time < eventUntil ? eventText : r.draft > 0.72 ? "Slipstream" : "";
    ui.notice.textContent = text;
    ui.notice.style.color = r.time < eventUntil ? noticeColor : "#c1ffff";
    let mobile = touch();
    if (r.endless && r.time > 2.35 && r.time < 6.5)
        ui.hint.textContent = "Each miss costs one shield";
    else if (state === "count" || r.time < 2.35)
        ui.hint.textContent = mobile
            ? "Hold left or right to steer"
            : "A / D or arrow keys to steer";
    else if (r.charge > 99.99 && r.turbo <= 0)
        ui.hint.textContent = mobile ? "Tap the bolt to boost" : "Space to boost";
    else if (r.course.ramps.some((o) => o.z - b.z < 90 && o.z - b.z > 6) && r.jumps === 0)
        ui.hint.textContent = "Aim for the gold ramp";
    else ui.hint.textContent = "";
}
function keys(): [number, boolean] {
    const left =
        held.has("KeyA") || held.has("ArrowLeft") || [...pointers.values()].includes("left");
    const right =
        held.has("KeyD") || held.has("ArrowRight") || [...pointers.values()].includes("right");
    let steer = Number(right) - Number(left);
    if (customSteer && !steer) steer = clamp((customSteer.target - race.ship.x) * 0.44, -1, 1);
    return [
        steer,
        boostTap > 0 ||
            held.has("Space") ||
            held.has("ShiftLeft") ||
            held.has("ShiftRight") ||
            [...pointers.values()].includes("boost"),
    ];
}
function step(dt: number): void {
    if (state === "count") {
        count -= dt;
        let n = Math.ceil(count);
        if (n !== previousTick) {
            previousTick = n;
            ui.callout.textContent = n > 0 ? String(n) : "GO";
            sound.fx(n > 0 ? "tick" : "start");
        }
        if (count <= 0) {
            state = "racing";
            count = 0;
        }
    } else if (state === "racing") {
        let [x, s] = keys();
        boostTap = max(0, boostTap - dt);
        accumulator += dt;
        while (accumulator >= clockStep && !race.finished) {
            race.tick(clockStep, x, s);
            accumulator -= clockStep;
        }
        if (race.time > 0.7) ui.callout.textContent = "";
    } else if (state === "coast") {
        stopTime += dt;
        if (stopTime > 1.27) {
            results();
            return;
        }
    }
    if (state === "count" || state === "racing") hud();
    renderer.render(race, time, count / 3, calm);
    effects(renderer, race, time, calm);
    sound.engineSound(state === "coast" ? null : race.ship);
    if (race.finished && state === "racing") finish();
}
let avg = 16,
    slowFrames = 0;
function frame(now: number): void {
    let elapsed = max(0, now - lastNow),
        dt = min(0.09, elapsed * 0.001);
    lastNow = now;
    time += dt;
    if (state === "menu") {
        if (dialog === "hangar") {
            if (!dragShip && !calm) angle += dt * 0.16;
            studio.displayShip(paints[draftPaint].color, angle, time);
        }
        if (!dialog && !calm && time > phase) {
            sparks(time);
            phase = time + 1 / 30;
        }
    } else if (state === "count" || state === "racing" || state === "coast") {
        avg = mix(avg, elapsed, 0.036);
        if (avg > 27 && ++slowFrames > 64 && renderer.scale > 0.55) {
            renderer.scale = max(0.55, renderer.scale * 0.8);
            slowFrames = 0;
            avg = 16;
        }
        step(dt);
    }
    requestAnimationFrame(frame);
}
function connect() {
    displayCourse();
    soundButton();
    ui.race.onclick = begin;
    ui.track.onclick = ui.modeButton.onclick = () => {
        tap();
        chooseCourse();
    };
    ui.prev.onclick = () => changeTrack(-1);
    ui.nextTrack.onclick = () => changeTrack(1);
    ui.hangar.onclick = () => {
        tap();
        hangar();
    };
    ui.controls.onclick = () => {
        tap();
        howTo();
    };
    ui.audio.onclick = mute;
    ui.expand.onclick = fullscreen;
    ui.records.onclick = () => {
        tap();
        records();
    };
    if (!document.fullscreenEnabled) ui.expand.hidden = true;
    document.addEventListener("fullscreenchange", () =>
        controlName(
            ui.expand,
            document.fullscreenElement ? "small" : "full",
            document.fullscreenElement ? "Exit fullscreen" : "Fullscreen",
        ),
    );
    ui.overlay.onclick = (e) => {
        if (e.target === ui.overlay && dialog !== "results") {
            if (dialog === "paused") resume();
            else dismiss();
        }
    };
    ui.pauseButton.onclick = () => {
        tap();
        pause();
    };
    window.addEventListener("blur", () => {
        resetKeys();
        if (state === "racing" || state === "count") pause();
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            resetKeys();
            pause();
        }
    });
    document.addEventListener("keydown", (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        let key = e.code;
        if (key === "KeyM" && !e.repeat) {
            mute();
            return;
        }
        if (key === "KeyF" && !e.repeat) {
            fullscreen();
            return;
        }
        if (dialog) {
            if (key === "Escape" && !e.repeat) {
                if (state === "paused") resume();
                else if (state === "results") menu();
                else dismiss();
            }
            if (key === "KeyP" && state === "paused" && !e.repeat) resume();
            if (key === "Enter" && document.activeElement === ui.panel) {
                e.preventDefault();
                ui.panel.querySelector<HTMLElement>(".primary:not([disabled])")?.click();
            }
            return;
        }
        if (state === "menu") {
            if (key === "ArrowRight" || key === "ArrowLeft")
                changeTrack(key === "ArrowRight" ? 1 : -1);
            if (
                (key === "Enter" || key === "Space") &&
                !e.repeat &&
                document.activeElement.tagName !== "BUTTON"
            ) {
                e.preventDefault();
                begin();
            }
            return;
        }
        if (state === "count" || state === "racing") {
            if (
                [
                    "KeyA",
                    "ArrowLeft",
                    "KeyD",
                    "ArrowRight",
                    "Space",
                    "ShiftLeft",
                    "ShiftRight",
                    "Escape",
                    "KeyP",
                ].includes(key)
            ) {
                e.preventDefault();
                held.add(key);
                if (key === "Space" && !e.repeat) boostTap = 0.23;
                if ((key === "Escape" || key === "KeyP") && !e.repeat) pause();
            }
        }
    });
    document.addEventListener("keyup", (e) => held.delete(e.code));
    for (let key of ["left", "right", "boost"]) {
        let el = ui[key];
        el.addEventListener("pointerdown", (e) => {
            e.preventDefault();
            el.setPointerCapture(e.pointerId);
            pointers.set(e.pointerId, key);
            el.classList.add("pressed");
            if (key === "boost") boostTap = 0.28;
        });
        el.onpointercancel =
            el.onpointerup =
            el.onlostpointercapture =
                (e) => {
                    pointers.delete(e.pointerId);
                    el.classList.remove("pressed");
                };
    }
    ui.hud.addEventListener("pointerdown", (e) => {
        if ((e.target as Element | null)?.closest("button") || customSteer || !race) return;
        if (e.button !== 0) return;
        ui.hud.setPointerCapture(e.pointerId);
        customSteer = { id: e.pointerId, x: e.clientX, base: race.ship.x, target: race.ship.x };
    });
    ui.hud.onpointermove = (e) => {
        if (e.pointerId === customSteer?.id)
            customSteer.target = clamp(
                customSteer.base + ((e.clientX - customSteer.x) * 52) / min(innerWidth, 950),
                -19,
                19,
            );
    };
    ui.hud.onpointerup =
        ui.hud.onpointercancel =
        ui.hud.onlostpointercapture =
            (e) => {
                if (e.pointerId === customSteer?.id) customSteer = null;
            };
    ui.scene.addEventListener("webglcontextlost", (e) => {
        e.preventDefault();
        pause();
    });
    ui.scene.addEventListener("webglcontextrestored", () => {
        renderer = new Renderer(ui.scene as HTMLCanvasElement);
    });
    requestAnimationFrame(frame);
}
connect();
