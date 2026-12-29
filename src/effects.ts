import { rivalNames } from "./race.ts";
import type { Race, Ship } from "./race.ts";
import { sprayParticleSeeds } from "./graphics.ts";
import { SoftwareRenderer } from "./software-renderer.ts";
import type { SceneRenderOperation, WebGLRenderer } from "./graphics.ts";
import {
    absoluteValue,
    clampToRange,
    cosine,
    maximum,
    minimum,
    interpolateLinearly,
    PI_RADIANS,
    roundToNearestInteger,
    sine,
    FULL_TURN_RADIANS,
} from "./math.ts";

type ProjectedPoint = [
    screenPositionX: number,
    screenPositionY: number,
    pixelScale: number,
    distance: number,
];

interface AudioVoice {
    oscillator: OscillatorNode;
    frequencyMultiplier: number;
}

const effectsCanvasElement = document.getElementById("spray");
if (!(effectsCanvasElement instanceof HTMLCanvasElement)) {
    throw new Error("The spray canvas is missing from the document.");
}

const effectsCanvas = effectsCanvasElement;
function getEffectsContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
    const renderingContext = canvas.getContext("2d");
    if (!renderingContext) {
        throw new Error("The browser could not create a 2D context for the spray canvas.");
    }

    return renderingContext;
}
const effectsContext = getEffectsContext(effectsCanvas);

let viewportWidth = 0;
let viewportHeight = 0;

function resizeEffectsCanvas(): void {
    const pixelRatio = minimum(devicePixelRatio, 1.6);
    const nextViewportWidth = innerWidth;
    const nextViewportHeight = innerHeight;

    if (viewportWidth !== nextViewportWidth || viewportHeight !== nextViewportHeight) {
        viewportWidth = nextViewportWidth;
        viewportHeight = nextViewportHeight;
        effectsCanvas.width = roundToNearestInteger(viewportWidth * pixelRatio);
        effectsCanvas.height = roundToNearestInteger(viewportHeight * pixelRatio);
        effectsContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    }

    effectsContext.clearRect(0, 0, viewportWidth, viewportHeight);
}

function drawGlow(
    screenPositionX: number,
    screenPositionY: number,
    radius: number,
    opacity: number,
    colorChannels = "77,235,255",
): void {
    const glowGradient = effectsContext.createRadialGradient(
        screenPositionX,
        screenPositionY,
        0,
        screenPositionX,
        screenPositionY,
        radius,
    );
    glowGradient.addColorStop(0, "rgba(" + colorChannels + "," + opacity + ")");
    glowGradient.addColorStop(0.32, "rgba(" + colorChannels + "," + opacity * 0.52 + ")");
    glowGradient.addColorStop(1, "rgba(" + colorChannels + ",0)");
    effectsContext.fillStyle = glowGradient;
    effectsContext.fillRect(
        screenPositionX - radius,
        screenPositionY - radius,
        2 * radius,
        2 * radius,
    );
}

function drawSpeedParticles(elapsedSeconds: number): void {
    resizeEffectsCanvas();
    if (viewportWidth < viewportHeight) return;

    effectsContext.globalCompositeOperation = "lighter";
    for (let particleIndex = 0; particleIndex < 126; particleIndex++) {
        const [sideDirection, phase, lateralOffset, particleScale, speedMultiplier] =
            sprayParticleSeeds[particleIndex];
        const progress = (elapsedSeconds * (0.18 + 0.22 * speedMultiplier) + phase) % 1;
        const screenPositionX = viewportWidth * (0.49 - 0.31 * progress + lateralOffset * 0.18);
        const screenPositionY =
            viewportHeight *
            (0.65 +
                0.02 * lateralOffset -
                0.17 * progress +
                0.24 * progress * progress +
                sideDirection * particleScale * 0.17);

        effectsContext.fillStyle =
            "rgba(168,222,246," + sine(PI_RADIANS * progress) * 0.6 * particleScale + ")";
        effectsContext.beginPath();
        effectsContext.arc(
            screenPositionX,
            screenPositionY,
            particleScale * 1.45,
            0,
            FULL_TURN_RADIANS,
        );
        effectsContext.fill();
    }
    effectsContext.globalCompositeOperation = "source-over";
}

function projectWorldPosition(
    renderer: WebGLRenderer | SoftwareRenderer,
    worldPositionX: number,
    worldPositionY: number,
    worldPositionZ: number,
): ProjectedPoint | null {
    if (renderer instanceof SoftwareRenderer) {
        return renderer.projectToScreen(worldPositionX, worldPositionY, worldPositionZ);
    }

    return renderer.projectToScreen(
        worldPositionX,
        worldPositionY,
        worldPositionZ,
        viewportWidth,
        viewportHeight,
    );
}

function drawShipNameLabel(
    screenPositionX: number,
    screenPositionY: number,
    displayName: string,
    isGhostShip: boolean,
): void {
    const fontSize = clampToRange(viewportWidth / 130, 10, 15);
    effectsContext.font = "800 italic " + fontSize + "px Arial";
    effectsContext.textAlign = "center";
    effectsContext.fillStyle = "rgba(0,21,41,.58)";
    const labelWidth = effectsContext.measureText(displayName).width;
    effectsContext.fillRect(
        screenPositionX - labelWidth * 0.5 - 7,
        screenPositionY - fontSize * 1.1,
        labelWidth + 14,
        fontSize * 1.43,
    );
    effectsContext.fillStyle = isGhostShip ? "#6cffff" : "#fff";
    effectsContext.fillText(displayName, screenPositionX, screenPositionY);
    effectsContext.beginPath();
    effectsContext.moveTo(screenPositionX - 4, screenPositionY + 7);
    effectsContext.lineTo(screenPositionX + 4, screenPositionY + 7);
    effectsContext.lineTo(screenPositionX, screenPositionY + 11);
    effectsContext.fill();
}

function drawShipEnginePlumes(
    renderer: WebGLRenderer | SoftwareRenderer,
    race: Race,
    renderItem: SceneRenderOperation,
    elapsedSeconds: number,
): void {
    const ship = renderItem.ship;
    const worldPositionX = renderItem.worldPositionX;
    const worldPositionY = renderItem.worldPositionY;
    const worldPositionZ = renderItem.worldPositionZ;
    const yawAngleRadians = renderItem.yawAngleRadians;
    const rollAngleRadians = renderItem.rollAngleRadians;
    const modelScale = renderItem.modelScale;
    const playerShip = race.ship;
    const isPlayerShip = ship === playerShip;
    const isGhostShip = ship.rivalIndex === 6;
    const projectedShipPosition = projectWorldPosition(
        renderer,
        worldPositionX,
        worldPositionY,
        worldPositionZ,
    );

    if (
        !projectedShipPosition ||
        (!isPlayerShip && projectedShipPosition[3] < 7) ||
        projectedShipPosition[3] > 104
    ) {
        return;
    }

    const engineStrength = clampToRange(ship.forwardSpeed / 43);
    const sineOfYaw = sine(yawAngleRadians);
    const cosineOfYaw = cosine(yawAngleRadians);

    function projectShipLocalOffset(
        localPositionX: number,
        localPositionY: number,
        localPositionZ: number,
    ): ProjectedPoint | null {
        const localRotatedX =
            localPositionX * modelScale * cosine(rollAngleRadians) -
            (localPositionY - localPositionZ * sine(ship.pitchAngleRadians)) *
                modelScale *
                sine(rollAngleRadians);
        const localRotatedY =
            localPositionX * modelScale * sine(rollAngleRadians) +
            (localPositionY - localPositionZ * sine(ship.pitchAngleRadians)) *
                modelScale *
                cosine(rollAngleRadians);
        const localRotatedZ =
            (localPositionZ * cosine(ship.pitchAngleRadians) +
                localPositionY * sine(ship.pitchAngleRadians)) *
            modelScale;

        return projectWorldPosition(
            renderer,
            worldPositionX + cosineOfYaw * localRotatedX + sineOfYaw * localRotatedZ,
            worldPositionY + localRotatedY,
            worldPositionZ - sineOfYaw * localRotatedX + cosineOfYaw * localRotatedZ,
        );
    }

    if (!isPlayerShip && projectedShipPosition[3] < 62 && projectedShipPosition[3] > 12) {
        const labelAnchor = projectShipLocalOffset(0, 1.6, 0);
        if (labelAnchor) {
            const displayName = isGhostShip ? "BEST" : rivalNames[ship.rivalIndex];
            drawShipNameLabel(labelAnchor[0], labelAnchor[1] - 12, displayName, isGhostShip);
        }
    }

    if (isGhostShip) return;

    effectsContext.save();
    effectsContext.globalCompositeOperation = "lighter";
    for (const nozzleSide of [-1, 1]) {
        const nozzlePosition = projectShipLocalOffset(nozzleSide * 0.86, 0.04, -2.43);
        if (!nozzlePosition) continue;

        const nozzleScreenX = nozzlePosition[0];
        const nozzleScreenY = nozzlePosition[1];
        const nozzleRadius = nozzlePosition[2] * modelScale;
        const isBoosting = ship.boostDuration > 0;
        const plumeWidthMultiplier = isBoosting ? 1.39 : 1;
        const plumeLength = minimum(
            projectedShipPosition[3] * 0.56,
            2.48 + (isBoosting ? 9 : 4.17) * engineStrength,
        );
        const plumeEndPosition = projectShipLocalOffset(
            nozzleSide * 0.86,
            0.05,
            -2.43 - plumeLength,
        );
        if (!plumeEndPosition) continue;

        const plumeEndScreenX = plumeEndPosition[0];
        const plumeEndScreenY = plumeEndPosition[1];
        const flickerMultiplier = 0.98 + 0.17 * sine(elapsedSeconds * 80 + ship.rivalIndex);
        const plumeGradient = effectsContext.createLinearGradient(
            nozzleScreenX,
            nozzleScreenY,
            plumeEndScreenX,
            plumeEndScreenY,
        );
        const plumeColorChannels = isBoosting ? "66,181,255" : "35,155,255";

        plumeGradient.addColorStop(0, "rgba(" + plumeColorChannels + ",.84)");
        plumeGradient.addColorStop(0.48, "rgba(16,123,255,.44)");
        plumeGradient.addColorStop(1, "rgba(33,99,255,0)");
        effectsContext.fillStyle = plumeGradient;
        effectsContext.beginPath();
        effectsContext.moveTo(nozzleScreenX - nozzleRadius * 0.35, nozzleScreenY);
        effectsContext.lineTo(nozzleScreenX + nozzleRadius * 0.35, nozzleScreenY);
        effectsContext.lineTo(
            plumeEndScreenX + nozzleRadius * plumeWidthMultiplier,
            plumeEndScreenY + 2,
        );
        effectsContext.lineTo(
            plumeEndScreenX - nozzleRadius * plumeWidthMultiplier,
            plumeEndScreenY + 2,
        );
        effectsContext.fill();

        drawGlow(
            nozzleScreenX,
            nozzleScreenY,
            nozzleRadius * (0.98 + engineStrength * 0.4) * plumeWidthMultiplier * flickerMultiplier,
            0.7,
            "13,108,255",
        );
        drawGlow(nozzleScreenX, nozzleScreenY, nozzleRadius * 0.66, 0.64);
        if (!isPlayerShip && projectedShipPosition[3] < 13) continue;

        effectsContext.lineCap = "round";
        effectsContext.lineWidth = maximum(1, nozzleRadius * 0.05);
        const particleCount = isPlayerShip ? 16 : 4;
        for (let particleIndex = 0; particleIndex < particleCount; particleIndex++) {
            const [particleSide, particlePhase, , particleScale, particleSpeed] =
                sprayParticleSeeds[particleIndex + 8];
            const particleProgress =
                (elapsedSeconds * (3.5 + particleSpeed * 2) + particlePhase) % 1;
            const particleOrigin = projectShipLocalOffset(
                nozzleSide * 0.86 + particleSide * particleScale * 0.31,
                0.04,
                -2.42 - plumeLength * 0.64 * particleProgress,
            );

            if (!particleOrigin) continue;
            effectsContext.beginPath();
            effectsContext.moveTo(particleOrigin[0], particleOrigin[1]);
            effectsContext.lineTo(
                interpolateLinearly(particleOrigin[0], plumeEndScreenX, 0.22),
                interpolateLinearly(particleOrigin[1], plumeEndScreenY, 0.22),
            );
            effectsContext.strokeStyle = "rgba(79,226,255," + (1 - particleProgress) * 0.31 + ")";
            effectsContext.stroke();
        }
    }

    if (ship.verticalPosition < 1 && engineStrength > 0.04) {
        const sprayParticleCount = isPlayerShip ? 270 : 45;
        const splashFade = 1 - clampToRange(ship.verticalPosition);
        for (let particleIndex = 0; particleIndex < sprayParticleCount; particleIndex++) {
            const [sideDirection, phase, verticalOffset, particleScale, speedMultiplier] =
                sprayParticleSeeds[particleIndex];
            const particleProgress = (elapsedSeconds * (1.65 + speedMultiplier * 1.9) + phase) % 1;
            const trailingDistance = (isPlayerShip ? 7 : 10) * particleProgress;
            const lateralOffset = 1.36 + particleProgress * (2.4 + verticalOffset * 4.95);
            const splashArc = 4 * particleProgress * (1 - particleProgress);
            const projectedSprayPosition = projectWorldPosition(
                renderer,
                worldPositionX +
                    cosineOfYaw * sideDirection * lateralOffset -
                    sineOfYaw * trailingDistance,
                0.06 + splashArc * particleScale * particleScale * 2.25 * engineStrength,
                worldPositionZ -
                    cosineOfYaw * trailingDistance -
                    sineOfYaw * sideDirection * lateralOffset -
                    1.5,
            );

            if (
                !projectedSprayPosition ||
                projectedSprayPosition[3] < 1 ||
                projectedSprayPosition[1] > viewportHeight + 4
            ) {
                continue;
            }

            const sprayParticleScale = clampToRange(projectedSprayPosition[2] * 0.014, 0.55, 3.35);
            effectsContext.fillStyle =
                "rgba(190,236,255," +
                (0.19 + 0.67 * verticalOffset) *
                    splashFade *
                    engineStrength *
                    (1 - particleProgress * 0.67) +
                ")";
            effectsContext.beginPath();
            effectsContext.ellipse(
                projectedSprayPosition[0],
                projectedSprayPosition[1],
                sprayParticleScale * (0.65 + speedMultiplier),
                sprayParticleScale * 0.64,
                sideDirection * 0.45,
                0,
                FULL_TURN_RADIANS,
            );
            effectsContext.fill();
        }
    }
    effectsContext.restore();
}

function drawGameEffects(
    renderer: WebGLRenderer | SoftwareRenderer,
    race: Race,
    elapsedSeconds: number,
    isSteadyCamera: boolean,
): void {
    resizeEffectsCanvas();
    for (const renderItem of renderer.sceneRenderOperations) {
        drawShipEnginePlumes(renderer, race, renderItem, elapsedSeconds);
    }

    const targetGate = race.course.gates[race.nextGateIndex];
    const playerShip = race.ship;
    if (targetGate) {
        const projectedGatePosition = projectWorldPosition(
            renderer,
            targetGate.lateralPosition +
                race.course.centerlineOffsetAtDistance(targetGate.distanceAlongCourse),
            targetGate.centerHeight + 6.85,
            targetGate.distanceAlongCourse,
        );
        if (
            projectedGatePosition &&
            projectedGatePosition[3] > 14 &&
            projectedGatePosition[3] < 180
        ) {
            const screenPositionX = projectedGatePosition[0];
            const screenPositionY = projectedGatePosition[1] - 4;
            const gateScale = clampToRange(95 / projectedGatePosition[3], 0.68, 1.35);

            if (screenPositionX > 0 && screenPositionX < viewportWidth) {
                effectsContext.save();
                effectsContext.translate(screenPositionX, screenPositionY);
                effectsContext.scale(gateScale, gateScale);
                effectsContext.shadowColor = "#042c41";
                effectsContext.shadowBlur = 5;
                effectsContext.fillStyle = targetGate.isAerial ? "#ffe32d" : "#66ffff";
                effectsContext.strokeStyle = "#032b47";
                effectsContext.lineWidth = 1.65;
                effectsContext.beginPath();
                effectsContext.moveTo(-11, -15);
                effectsContext.lineTo(0, -10);
                effectsContext.lineTo(11, -15);
                effectsContext.lineTo(0, 0);
                effectsContext.closePath();
                effectsContext.fill();
                effectsContext.stroke();
                effectsContext.restore();
            }
        }
    }

    if (race.isEndlessRun && !isSteadyCamera) {
        const warpOpacity = maximum(
            race.warpDuration / 0.87,
            clampToRange(1 - (race.distanceRemaining - 75) / 43),
        );
        if (warpOpacity > 0) {
            effectsContext.fillStyle = "rgba(143,251,255," + warpOpacity + ")";
            effectsContext.fillRect(0, 0, viewportWidth, viewportHeight);
        }
    }
    if (isSteadyCamera) return;

    const isBoosting = playerShip.boostDuration > 0;
    if (playerShip.forwardSpeed > 32) {
        const speedParticleCount = isBoosting ? 73 : 24;
        for (let particleIndex = 0; particleIndex < speedParticleCount; particleIndex++) {
            const [, phase, lateralOffset, verticalOffset, speedMultiplier] =
                sprayParticleSeeds[particleIndex];
            const particleProgress = (phase + elapsedSeconds * (0.94 + speedMultiplier * 0.8)) % 1;
            const nearCenterOffset = 0.29 + 0.28 * particleProgress;
            const verticalOffsetFromCenter = (verticalOffset - 0.45) * 1.1;
            const farCenterOffset = nearCenterOffset + (isBoosting ? 0.17 : 0.069) * verticalOffset;

            effectsContext.beginPath();
            effectsContext.moveTo(
                viewportWidth * (0.5 + lateralOffset * nearCenterOffset),
                viewportHeight * (0.43 + verticalOffsetFromCenter * nearCenterOffset * 2),
            );
            effectsContext.lineTo(
                viewportWidth * (0.5 + lateralOffset * farCenterOffset),
                viewportHeight * (0.43 + verticalOffsetFromCenter * farCenterOffset * 2),
            );
            effectsContext.lineWidth = 0.35 + verticalOffset * 1.3;
            effectsContext.strokeStyle =
                "rgba(234,253,255," + particleProgress * (isBoosting ? 0.49 : 0.22) + ")";
            effectsContext.stroke();
        }
    }

    const screenFlashOpacity = maximum(race.flashDuration, race.screenShake, isBoosting ? 0.45 : 0);
    if (screenFlashOpacity > 0.025) {
        const flashGradient = effectsContext.createRadialGradient(
            viewportWidth * 0.5,
            viewportHeight * 0.52,
            viewportHeight * 0.19,
            viewportWidth * 0.5,
            viewportHeight * 0.52,
            Math.hypot(viewportWidth, viewportHeight) * 0.54,
        );
        flashGradient.addColorStop(0, "transparent");
        const flashColorChannels = race.impactDuration > 0 ? "255,45,9," : "2,225,255,";
        flashGradient.addColorStop(
            1,
            "rgba(" + flashColorChannels + screenFlashOpacity * 0.62 + ")",
        );
        effectsContext.fillStyle = flashGradient;
        effectsContext.fillRect(0, 0, viewportWidth, viewportHeight);
    }
}

// The engine layer combines filtered noise with speed-dependent turbine harmonics.
class AudioManager {
    enabled: boolean;
    audioContext: AudioContext | null = null;
    masterGain!: GainNode;
    engineGain!: GainNode;
    noiseBuffer!: AudioBuffer;
    waterFilter!: BiquadFilterNode;
    waterGain!: GainNode;
    voices: AudioVoice[] = [];

    constructor(enabled: boolean) {
        this.enabled = enabled;
    }

    resumeAudioContext(): void {
        if (!this.enabled) return;

        try {
            if (!this.audioContext) {
                const AudioContextConstructor =
                    window.AudioContext ||
                    (window as Window & { webkitAudioContext?: typeof AudioContext })
                        .webkitAudioContext;
                if (!AudioContextConstructor) {
                    throw new Error("Web Audio is unavailable");
                }

                const audioContext = (this.audioContext = new AudioContextConstructor());
                this.masterGain = audioContext.createGain();
                this.masterGain.connect(audioContext.destination);
                this.masterGain.gain.value = 0.61;

                this.engineGain = audioContext.createGain();
                this.engineGain.connect(this.masterGain);
                this.engineGain.gain.value = 0;

                const voiceFrequencyMultipliers = [0.501, 1, 1.02, 2.006];
                const voiceGainLevels = [0.16, 0.09, 0.076, 0.036];
                for (
                    let voiceIndex = 0;
                    voiceIndex < voiceFrequencyMultipliers.length;
                    voiceIndex++
                ) {
                    const oscillator = audioContext.createOscillator();
                    const voiceGain = audioContext.createGain();
                    voiceGain.gain.value = voiceGainLevels[voiceIndex];
                    oscillator.type = voiceIndex === 0 ? "triangle" : "sine";
                    oscillator.frequency.value = 100;
                    oscillator.connect(voiceGain).connect(this.engineGain);
                    oscillator.start();
                    this.voices.push({
                        oscillator,
                        frequencyMultiplier: voiceFrequencyMultipliers[voiceIndex],
                    });
                }

                this.noiseBuffer = audioContext.createBuffer(
                    1,
                    audioContext.sampleRate * 2,
                    audioContext.sampleRate,
                );
                const noiseSamples = this.noiseBuffer.getChannelData(0);
                for (let sampleIndex = 0; sampleIndex < noiseSamples.length; sampleIndex++) {
                    noiseSamples[sampleIndex] = Math.random() * 2 - 1;
                }

                const waterNoiseSource = audioContext.createBufferSource();
                waterNoiseSource.buffer = this.noiseBuffer;
                waterNoiseSource.loop = true;
                this.waterFilter = audioContext.createBiquadFilter();
                this.waterFilter.type = "lowpass";
                this.waterFilter.frequency.value = 930;
                this.waterGain = audioContext.createGain();
                this.waterGain.gain.value = 0.32;
                waterNoiseSource
                    .connect(this.waterFilter)
                    .connect(this.waterGain)
                    .connect(this.engineGain);
                waterNoiseSource.start();
            }

            if (this.audioContext.state === "suspended") {
                void this.audioContext.resume().catch(ignoreAudioResumeFailure);
            }
            this.masterGain.gain.setTargetAtTime(0.61, this.audioContext.currentTime, 0.025);
        } catch {
            this.enabled = false;
        }
    }

    toggleAudioEnabled(): void {
        this.enabled = !this.enabled;
        if (this.enabled) {
            this.resumeAudioContext();
        } else if (this.audioContext) {
            this.masterGain.gain.setTargetAtTime(0, this.audioContext.currentTime, 0.02);
        }
    }

    updateEngineSound(ship: Ship | null): void {
        if (!this.audioContext) return;

        const currentAudioTime = this.audioContext.currentTime;
        const engineVolume = ship ? (ship.forwardSpeed > 0 ? 0.61 : 0.22) : 0;
        this.engineGain.gain.setTargetAtTime(engineVolume, currentAudioTime, 0.06);
        if (!ship) return;

        const engineFrequency =
            73 + ship.forwardSpeed * 2.32 + absoluteValue(ship.lateralVelocity) * 0.29;
        for (const voice of this.voices) {
            voice.oscillator.frequency.setTargetAtTime(
                engineFrequency * voice.frequencyMultiplier,
                currentAudioTime,
                0.056,
            );
        }
        this.waterFilter.frequency.setTargetAtTime(
            400 + ship.forwardSpeed * 31,
            currentAudioTime,
            0.05,
        );
        const waterVolume = ship.verticalPosition > 0.1 ? 0.14 : 0.32;
        this.waterGain.gain.setTargetAtTime(waterVolume, currentAudioTime, 0.14);
    }

    playSoundEffect(soundEffectId: string): void {
        if (!this.audioContext || !this.enabled) return;

        switch (soundEffectId) {
            case "tick":
                this.playFrequencySweep(625, 590, 0.18, 0.21);
                break;
            case "start":
                this.playFrequencySweep(1050, 1080, 0.47, 0.25);
                this.playFrequencySweep(145, 600, 0.71, 0.14);
                break;
            case "perfect":
            case "air":
            case "gate": {
                let endFrequency = 1030;
                if (soundEffectId === "air") {
                    endFrequency = 1950;
                } else if (soundEffectId === "perfect") {
                    endFrequency = 1580;
                }
                this.playFrequencySweep(610, endFrequency, 0.36, 0.22);
                this.playFrequencySweep(3500, 280, 0.6, 0.48, "noise");
                break;
            }
            case "warp":
            case "boost":
                this.playFrequencySweep(120, 680, 0.96, 0.28, "triangle");
                this.playFrequencySweep(8200, 600, 1.5, 0.84, "noise");
                break;
            case "jump":
                this.playFrequencySweep(300, 3600, 0.97, 0.86, "noise");
                break;
            case "hit":
                this.playFrequencySweep(117, 24, 0.45, 0.8, "triangle");
                this.playFrequencySweep(2200, 60, 0.64, 1.5, "noise");
                break;
            case "land":
                this.playFrequencySweep(3900, 240, 0.55, 0.64, "noise");
                break;
            case "finish":
                this.playFrequencySweep(235, 1150, 1, 0.3, "triangle");
                this.playFrequencySweep(800, 3000, 1.25, 0.65, "noise");
                this.playFrequencySweep(700, 1900, 0.8, 0.1, "sine", 0.23);
                break;
            case "tap":
                this.playFrequencySweep(520, 830, 0.088, 0.12);
                break;
        }
    }

    private playFrequencySweep(
        startFrequency: number,
        endFrequency: number,
        durationSeconds: number,
        peakVolume: number,
        oscillatorType: OscillatorType | "noise" = "sine",
        delaySeconds = 0,
    ): void {
        if (!this.audioContext) return;

        const startAudioTime = this.audioContext.currentTime + delaySeconds;
        let audioSource: AudioBufferSourceNode | OscillatorNode;
        let frequencyNode: AudioNode & {
            frequency: AudioParam;
            type?: BiquadFilterType | OscillatorType;
        };

        if (oscillatorType === "noise") {
            const noiseSource = this.audioContext.createBufferSource();
            noiseSource.buffer = this.noiseBuffer;
            noiseSource.loop = true;
            const lowPassFilter = this.audioContext.createBiquadFilter();
            lowPassFilter.type = "lowpass";
            noiseSource.connect(lowPassFilter);
            audioSource = noiseSource;
            frequencyNode = lowPassFilter;
        } else {
            const oscillator = this.audioContext.createOscillator();
            oscillator.type = oscillatorType;
            audioSource = oscillator;
            frequencyNode = oscillator;
        }

        frequencyNode.frequency.setValueAtTime(startFrequency, startAudioTime);
        frequencyNode.frequency.exponentialRampToValueAtTime(
            endFrequency,
            startAudioTime + durationSeconds,
        );
        const effectGain = this.audioContext.createGain();
        effectGain.gain.setValueAtTime(0.0001, startAudioTime);
        effectGain.gain.exponentialRampToValueAtTime(peakVolume, startAudioTime + 0.013);
        effectGain.gain.exponentialRampToValueAtTime(0.0001, startAudioTime + durationSeconds);
        frequencyNode.connect(effectGain).connect(this.masterGain);
        audioSource.start(startAudioTime);
        audioSource.stop(startAudioTime + durationSeconds + 0.05);
    }
}

function ignoreAudioResumeFailure(): void {
    // Audio is optional, so a blocked resume must not interrupt gameplay.
}

export { AudioManager, drawGameEffects, drawSpeedParticles, resizeEffectsCanvas };
