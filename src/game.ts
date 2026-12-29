import { SoftwareRenderer } from "./software-renderer.ts";
import {
    AudioManager,
    drawGameEffects,
    drawSpeedParticles,
    resizeEffectsCanvas,
} from "./effects.ts";
import {
    Course,
    courseDefinitions,
    formatOrdinalRank,
    formatRaceTime,
    Race,
    shipPaints,
} from "./race.ts";
import type { RaceEvent } from "./race.ts";
import {
    absoluteValue,
    clampToRange,
    floorToInteger,
    interpolateLinearly,
    maximum,
    minimum,
    roundToNearestInteger,
} from "./math.ts";
import { WebGLRenderer } from "./graphics.ts";

type SavedCourseTimes = { race?: number; trial?: number; place?: number };
type SavedGameData = {
    // These keys are the v3 local-storage schema and must stay stable for existing saves.
    times?: Record<string, SavedCourseTimes>;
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
type GameModeIndex = 0 | 1 | 2;
type ScreenState = "menu" | "transition" | "count" | "racing" | "paused" | "coast" | "results";
type DialogName = "" | "how" | "tracks" | "records" | "hangar" | "paused" | "results";
type GameElement = HTMLElement & { disabled?: boolean };
type CustomSteering = {
    pointerId: number;
    startPointerClientX: number;
    startingLateralPosition: number;
    targetLateralPosition: number;
};
type PlayerInput = { steeringInput: number; isBoosting: boolean };

function getRequiredElement(elementId: string): GameElement {
    const element = document.getElementById(elementId);

    if (!element) {
        throw new Error(`Required game interface element "${elementId}" was not found.`);
    }

    return element;
}

function findElementById(elementId: string): GameElement | null {
    return document.getElementById(elementId);
}

function getRequiredCanvasElement(elementId: string): HTMLCanvasElement {
    const element = getRequiredElement(elementId);

    if (!(element instanceof HTMLCanvasElement)) {
        throw new Error(`Required game canvas "${elementId}" is not a canvas element.`);
    }

    return element;
}

function getElementsMatching(selector: string): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>(selector));
}

function getRequiredChildElement(parent: ParentNode, selector: string): HTMLElement {
    const childElement = parent.querySelector<HTMLElement>(selector);

    if (!childElement) {
        throw new Error(`Required game interface child "${selector}" was not found.`);
    }

    return childElement;
}

const uiElements: Record<string, GameElement> = {};

for (const element of document.querySelectorAll<GameElement>("[id]")) {
    uiElements[element.id] = element;
}

function createIconMarkup(iconName: string): string {
    return '<span class="icon ' + iconName + '" aria-hidden="true"></span>';
}

function isTouchInputAvailable(): boolean {
    return matchMedia("(pointer:coarse)").matches || innerWidth <= 780;
}

const prefersReducedMotion = matchMedia("(prefers-reduced-motion:reduce)").matches;
let savedGameData: SavedGameData = {};
let isStorageAvailable = true;

try {
    savedGameData =
        JSON.parse(
            localStorage.getItem("riftwache.v3") || localStorage.getItem("riftwake.v3") || "{}",
        ) || {};
} catch {
    isStorageAvailable = false;
}

function saveGameData(): void {
    try {
        localStorage.setItem("riftwache.v3", JSON.stringify(savedGameData));
    } catch {
        isStorageAvailable = false;
    }
}

const courseTimes = (savedGameData.times ??= {});
const ghostSamplesByCourse = (savedGameData.ghosts ??= {});
let selectedCourseIndex =
    savedGameData.track !== undefined && courseDefinitions[savedGameData.track]
        ? savedGameData.track
        : 0;
let selectedGameMode: GameModeIndex = isGameModeIndex(savedGameData.mode) ? savedGameData.mode : 0;
let selectedPaintIndex =
    savedGameData.paint !== undefined && shipPaints[savedGameData.paint] ? savedGameData.paint : 0;
let pendingPaintIndex = selectedPaintIndex;
let screenState: ScreenState = "menu";
let activeDialogName: DialogName = "";
let currentRace: Race | null = null;
let activeRenderer: WebGLRenderer | SoftwareRenderer | null = null;
let hangarRenderer: WebGLRenderer | SoftwareRenderer | null = null;
let hangarCanvas: HTMLCanvasElement | null = null;
let audioManager = new AudioManager(savedGameData.audio !== false);
let shipDisplayAngleRadians = 0.59;
let isShipBeingDragged = false;
let shipDragStartClientX = 0;
let countdownSeconds = 0;
let previousCountdownNumber = -1;
let speedParticlePhaseSeconds = 0;
let coastDurationSeconds = 0;
let previousAnimationTimestampMilliseconds = performance.now();
let simulationTimeAccumulatorSeconds = 0;
let animationElapsedSeconds = 0;
let raceNoticeText = "";
let raceNoticeExpirationSeconds = 0;
let raceNoticeColor = "";
let heldKeyboardKeys = new Set<string>();
let activePointerControls = new Map<number, string>();
let customSteering: CustomSteering | null = null;
let boostTapDurationSeconds = 0;
let pendingCourseIndex = selectedCourseIndex;
let pendingGameMode: GameModeIndex = selectedGameMode;
const simulationStepSeconds = 1 / 120;
const COUNTDOWN_DURATION_SECONDS = 3;
const MAXIMUM_STEERING_INPUT = 1;
const METERS_PER_SECOND_TO_KILOMETERS_PER_HOUR = 3.6;
const MAXIMUM_SHIELD_COUNT = 3;
const STEERING_DRAG_RANGE = 19;
const STEERING_DRAG_SCALE = 52;
const STEERING_DRAG_REFERENCE_WIDTH = 950;
let resumeScreenState: ScreenState = "menu";

function isGameModeIndex(value: number | undefined): value is GameModeIndex {
    return value === 0 || value === 1 || value === 2;
}

function isTimeTrialMode(): boolean {
    return selectedGameMode === 1;
}

function isEndlessRunMode(): boolean {
    return selectedGameMode === 2;
}

function getCurrentGameModeName(): string {
    if (isEndlessRunMode()) {
        return "Rift run";
    }

    if (isTimeTrialMode()) {
        return "Time trial";
    }

    return "Fleet race";
}

function hasUnlockedShipPaint(paintIndex: number): boolean {
    const paintDefinition = shipPaints[paintIndex];
    const hasCompletedCourse = savedGameData.finished === true;
    const hasUnlockedExpertPaint = savedGameData.expert === true;
    const hasWonASeason = savedGameData.won === true;
    const paintUnlockStates = [
        false,
        false,
        false,
        hasCompletedCourse,
        hasUnlockedExpertPaint,
        hasWonASeason,
    ];

    return paintDefinition.isFree || paintUnlockStates[paintIndex] === true;
}

function getCurrentRace(): Race {
    if (!currentRace) {
        throw new Error("The current race has not been initialized.");
    }

    return currentRace;
}

function setAccessibleControlName(
    controlElement: HTMLElement,
    iconName: string,
    labelText: string,
): void {
    controlElement.innerHTML = createIconMarkup(iconName);
    controlElement.title = labelText;
    controlElement.setAttribute("aria-label", labelText);
}
function updateAudioToggleControl(): void {
    setAccessibleControlName(
        uiElements.audio,
        audioManager.enabled ? "sound" : "mute",
        audioManager.enabled ? "Mute" : "Enable sound",
    );
}

function toggleAudio(): void {
    audioManager.toggleAudioEnabled();
    savedGameData.audio = audioManager.enabled;
    saveGameData();
    updateAudioToggleControl();
    audioManager.playSoundEffect("tap");

    const inRaceMuteButton = findElementById("muteInRace");

    if (inRaceMuteButton) {
        inRaceMuteButton.innerHTML =
            createIconMarkup(audioManager.enabled ? "sound" : "mute") +
            (audioManager.enabled ? "Mute sound" : "Enable sound");
    }
}

function hideFullscreenControl(): void {
    uiElements.expand.hidden = true;
}

function toggleFullscreen(): void {
    try {
        const fullscreenAction = document.fullscreenElement
            ? document.exitFullscreen?.()
            : document.documentElement.requestFullscreen?.();
        fullscreenAction?.catch(hideFullscreenControl);
    } catch {
        hideFullscreenControl();
    }
}

function resetInputState(): void {
    heldKeyboardKeys.clear();
    activePointerControls.clear();
    customSteering = null;
    boostTapDurationSeconds = 0;

    for (const pressedElement of getElementsMatching(".pressed")) {
        pressedElement.classList.remove("pressed");
    }
}

function playTapSound(): void {
    audioManager.resumeAudioContext();
    audioManager.playSoundEffect("tap");
}

function updateCourseSelectionDisplay(): void {
    const selectedCourse = courseDefinitions[selectedCourseIndex];
    uiElements.place.textContent = selectedCourse.courseName;
    uiElements.modeLabel.textContent = "Course 0" + (selectedCourseIndex + 1) + " / 03";
    getRequiredChildElement(uiElements.track, ".thumb").style.setProperty(
        "--offset",
        selectedCourseIndex * 50 + "%",
    );
    uiElements.modeButton.innerHTML =
        createIconMarkup(isTimeTrialMode() ? "time" : "flag") +
        "<span>" +
        (isEndlessRunMode() ? "Rift run" : isTimeTrialMode() ? "Time trial" : "Race mode") +
        "</span>";
    uiElements.race.innerHTML =
        createIconMarkup(isTimeTrialMode() ? "time" : "flag") +
        "<span>" +
        (isEndlessRunMode() ? "Start run" : isTimeTrialMode() ? "Start trial" : "Start race") +
        "</span><i></i>";
    savedGameData.track = selectedCourseIndex;
    savedGameData.mode = selectedGameMode;
}

function changeSelectedCourse(courseIndexOffset: number): void {
    selectedCourseIndex =
        (selectedCourseIndex + courseIndexOffset + courseDefinitions.length) %
        courseDefinitions.length;
    updateCourseSelectionDisplay();
    saveGameData();
    playTapSound();
}

function createPrimaryButtonMarkup(
    buttonId: string,
    buttonLabel: string,
    iconName = "flag",
): string {
    return (
        '<button id="' +
        buttonId +
        '" class="primary">' +
        createIconMarkup(iconName) +
        buttonLabel +
        "</button>"
    );
}

function createSecondaryButtonMarkup(
    buttonId: string,
    buttonLabel: string,
    iconName: string,
): string {
    return (
        '<button class="secondary" id="' +
        buttonId +
        '">' +
        createIconMarkup(iconName) +
        buttonLabel +
        "</button>"
    );
}

function showDialog(
    dialogName: DialogName,
    dialogTitle: string,
    dialogContents: string,
    panelWidth = "",
    shouldShowCloseButton = true,
): void {
    activeDialogName = dialogName;
    uiElements.overlay.hidden = false;
    uiElements.panel.className = panelWidth;
    uiElements.panel.innerHTML =
        (shouldShowCloseButton
            ? '<button id="exitPanel" class="circle" aria-label="Close">' +
              createIconMarkup("close") +
              "</button>"
            : "") +
        '<h2 id="panelTitle">' +
        dialogTitle +
        "</h2>" +
        dialogContents;
    uiElements.panel.scrollTop = 0;

    if (shouldShowCloseButton) {
        getRequiredElement("exitPanel").onclick = handleDialogCloseButtonClick;
    }

    uiElements.homeScreen.inert = true;
    uiElements.hud.inert = true;
    uiElements.utilities.inert = true;
    uiElements.panel.focus({ preventScroll: true });
}

function handleDialogCloseButtonClick(): void {
    if (activeDialogName === "paused") {
        resumeRace();
    } else {
        dismissDialog();
    }

    playTapSound();
}

function dismissDialog(): void {
    if (isShipBeingDragged) {
        isShipBeingDragged = false;
    }

    uiElements.panel.innerHTML = "";
    uiElements.overlay.hidden = true;
    activeDialogName = "";
    uiElements.homeScreen.inert = false;
    uiElements.hud.inert = false;
    uiElements.utilities.inert = false;
}

function showMainMenu(): void {
    resetInputState();
    dismissDialog();
    screenState = "menu";
    uiElements.poster.hidden = false;
    uiElements.scene.hidden = true;
    uiElements.hud.hidden = true;
    uiElements.homeScreen.hidden = false;
    uiElements.utilities.hidden = false;
    updateCourseSelectionDisplay();
    audioManager.updateEngineSound(null);
    resizeEffectsCanvas();
    previousAnimationTimestampMilliseconds = performance.now();
    uiElements.race.blur();
}
function createInstructionRowMarkup(
    iconName: string,
    heading: string,
    description: string,
): string {
    return (
        '<div class="row">' +
        createIconMarkup(iconName) +
        "<div><h3>" +
        heading +
        "</h3><p>" +
        description +
        "</p></div></div>"
    );
}

function showInstructions(): void {
    showDialog(
        "how",
        "How to play",
        createInstructionRowMarkup(
            "gamepad",
            "Steer to the finish",
            isTouchInputAvailable()
                ? "Hold the left and right buttons, or drag sideways. The engines accelerate for you."
                : "Use <kbd>A</kbd> <kbd>D</kbd>, the arrow keys, or drag sideways. You accelerate automatically.",
        ) +
            createInstructionRowMarkup(
                "route",
                "Line up with blue gates",
                "Fly through the middle for extra charge. Keep a streak to raise your speed. Red barriers and the course edges slow you down.",
            ) +
            createInstructionRowMarkup(
                "bolt",
                "Catch a slipstream",
                "Follow close behind a rival to charge faster. At full charge, " +
                    (isTouchInputAvailable()
                        ? "tap the lightning button"
                        : "press <kbd>Space</kbd> or <kbd>Shift</kbd>") +
                    " to boost. Hold to use each boost automatically.",
            ) +
            createInstructionRowMarkup(
                "jet",
                "Ride the gold ramps",
                "Aim for the yellow chevrons. Your craft launches automatically through the high rings.",
            ) +
            createInstructionRowMarkup(
                "time",
                "Beat your ghost",
                "Set a time in Time trial. Your fastest run returns as a translucent rival. " +
                    (isTouchInputAvailable()
                        ? "Tap pause to take a break."
                        : "Press <kbd>Esc</kbd> to pause."),
            ) +
            createPrimaryButtonMarkup("understood", "Got it", "check"),
    );
    getRequiredElement("understood").onclick = dismissInstructions;
}

function dismissInstructions(): void {
    dismissDialog();
    playTapSound();
}
function buildCourseCardMarkup(courseIndex: number): string {
    const courseDefinition = courseDefinitions[courseIndex];
    const courseDistanceKilometers = (courseDefinition.courseLength / 1000).toFixed(1);

    return (
        '<button class="routeCard" data-track="' +
        courseIndex +
        '"><div class="picture" style="--offset:' +
        50 * courseIndex +
        '%"></div><b>' +
        courseDefinition.courseName +
        "</b><small>" +
        courseDistanceKilometers +
        " km · " +
        courseDefinition.difficulty +
        "</small></button>"
    );
}

function buildCourseSelectionCardsMarkup(): string {
    let courseCardsMarkup = "";

    for (let courseIndex = 0; courseIndex < courseDefinitions.length; courseIndex++) {
        courseCardsMarkup += buildCourseCardMarkup(courseIndex);
    }

    return courseCardsMarkup;
}

function showCourseSelectionDialog(): void {
    pendingCourseIndex = selectedCourseIndex;
    pendingGameMode = selectedGameMode;

    showDialog(
        "tracks",
        "Choose your race",
        '<div class="routeList">' +
            buildCourseSelectionCardsMarkup() +
            "</div>" +
            '<div class="options modes"><button data-mode="0">' +
            createIconMarkup("flag") +
            'Fleet race</button><button data-mode="1">' +
            createIconMarkup("time") +
            'Time trial</button><button data-mode="2">' +
            createIconMarkup("bolt") +
            'Rift run</button></div><p class="explain" id="modeHelp"></p>' +
            createPrimaryButtonMarkup("selectCourse", "Confirm", "check"),
        "wide",
    );
    for (const courseOption of getElementsMatching("[data-track]")) {
        courseOption.onclick = handleCourseSelectionOptionClick;
    }

    for (const modeOption of getElementsMatching("[data-mode]")) {
        modeOption.onclick = handleCourseSelectionOptionClick;
    }

    getRequiredElement("selectCourse").onclick = confirmCourseSelection;
    updateCourseSelectionDialog();
}

function handleCourseSelectionOptionClick(event: MouseEvent): void {
    const selectedOption = event.currentTarget;

    if (!(selectedOption instanceof HTMLElement)) {
        return;
    }

    if (selectedOption.dataset.track !== undefined) {
        pendingCourseIndex = Number(selectedOption.dataset.track);
    } else if (selectedOption.dataset.mode !== undefined) {
        const requestedGameMode = Number(selectedOption.dataset.mode);

        if (!isGameModeIndex(requestedGameMode)) {
            return;
        }

        pendingGameMode = requestedGameMode;
    } else {
        return;
    }

    playTapSound();
    updateCourseSelectionDialog();
}

function updateCourseSelectionDialog(): void {
    for (const optionElement of getElementsMatching("[data-track],[data-mode]")) {
        const courseOptionIndex = optionElement.dataset.track;
        const modeOptionIndex = optionElement.dataset.mode;
        let isSelected = false;

        if (courseOptionIndex !== undefined) {
            isSelected = Number(courseOptionIndex) === pendingCourseIndex;
        } else if (modeOptionIndex !== undefined) {
            isSelected = Number(modeOptionIndex) === pendingGameMode;
        }

        optionElement.classList.toggle("active", isSelected);
        optionElement.setAttribute("aria-pressed", String(isSelected));
    }

    updateCourseModeExplanation();
}

function updateCourseModeExplanation(): void {
    const modeHelp = getRequiredElement("modeHelp");

    if (pendingGameMode === 2) {
        modeHelp.textContent =
            "Survive endless randomized gates. Each miss costs a shield. Portals restore one shield. Boost for double points.";
        return;
    }

    if (pendingGameMode === 0) {
        modeHelp.textContent =
            "Outrun five pilots. Use their wakes to charge your boost and take the lead.";
        return;
    }

    const selectedCourse = courseDefinitions[pendingCourseIndex];

    if (ghostSamplesByCourse[pendingCourseIndex]) {
        modeHelp.textContent =
            "Chase your personal best of " +
            formatRaceTime(courseTimes[pendingCourseIndex]?.trial ?? 0) +
            " on " +
            selectedCourse.courseName +
            ".";
        return;
    }

    modeHelp.textContent =
        "Race alone against the clock. Finish a run to record your ghost on " +
        selectedCourse.courseName +
        ".";
}

function confirmCourseSelection(): void {
    selectedCourseIndex = pendingCourseIndex;
    selectedGameMode = pendingGameMode;
    dismissDialog();
    updateCourseSelectionDisplay();
    saveGameData();
    playTapSound();
}
function buildCourseRecordMarkup(courseIndex: number): string {
    const courseDefinition = courseDefinitions[courseIndex];
    const courseRecord = courseTimes[courseIndex] ?? {};
    const courseMetadata = courseRecord.place
        ? "Best finish · " + formatOrdinalRank(courseRecord.place)
        : courseDefinition.difficulty +
          " · " +
          (courseDefinition.courseLength / 1000).toFixed(1) +
          " km";
    const fleetRaceTime = courseRecord.race ? formatRaceTime(courseRecord.race) : "—";
    const timeTrialTime = courseRecord.trial ? formatRaceTime(courseRecord.trial) : "—";

    return (
        '<div class="record"><div><small>' +
        courseMetadata +
        "</small><b>" +
        courseDefinition.courseName +
        "</b></div><div><small>Fleet race</small><b>" +
        fleetRaceTime +
        "</b></div><div><small>Time trial</small><b>" +
        timeTrialTime +
        "</b></div></div>"
    );
}

function buildCourseRecordsMarkup(): string {
    let courseRecordsMarkup = "";

    for (let courseIndex = 0; courseIndex < courseDefinitions.length; courseIndex++) {
        courseRecordsMarkup += buildCourseRecordMarkup(courseIndex);
    }

    return courseRecordsMarkup;
}

function showPersonalRecords(): void {
    showDialog(
        "records",
        "Personal records",
        buildCourseRecordsMarkup() +
            '<div class="record"><div><small>Races won</small><b>' +
            (savedGameData.wins || 0) +
            "</b></div><div><small>Best streak</small><b>" +
            (savedGameData.streak || 0) +
            "</b></div><div><small>Top speed</small><b>" +
            (savedGameData.speed || 0) +
            ' km/h</b></div></div><p class="gold">Rift run best · ' +
            (savedGameData.high || 0).toLocaleString() +
            " points</p><p>" +
            (isStorageAvailable
                ? "Records and ghosts are saved in this browser."
                : "Private storage is unavailable. Records last until you close this page.") +
            "</p>",
        "wide",
    );
}
function buildShipPaintButtonMarkup(paintIndex: number): string {
    const paintDefinition = shipPaints[paintIndex];
    const paintColorHex = paintDefinition.paintColor.toString(16).padStart(6, "0");
    let paintStatusIcon = "";

    if (!hasUnlockedShipPaint(paintIndex)) {
        paintStatusIcon = createIconMarkup("lock");
    } else if (selectedPaintIndex === paintIndex) {
        paintStatusIcon = createIconMarkup("check");
    }

    return (
        '<button aria-label="' +
        paintDefinition.paintName +
        '" data-paint="' +
        paintIndex +
        '" class="paint"><span style="--color:#' +
        paintColorHex +
        '">' +
        paintStatusIcon +
        "</span></button>"
    );
}

function buildShipPaintButtonsMarkup(): string {
    let paintButtonsMarkup = "";

    for (let paintIndex = 0; paintIndex < shipPaints.length; paintIndex++) {
        paintButtonsMarkup += buildShipPaintButtonMarkup(paintIndex);
    }

    return paintButtonsMarkup;
}

function showHangar(): void {
    pendingPaintIndex = selectedPaintIndex;
    shipDisplayAngleRadians = 0.62;

    showDialog(
        "hangar",
        "Hangar",
        '<div id="studioWell"></div><h3 id="paintTitle"></h3><p id="paintDesc"></p><div class="paints">' +
            buildShipPaintButtonsMarkup() +
            "</div>" +
            createPrimaryButtonMarkup("equip", "Equip", "check"),
    );

    const canvas = getOrCreateHangarCanvas();
    getRequiredElement("studioWell").appendChild(canvas);
    updateHangarDialog();

    for (const paintOption of getElementsMatching("[data-paint]")) {
        paintOption.onclick = handleShipPaintSelectionClick;
    }

    getRequiredElement("equip").onclick = equipPendingShipPaint;
}

function getOrCreateHangarCanvas(): HTMLCanvasElement {
    if (hangarCanvas) {
        return hangarCanvas;
    }

    hangarCanvas = document.createElement("canvas");
    hangarCanvas.id = "shipView";

    try {
        hangarRenderer = new WebGLRenderer(hangarCanvas, true);
    } catch (error: unknown) {
        console.warn("Using canvas graphics.", error instanceof Error ? error.message : error);
        hangarCanvas = document.createElement("canvas");
        hangarCanvas.id = "shipView";
        hangarRenderer = new SoftwareRenderer(hangarCanvas);
    }

    hangarCanvas.addEventListener("pointerdown", handleHangarPointerDown);
    hangarCanvas.addEventListener("pointermove", handleHangarPointerMove);
    hangarCanvas.addEventListener("pointerup", handleHangarPointerEnd);
    hangarCanvas.addEventListener("pointercancel", handleHangarPointerEnd);

    return hangarCanvas;
}

function handleHangarPointerDown(event: PointerEvent): void {
    const canvas = hangarCanvas;

    if (!canvas) {
        return;
    }

    canvas.setPointerCapture(event.pointerId);
    shipDragStartClientX = event.clientX;
    isShipBeingDragged = true;
}

function handleHangarPointerMove(event: PointerEvent): void {
    if (!isShipBeingDragged) {
        return;
    }

    shipDisplayAngleRadians += (event.clientX - shipDragStartClientX) * 0.014;
    shipDragStartClientX = event.clientX;
}

function handleHangarPointerEnd(): void {
    isShipBeingDragged = false;
}

function handleShipPaintSelectionClick(event: MouseEvent): void {
    const selectedPaintButton = event.currentTarget;

    if (!(selectedPaintButton instanceof HTMLElement)) {
        return;
    }

    const paintIndex = Number(selectedPaintButton.dataset.paint);

    if (!Number.isInteger(paintIndex) || paintIndex < 0 || paintIndex >= shipPaints.length) {
        return;
    }

    pendingPaintIndex = paintIndex;
    playTapSound();
    updateHangarDialog();
}

function updateHangarDialog(): void {
    const pendingPaintDefinition = shipPaints[pendingPaintIndex];
    const hasUnlockedPendingPaint = hasUnlockedShipPaint(pendingPaintIndex);
    getRequiredElement("paintTitle").textContent =
        pendingPaintDefinition.paintName + (hasUnlockedPendingPaint ? "" : " · Locked");
    getRequiredElement("paintDesc").textContent = hasUnlockedPendingPaint
        ? "Drag the craft to rotate it. All colors share the same handling."
        : (pendingPaintDefinition.unlockRequirement ?? "");

    for (const paintOption of getElementsMatching("[data-paint]")) {
        const paintOptionIndex = Number(paintOption.dataset.paint);
        const isSelected = pendingPaintIndex === paintOptionIndex;
        paintOption.classList.toggle("active", isSelected);
        paintOption.setAttribute("aria-pressed", String(isSelected));
    }

    const equipButton = getRequiredElement("equip");
    equipButton.innerHTML = hasUnlockedPendingPaint
        ? createIconMarkup("check") + (pendingPaintIndex === selectedPaintIndex ? "Done" : "Equip")
        : createIconMarkup("lock") + "Locked";
    equipButton.disabled = !hasUnlockedPendingPaint;
    equipButton.style.opacity = hasUnlockedPendingPaint ? "1" : "0.5";
}

function equipPendingShipPaint(): void {
    selectedPaintIndex = pendingPaintIndex;
    savedGameData.paint = selectedPaintIndex;
    saveGameData();
    playTapSound();
    dismissDialog();
}

function showNotice(message: string, durationSeconds: number, color = "#fff"): void {
    raceNoticeText = message;
    raceNoticeExpirationSeconds = getCurrentRace().elapsedTime + durationSeconds;
    raceNoticeColor = color;
}

function handleRaceEvent(raceEvent: RaceEvent): void {
    const activeRace = getCurrentRace();
    audioManager.playSoundEffect(raceEvent);

    if (raceEvent === "warp") {
        showNotice(activeRace.course.courseName, 1.83, "#ffef6a");
        return;
    }

    if (isEndlessRunMode() && ["perfect", "air", "gate"].includes(raceEvent)) {
        const eventLabel =
            raceEvent === "air" ? "Sky " : raceEvent === "perfect" ? "Perfect " : "Gate ";
        showNotice(eventLabel + "+" + activeRace.bonusPoints, 0.77, "#87ffff");
        return;
    }

    switch (raceEvent) {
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
function beginRace(): void {
    if (screenState !== "menu" && screenState !== "paused" && screenState !== "results") {
        return;
    }

    audioManager.resumeAudioContext();
    resetInputState();
    dismissDialog();
    screenState = "transition";
    if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
    }
    uiElements.wipe.classList.remove("run");
    void uiElements.wipe.offsetHeight;
    uiElements.wipe.classList.add("run");

    if (!activeRenderer) {
        try {
            activeRenderer = new WebGLRenderer(getRequiredCanvasElement("scene"));
        } catch (error: unknown) {
            console.warn("Using canvas graphics.", error instanceof Error ? error.message : error);
            const fallbackCanvas = document.createElement("canvas");
            fallbackCanvas.id = "scene";
            uiElements.scene.replaceWith(fallbackCanvas);
            uiElements.scene = fallbackCanvas;
            activeRenderer = new SoftwareRenderer(fallbackCanvas);
        }
    }

    const selectedCourse = isEndlessRunMode()
        ? new Course(selectedCourseIndex, 0, floorToInteger(Math.random() * 4_294_967_296))
        : new Course(selectedCourseIndex);

    currentRace = new Race(
        selectedCourse,
        isTimeTrialMode(),
        shipPaints[selectedPaintIndex].paintColor,
        ghostSamplesByCourse[selectedCourseIndex] ?? null,
        handleRaceEvent,
    );
    countdownSeconds = COUNTDOWN_DURATION_SECONDS;
    previousCountdownNumber = -1;
    simulationTimeAccumulatorSeconds = 0;
    raceNoticeText = "";
    raceNoticeExpirationSeconds = 0;

    window.setTimeout(showRaceSceneAfterTransition, prefersReducedMotion ? 0 : 245);
}

function showRaceSceneAfterTransition(): void {
    const activeRace = getCurrentRace();
    screenState = "count";
    uiElements.homeScreen.hidden = true;
    uiElements.utilities.hidden = true;
    uiElements.poster.hidden = true;
    uiElements.scene.hidden = false;
    uiElements.hud.hidden = false;
    uiElements.raceName.textContent = activeRace.course.courseName;
    uiElements.posName.textContent = isEndlessRunMode()
        ? "Score"
        : isTimeTrialMode()
          ? "Time trial"
          : "Position";
    uiElements.position.textContent = isTimeTrialMode() ? "Solo" : "6";
    uiElements.position.style.fontSize =
        isTimeTrialMode() || isEndlessRunMode() ? "clamp(22px,3vw,42px)" : "";
    uiElements.field.hidden = isTimeTrialMode() || isEndlessRunMode();
    getRequiredChildElement(uiElements.gateHUD, ".kicker").textContent = isEndlessRunMode()
        ? "Shields"
        : "Gates";

    let rivalMarkersMarkup = '<i class="me"></i>';

    for (let rivalShipIndex = 0; rivalShipIndex < activeRace.rivalShips.length; rivalShipIndex++) {
        rivalMarkersMarkup += "<i></i>";
    }

    if (activeRace.ghostShip) {
        rivalMarkersMarkup += '<i style="background:cyan"></i>';
    }

    uiElements.line.innerHTML = rivalMarkersMarkup;
    uiElements.callout.textContent = "";
    uiElements.notice.textContent = "";
    uiElements.hint.textContent = "";
    previousAnimationTimestampMilliseconds = performance.now();

    if (document.hidden) {
        pauseRace();
    }
}
function pauseRace(): void {
    if (screenState !== "count" && screenState !== "racing") {
        return;
    }

    resumeScreenState = screenState;
    screenState = "paused";
    resetInputState();
    audioManager.updateEngineSound(null);
    const activeRace = getCurrentRace();

    showDialog(
        "paused",
        "Paused",
        "<p>" +
            activeRace.course.courseName +
            " · " +
            getCurrentGameModeName() +
            "</p>" +
            createPrimaryButtonMarkup("resume", "Resume", "start") +
            createSecondaryButtonMarkup("retry", "Restart", "repeat") +
            createSecondaryButtonMarkup(
                "muteInRace",
                audioManager.enabled ? "Mute sound" : "Enable sound",
                audioManager.enabled ? "sound" : "mute",
            ) +
            createSecondaryButtonMarkup("quit", "Main menu", "home"),
        "narrow",
    );

    getRequiredElement("resume").onclick = resumeFromPauseButton;
    getRequiredElement("retry").onclick = beginRace;
    getRequiredElement("quit").onclick = returnToMainMenuFromPause;
    getRequiredElement("muteInRace").onclick = toggleAudio;
}

function resumeFromPauseButton(): void {
    playTapSound();
    resumeRace();
}

function returnToMainMenuFromPause(): void {
    playTapSound();
    showMainMenu();
}

function resumeRace(): void {
    if (screenState !== "paused") {
        return;
    }

    resetInputState();
    dismissDialog();
    screenState = resumeScreenState;
    previousAnimationTimestampMilliseconds = performance.now();
    audioManager.resumeAudioContext();
}

function finishRace(): void {
    screenState = "coast";
    coastDurationSeconds = 0;
    audioManager.playSoundEffect("finish");
    resetInputState();
    const activeRace = getCurrentRace();
    uiElements.callout.textContent = isEndlessRunMode()
        ? "OUT"
        : isTimeTrialMode()
          ? "TIME"
          : formatOrdinalRank(activeRace.finishingPosition).toUpperCase();
    uiElements.callout.style.fontSize = "clamp(60px,10vw,132px)";
    uiElements.hint.textContent = "";
    uiElements.notice.textContent = isEndlessRunMode() ? "Shields depleted" : "FINISH";
}
function showRaceResults(): void {
    screenState = "results";
    audioManager.updateEngineSound(null);
    uiElements.callout.style.fontSize = "";
    const activeRace = getCurrentRace();

    if (isEndlessRunMode()) {
        showEndlessRunResults(activeRace);
        return;
    }

    const wasUnlockedBeforeRace: boolean[] = [];

    for (let paintIndex = 0; paintIndex < shipPaints.length; paintIndex++) {
        wasUnlockedBeforeRace.push(hasUnlockedShipPaint(paintIndex));
    }

    const isFirstPlaceFinish = !isTimeTrialMode() && activeRace.finishingPosition === 1;
    const courseRecord = (courseTimes[selectedCourseIndex] ??= {});
    const recordType: "trial" | "race" = isTimeTrialMode() ? "trial" : "race";
    const previousBestTime = courseRecord[recordType];

    if (!previousBestTime || activeRace.elapsedTime < previousBestTime) {
        courseRecord[recordType] = activeRace.elapsedTime;

        if (isTimeTrialMode()) {
            ghostSamplesByCourse[selectedCourseIndex] = activeRace.recordedSamples;
        }
    }

    if (!isTimeTrialMode()) {
        courseRecord.place = minimum(courseRecord.place || 6, activeRace.finishingPosition);
    }

    savedGameData.finished = true;

    if (isFirstPlaceFinish) {
        savedGameData.won = true;
        savedGameData.wins = (savedGameData.wins || 0) + 1;
    }

    if (activeRace.gateHits >= 15) {
        savedGameData.expert = true;
    }

    savedGameData.streak = maximum(savedGameData.streak || 0, activeRace.bestStreak);
    savedGameData.speed = maximum(
        savedGameData.speed || 0,
        roundToNearestInteger(activeRace.highestSpeed * 3.6),
    );
    saveGameData();

    const newlyUnlockedPaintNames: string[] = [];

    for (let paintIndex = 0; paintIndex < shipPaints.length; paintIndex++) {
        if (!wasUnlockedBeforeRace[paintIndex] && hasUnlockedShipPaint(paintIndex)) {
            newlyUnlockedPaintNames.push(shipPaints[paintIndex].paintName);
        }
    }

    const resultTitle = isTimeTrialMode()
        ? "Trial complete"
        : isFirstPlaceFinish
          ? "Victory"
          : formatOrdinalRank(activeRace.finishingPosition) + " place";
    const resultTip = isTimeTrialMode()
        ? "Race again to chase your fastest ghost."
        : isFirstPlaceFinish
          ? "You beat the fleet. Try a time trial for a clean run."
          : "Center each gate and hold boost to use a full charge.";

    showDialog(
        "results",
        resultTitle,
        '<span class="kicker">' +
            activeRace.course.courseName +
            " · " +
            formatPreviousRaceTime(previousBestTime, activeRace.elapsedTime) +
            "</span>" +
            '<div class="results"><div><small>Time</small><b>' +
            formatRaceTime(activeRace.elapsedTime) +
            "</b></div><div><small>Gates</small><b>" +
            activeRace.gateHits +
            " / " +
            activeRace.course.gateCount +
            "</b></div><div><small>Top speed</small><b>" +
            roundToNearestInteger(activeRace.highestSpeed * 3.6) +
            " km/h</b></div></div>" +
            createUnlockedPaintMessage(newlyUnlockedPaintNames) +
            "<p>" +
            resultTip +
            "</p>" +
            createPrimaryButtonMarkup(
                "again",
                isTimeTrialMode() ? "Chase ghost" : "Race again",
                "repeat",
            ) +
            '<div class="options"><button id="homeAgain">' +
            createIconMarkup("home") +
            'Menu</button><button id="newCourse">' +
            createIconMarkup("route") +
            "Next course</button></div>",
        "",
        false,
    );

    getRequiredElement("again").onclick = beginRace;
    getRequiredElement("homeAgain").onclick = returnToMainMenuFromResults;
    getRequiredElement("newCourse").onclick = beginNextCourse;
}

function showEndlessRunResults(activeRace: Race): void {
    const previousHighScore = savedGameData.high || 0;
    savedGameData.high = maximum(previousHighScore, activeRace.score);
    savedGameData.streak = maximum(savedGameData.streak || 0, activeRace.bestStreak);
    savedGameData.speed = maximum(
        savedGameData.speed || 0,
        roundToNearestInteger(activeRace.highestSpeed * 3.6),
    );

    const hasUnlockedExpertPaint = !savedGameData.expert && activeRace.gateHits >= 15;

    if (hasUnlockedExpertPaint) {
        savedGameData.expert = true;
    }

    saveGameData();
    showDialog(
        "results",
        "Rift run",
        '<span class="kicker">' +
            (activeRace.score > previousHighScore
                ? "New record"
                : "Best · " + previousHighScore.toLocaleString()) +
            '</span><div class="results"><div><small>Score</small><b>' +
            activeRace.score.toLocaleString() +
            "</b></div><div><small>Gates</small><b>" +
            activeRace.gateHits +
            "</b></div><div><small>Portals</small><b>" +
            activeRace.course.endlessSectorIndex +
            "</b></div></div><p>" +
            (hasUnlockedExpertPaint ? "Glacier paint unlocked. " : "") +
            "Each portal restores one shield. Boost through a gate to double its points.</p>" +
            createPrimaryButtonMarkup("again", "New run", "repeat") +
            createSecondaryButtonMarkup("homeAgain", "Menu", "home"),
        "",
        false,
    );

    getRequiredElement("again").onclick = beginRace;
    getRequiredElement("homeAgain").onclick = returnToMainMenuFromResults;
}

function formatPreviousRaceTime(
    previousBestTime: number | undefined,
    currentRaceTime: number,
): string {
    if (!previousBestTime) {
        return "First finish";
    }

    if (previousBestTime > currentRaceTime) {
        return "New record";
    }

    return "Best " + formatRaceTime(previousBestTime);
}

function createUnlockedPaintMessage(unlockedPaintNames: string[]): string {
    if (unlockedPaintNames.length === 0) {
        return "";
    }

    return '<p class="gold">New paint unlocked · ' + unlockedPaintNames.join(" · ") + "</p>";
}

function returnToMainMenuFromResults(): void {
    playTapSound();
    showMainMenu();
}

function beginNextCourse(): void {
    changeSelectedCourse(1);
    beginRace();
}
function updateRaceHud(): void {
    const activeRace = getCurrentRace();
    const playerShip = activeRace.ship;
    const activeCourse = activeRace.course;
    const isEndlessRun = isEndlessRunMode();

    if (isEndlessRun) {
        uiElements.position.textContent = activeRace.score.toLocaleString();
    } else if (!isTimeTrialMode()) {
        uiElements.position.textContent = String(activeRace.finishingPosition);
    } else if (activeRace.ghostShip) {
        const relativeGhostDistance =
            playerShip.distanceAlongCourse - activeRace.ghostShip.distanceAlongCourse;
        const directionSymbol = relativeGhostDistance >= 0 ? "+" : "−";
        uiElements.position.textContent =
            directionSymbol + roundToNearestInteger(absoluteValue(relativeGhostDistance)) + " m";
    } else {
        uiElements.position.textContent = "Solo";
    }

    uiElements.clock.textContent = formatRaceTime(activeRace.elapsedTime);
    uiElements.raceName.textContent = activeCourse.courseName;

    if (isEndlessRun) {
        uiElements.distance.textContent = "Rift " + (activeCourse.endlessSectorIndex + 1);
    } else {
        uiElements.distance.textContent =
            maximum(
                0,
                roundToNearestInteger(activeCourse.courseLength - playerShip.distanceAlongCourse),
            ) + " m";
    }

    uiElements.kmh.textContent = String(
        roundToNearestInteger(playerShip.forwardSpeed * METERS_PER_SECOND_TO_KILOMETERS_PER_HOUR),
    );
    uiElements.gates.textContent = isEndlessRun
        ? "♦".repeat(activeRace.remainingShields) +
          "♢".repeat(MAXIMUM_SHIELD_COUNT - activeRace.remainingShields)
        : activeRace.gateHits + " / " + activeCourse.gateCount;

    if (isEndlessRun) {
        uiElements.chain.textContent =
            activeRace.gateHits + (activeRace.gateHits === 1 ? " gate" : " gates");
    } else if (activeRace.currentStreak > 1) {
        uiElements.chain.textContent = activeRace.currentStreak + " in a row";
    } else {
        uiElements.chain.textContent = "";
    }

    uiElements.fuel.style.width = activeRace.boostCharge + "%";
    uiElements.fuel.style.background =
        activeRace.boostCharge >= 99.99 ? "var(--gold)" : "var(--aqua)";
    uiElements.chargeLabel.textContent =
        activeRace.boostDuration > 0
            ? "Boosting"
            : activeRace.boostCharge >= 99.99
              ? "Ready"
              : "Boost";
    uiElements.boost.classList.toggle("ready", activeRace.boostCharge >= 99.99);

    const progressMarkerElements = uiElements.line.children;
    const playerProgressMarker = progressMarkerElements.item(0);

    if (playerProgressMarker instanceof HTMLElement) {
        playerProgressMarker.style.left =
            clampToRange(playerShip.distanceAlongCourse / activeCourse.courseLength) * 100 + "%";
    }

    let rivalMarkerIndex = 1;

    for (const rivalShip of activeRace.rivalShips) {
        const rivalProgressMarker = progressMarkerElements.item(rivalMarkerIndex);

        if (rivalProgressMarker instanceof HTMLElement) {
            rivalProgressMarker.style.left =
                clampToRange(rivalShip.distanceAlongCourse / activeCourse.courseLength) * 100 + "%";
        }

        rivalMarkerIndex++;
    }

    if (activeRace.ghostShip) {
        const ghostProgressMarker = progressMarkerElements.item(rivalMarkerIndex);

        if (ghostProgressMarker instanceof HTMLElement) {
            ghostProgressMarker.style.left =
                clampToRange(activeRace.ghostShip.distanceAlongCourse / activeCourse.courseLength) *
                    100 +
                "%";
        }
    }

    const playerProgressPercentage =
        clampToRange(playerShip.distanceAlongCourse / activeCourse.courseLength) * 100 + "%";
    uiElements.line.style.background =
        "linear-gradient(to right,#ffdb19 " +
        playerProgressPercentage +
        ",#cde4eb77 " +
        playerProgressPercentage +
        ")";

    uiElements.notice.textContent =
        activeRace.elapsedTime < raceNoticeExpirationSeconds
            ? raceNoticeText
            : activeRace.draftStrength > 0.72
              ? "Slipstream"
              : "";
    uiElements.notice.style.color =
        activeRace.elapsedTime < raceNoticeExpirationSeconds ? raceNoticeColor : "#c1ffff";

    updateRaceHint(activeRace);
}

function updateRaceHint(activeRace: Race): void {
    if (isEndlessRunMode() && activeRace.elapsedTime > 2.35 && activeRace.elapsedTime < 6.5) {
        uiElements.hint.textContent = "Each miss costs one shield";
        return;
    }

    if (screenState === "count" || activeRace.elapsedTime < 2.35) {
        uiElements.hint.textContent = isTouchInputAvailable()
            ? "Hold left or right to steer"
            : "A / D or arrow keys to steer";
        return;
    }

    if (activeRace.boostCharge > 99.99 && activeRace.boostDuration <= 0) {
        uiElements.hint.textContent = isTouchInputAvailable()
            ? "Tap the bolt to boost"
            : "Space to boost";
        return;
    }

    if (activeRace.jumpCount === 0 && hasUpcomingJumpRamp(activeRace)) {
        uiElements.hint.textContent = "Aim for the gold ramp";
        return;
    }

    uiElements.hint.textContent = "";
}

function hasUpcomingJumpRamp(activeRace: Race): boolean {
    const playerDistance = activeRace.ship.distanceAlongCourse;

    for (const jumpRamp of activeRace.course.jumpRamps) {
        const distanceToRamp = jumpRamp.distanceAlongCourse - playerDistance;

        if (distanceToRamp < 90 && distanceToRamp > 6) {
            return true;
        }
    }

    return false;
}

function hasActivePointerControl(controlName: string): boolean {
    for (const activeControl of activePointerControls.values()) {
        if (activeControl === controlName) {
            return true;
        }
    }

    return false;
}

function getPlayerInput(): PlayerInput {
    const isLeftSteering =
        heldKeyboardKeys.has("KeyA") ||
        heldKeyboardKeys.has("ArrowLeft") ||
        hasActivePointerControl("left");
    const isRightSteering =
        heldKeyboardKeys.has("KeyD") ||
        heldKeyboardKeys.has("ArrowRight") ||
        hasActivePointerControl("right");
    let steeringInput = Number(isRightSteering) - Number(isLeftSteering);

    if (customSteering && steeringInput === 0) {
        const lateralSteeringError =
            customSteering.targetLateralPosition - getCurrentRace().ship.lateralPosition;
        steeringInput = clampToRange(
            lateralSteeringError * 0.44,
            -MAXIMUM_STEERING_INPUT,
            MAXIMUM_STEERING_INPUT,
        );
    }

    const isBoosting =
        boostTapDurationSeconds > 0 ||
        heldKeyboardKeys.has("Space") ||
        heldKeyboardKeys.has("ShiftLeft") ||
        heldKeyboardKeys.has("ShiftRight") ||
        hasActivePointerControl("boost");

    return { steeringInput, isBoosting };
}

function advanceGameState(deltaSeconds: number): void {
    const activeRace = getCurrentRace();

    if (screenState === "count") {
        countdownSeconds -= deltaSeconds;
        const countdownNumber = Math.ceil(countdownSeconds);

        if (countdownNumber !== previousCountdownNumber) {
            previousCountdownNumber = countdownNumber;
            uiElements.callout.textContent = countdownNumber > 0 ? String(countdownNumber) : "GO";
            audioManager.playSoundEffect(countdownNumber > 0 ? "tick" : "start");
        }

        if (countdownSeconds <= 0) {
            screenState = "racing";
            countdownSeconds = 0;
        }
    } else if (screenState === "racing") {
        const playerInput = getPlayerInput();
        boostTapDurationSeconds = maximum(0, boostTapDurationSeconds - deltaSeconds);
        simulationTimeAccumulatorSeconds += deltaSeconds;

        while (
            simulationTimeAccumulatorSeconds >= simulationStepSeconds &&
            !activeRace.isFinished
        ) {
            activeRace.advanceSimulation(
                simulationStepSeconds,
                playerInput.steeringInput,
                playerInput.isBoosting,
            );
            simulationTimeAccumulatorSeconds -= simulationStepSeconds;
        }

        if (activeRace.elapsedTime > 0.7) {
            uiElements.callout.textContent = "";
        }
    } else if (screenState === "coast") {
        coastDurationSeconds += deltaSeconds;

        if (coastDurationSeconds > 1.27) {
            showRaceResults();
            return;
        }
    }

    if (screenState === "count" || screenState === "racing") {
        updateRaceHud();
    }

    const renderer = getActiveRenderer();
    renderer.render(
        activeRace,
        animationElapsedSeconds,
        countdownSeconds / COUNTDOWN_DURATION_SECONDS,
        prefersReducedMotion,
    );
    drawGameEffects(renderer, activeRace, animationElapsedSeconds, prefersReducedMotion);
    audioManager.updateEngineSound(screenState === "coast" ? null : activeRace.ship);

    if (activeRace.isFinished && screenState === "racing") {
        finishRace();
    }
}

function getActiveRenderer(): WebGLRenderer | SoftwareRenderer {
    if (!activeRenderer) {
        throw new Error("The race renderer has not been initialized.");
    }

    return activeRenderer;
}

const FRAME_DELTA_SECONDS_LIMIT = 0.09;
const FRAME_TIME_SLOW_THRESHOLD_MILLISECONDS = 27;
const FRAME_TIME_SLOW_SAMPLE_LIMIT = 64;
const MINIMUM_RENDER_SCALE = 0.55;
const RENDER_SCALE_REDUCTION = 0.8;
let averageFrameTimeMilliseconds = 16;
let slowFrameCount = 0;

function renderAnimationFrame(animationTimestampMilliseconds: number): void {
    const elapsedFrameMilliseconds = maximum(
        0,
        animationTimestampMilliseconds - previousAnimationTimestampMilliseconds,
    );
    const deltaSeconds = minimum(FRAME_DELTA_SECONDS_LIMIT, elapsedFrameMilliseconds * 0.001);
    previousAnimationTimestampMilliseconds = animationTimestampMilliseconds;
    animationElapsedSeconds += deltaSeconds;

    if (screenState === "menu") {
        if (activeDialogName === "hangar" && hangarRenderer) {
            if (!isShipBeingDragged && !prefersReducedMotion) {
                shipDisplayAngleRadians += deltaSeconds * 0.16;
            }

            hangarRenderer.renderHangarShip(
                shipPaints[pendingPaintIndex].paintColor,
                shipDisplayAngleRadians,
                animationElapsedSeconds,
            );
        }

        if (
            activeDialogName === "" &&
            !prefersReducedMotion &&
            animationElapsedSeconds > speedParticlePhaseSeconds
        ) {
            drawSpeedParticles(animationElapsedSeconds);
            speedParticlePhaseSeconds = animationElapsedSeconds + 1 / 30;
        }
    } else if (screenState === "count" || screenState === "racing" || screenState === "coast") {
        averageFrameTimeMilliseconds = interpolateLinearly(
            averageFrameTimeMilliseconds,
            elapsedFrameMilliseconds,
            0.036,
        );

        const renderer = getActiveRenderer();

        if (
            averageFrameTimeMilliseconds > FRAME_TIME_SLOW_THRESHOLD_MILLISECONDS &&
            ++slowFrameCount > FRAME_TIME_SLOW_SAMPLE_LIMIT &&
            renderer.scale > MINIMUM_RENDER_SCALE
        ) {
            renderer.scale = maximum(MINIMUM_RENDER_SCALE, renderer.scale * RENDER_SCALE_REDUCTION);
            slowFrameCount = 0;
            averageFrameTimeMilliseconds = 16;
        }

        advanceGameState(deltaSeconds);
    }

    window.requestAnimationFrame(renderAnimationFrame);
}
function openCourseSelectionFromButton(): void {
    playTapSound();
    showCourseSelectionDialog();
}

function openHangarFromButton(): void {
    playTapSound();
    showHangar();
}

function openInstructionsFromButton(): void {
    playTapSound();
    showInstructions();
}

function openRecordsFromButton(): void {
    playTapSound();
    showPersonalRecords();
}

function selectPreviousCourseFromButton(): void {
    changeSelectedCourse(-1);
}

function selectNextCourseFromButton(): void {
    changeSelectedCourse(1);
}

function pauseFromButton(): void {
    playTapSound();
    pauseRace();
}

function handleFullscreenChange(): void {
    setAccessibleControlName(
        uiElements.expand,
        document.fullscreenElement ? "small" : "full",
        document.fullscreenElement ? "Exit fullscreen" : "Fullscreen",
    );
}

function handleOverlayClick(event: MouseEvent): void {
    if (event.target !== uiElements.overlay || activeDialogName === "results") {
        return;
    }

    if (activeDialogName === "paused") {
        resumeRace();
    } else {
        dismissDialog();
    }
}

function handleWindowBlur(): void {
    resetInputState();

    if (screenState === "racing" || screenState === "count") {
        pauseRace();
    }
}

function handleDocumentVisibilityChange(): void {
    if (document.hidden) {
        resetInputState();
        pauseRace();
    }
}

function handleGameKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey) {
        return;
    }

    const keyboardCode = event.code;

    if (keyboardCode === "KeyM" && !event.repeat) {
        toggleAudio();
        return;
    }

    if (keyboardCode === "KeyF" && !event.repeat) {
        toggleFullscreen();
        return;
    }

    if (activeDialogName !== "") {
        handleDialogKeyDown(event);
        return;
    }

    if (screenState === "menu") {
        if (keyboardCode === "ArrowRight" || keyboardCode === "ArrowLeft") {
            changeSelectedCourse(keyboardCode === "ArrowRight" ? 1 : -1);
        }

        if (
            (keyboardCode === "Enter" || keyboardCode === "Space") &&
            !event.repeat &&
            document.activeElement?.tagName !== "BUTTON"
        ) {
            event.preventDefault();
            beginRace();
        }

        return;
    }

    if (screenState !== "count" && screenState !== "racing") {
        return;
    }

    if (!isRaceControlKey(keyboardCode)) {
        return;
    }

    event.preventDefault();
    heldKeyboardKeys.add(keyboardCode);

    if (keyboardCode === "Space" && !event.repeat) {
        boostTapDurationSeconds = 0.23;
    }

    if ((keyboardCode === "Escape" || keyboardCode === "KeyP") && !event.repeat) {
        pauseRace();
    }
}

function handleDialogKeyDown(event: KeyboardEvent): void {
    const keyboardCode = event.code;

    if (keyboardCode === "Escape" && !event.repeat) {
        if (screenState === "paused") {
            resumeRace();
        } else if (screenState === "results") {
            showMainMenu();
        } else {
            dismissDialog();
        }
    }

    if (keyboardCode === "KeyP" && screenState === "paused" && !event.repeat) {
        resumeRace();
    }

    if (keyboardCode === "Enter" && document.activeElement === uiElements.panel) {
        event.preventDefault();
        uiElements.panel.querySelector<HTMLElement>(".primary:not([disabled])")?.click();
    }
}

function isRaceControlKey(keyboardCode: string): boolean {
    return (
        keyboardCode === "KeyA" ||
        keyboardCode === "ArrowLeft" ||
        keyboardCode === "KeyD" ||
        keyboardCode === "ArrowRight" ||
        keyboardCode === "Space" ||
        keyboardCode === "ShiftLeft" ||
        keyboardCode === "ShiftRight" ||
        keyboardCode === "Escape" ||
        keyboardCode === "KeyP"
    );
}

function handleGameKeyUp(event: KeyboardEvent): void {
    heldKeyboardKeys.delete(event.code);
}

function handleControlPointerDown(event: PointerEvent): void {
    const controlElement = event.currentTarget;

    if (!(controlElement instanceof HTMLElement)) {
        return;
    }

    const pointerControlName = controlElement.id;
    event.preventDefault();
    controlElement.setPointerCapture(event.pointerId);
    activePointerControls.set(event.pointerId, pointerControlName);
    controlElement.classList.add("pressed");

    if (pointerControlName === "boost") {
        boostTapDurationSeconds = 0.28;
    }
}

function handleControlPointerEnd(event: PointerEvent): void {
    activePointerControls.delete(event.pointerId);

    const controlElement = event.currentTarget;

    if (controlElement instanceof HTMLElement) {
        controlElement.classList.remove("pressed");
    }
}

function handleHudPointerDown(event: PointerEvent): void {
    if (event.target instanceof Element && event.target.closest("button")) {
        return;
    }

    if (customSteering || !currentRace || event.button !== 0) {
        return;
    }

    uiElements.hud.setPointerCapture(event.pointerId);
    const playerLateralPosition = currentRace.ship.lateralPosition;
    customSteering = {
        pointerId: event.pointerId,
        startPointerClientX: event.clientX,
        startingLateralPosition: playerLateralPosition,
        targetLateralPosition: playerLateralPosition,
    };
}

function handleHudPointerMove(event: PointerEvent): void {
    if (!customSteering || event.pointerId !== customSteering.pointerId) {
        return;
    }

    const pointerDeltaX = event.clientX - customSteering.startPointerClientX;
    const pointerScaleWidth = minimum(innerWidth, STEERING_DRAG_REFERENCE_WIDTH);
    const desiredLateralPosition =
        customSteering.startingLateralPosition +
        (pointerDeltaX * STEERING_DRAG_SCALE) / pointerScaleWidth;
    customSteering.targetLateralPosition = clampToRange(
        desiredLateralPosition,
        -STEERING_DRAG_RANGE,
        STEERING_DRAG_RANGE,
    );
}

function handleHudPointerEnd(event: PointerEvent): void {
    if (customSteering && event.pointerId === customSteering.pointerId) {
        customSteering = null;
    }
}

function handleWebGlContextLost(event: Event): void {
    event.preventDefault();
    pauseRace();
}

function handleWebGlContextRestored(): void {
    activeRenderer = new WebGLRenderer(getRequiredCanvasElement("scene"));
}

function connectGameInterface(): void {
    updateCourseSelectionDisplay();
    updateAudioToggleControl();
    uiElements.race.onclick = beginRace;
    uiElements.track.onclick = openCourseSelectionFromButton;
    uiElements.modeButton.onclick = openCourseSelectionFromButton;
    uiElements.prev.onclick = selectPreviousCourseFromButton;
    uiElements.nextTrack.onclick = selectNextCourseFromButton;
    uiElements.hangar.onclick = openHangarFromButton;
    uiElements.controls.onclick = openInstructionsFromButton;
    uiElements.audio.onclick = toggleAudio;
    uiElements.expand.onclick = toggleFullscreen;
    uiElements.records.onclick = openRecordsFromButton;

    if (!document.fullscreenEnabled) {
        uiElements.expand.hidden = true;
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    uiElements.overlay.onclick = handleOverlayClick;
    uiElements.pauseButton.onclick = pauseFromButton;
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("visibilitychange", handleDocumentVisibilityChange);
    document.addEventListener("keydown", handleGameKeyDown);
    document.addEventListener("keyup", handleGameKeyUp);

    for (const pointerControlName of ["left", "right", "boost"]) {
        const pointerControlElement = getRequiredElement(pointerControlName);
        pointerControlElement.addEventListener("pointerdown", handleControlPointerDown);
        pointerControlElement.addEventListener("pointercancel", handleControlPointerEnd);
        pointerControlElement.addEventListener("pointerup", handleControlPointerEnd);
        pointerControlElement.addEventListener("lostpointercapture", handleControlPointerEnd);
    }

    uiElements.hud.addEventListener("pointerdown", handleHudPointerDown);
    uiElements.hud.addEventListener("pointermove", handleHudPointerMove);
    uiElements.hud.addEventListener("pointerup", handleHudPointerEnd);
    uiElements.hud.addEventListener("pointercancel", handleHudPointerEnd);
    uiElements.hud.addEventListener("lostpointercapture", handleHudPointerEnd);
    uiElements.scene.addEventListener("webglcontextlost", handleWebGlContextLost);
    uiElements.scene.addEventListener("webglcontextrestored", handleWebGlContextRestored);
    window.requestAnimationFrame(renderAnimationFrame);
}

connectGameInterface();
