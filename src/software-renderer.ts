import { createSeededRandomGenerator, createShip, calculateWaterWaveHeight } from "./race.ts";
import type { Course, Race, Ship } from "./race.ts";
import {
    absoluteValue,
    arctangent2,
    clampToRange,
    cosine,
    floorToInteger,
    maximum,
    minimum,
    PI_RADIANS,
    roundToNearestInteger,
    sine,
    FULL_TURN_RADIANS,
} from "./math.ts";
import {
    convertHexColorToNormalizedRgb,
    createSkimmerModel,
    horizonTextureAtlas,
} from "./graphics.ts";
import type { SceneRenderOperation } from "./graphics.ts";

type ProjectedPoint = [
    screenPositionX: number,
    screenPositionY: number,
    pixelScale: number,
    distance: number,
];
type PolygonPoint =
    | ProjectedPoint
    | readonly [screenPositionX: number, screenPositionY: number]
    | null;

interface ProjectedTriangle {
    accumulatedCameraDepth: number;
    vertices: ProjectedPoint[];
    fillColor: string;
}

interface CourseMarker {
    lateralPosition: number;
    distanceAlongCourse: number;
    centerHeight?: number;
    isAerial?: boolean;
}

type CourseMarkerKind = "gate" | "jumpRamp" | "obstacle" | "portal" | "finish";

interface CliffDrawCommand {
    kind: "cliff";
    worldDistance: number;
    sideDirection: number;
    railSegmentIndex: number;
    screenPositionX: number;
    screenPositionY: number;
    pixelScale: number;
}

interface ShipDrawCommand {
    kind: "ship";
    worldDistance: number;
    renderOperation: SceneRenderOperation;
}

interface CourseMarkerDrawCommand {
    kind: "courseMarker";
    worldDistance: number;
    markerKind: CourseMarkerKind;
    marker: CourseMarker;
    screenPositionX: number;
    screenPositionY: number;
    pixelScale: number;
}

type DrawCommand = CliffDrawCommand | ShipDrawCommand | CourseMarkerDrawCommand;

function convertColorToCss(color: number | readonly number[], brightnessMultiplier = 1): string {
    const normalizedColorChannels =
        typeof color === "number" ? convertHexColorToNormalizedRgb(color) : color;
    let cssColor = "rgb(";

    for (let channelIndex = 0; channelIndex < 3; channelIndex++) {
        if (channelIndex > 0) {
            cssColor += ",";
        }

        const channelValue = normalizedColorChannels[channelIndex];
        cssColor += roundToNearestInteger(minimum(255, channelValue * brightnessMultiplier * 255));
    }

    return cssColor + ")";
}

function compareTrianglesFarToNear(
    firstTriangle: ProjectedTriangle,
    secondTriangle: ProjectedTriangle,
): number {
    return secondTriangle.accumulatedCameraDepth - firstTriangle.accumulatedCameraDepth;
}

function compareDrawCommandsFarToNear(
    firstCommand: DrawCommand,
    secondCommand: DrawCommand,
): number {
    return secondCommand.worldDistance - firstCommand.worldDistance;
}

// This renderer keeps the same model, course and race data when WebGL is unavailable.
class SoftwareRenderer {
    canvas: HTMLCanvasElement;
    renderingContext: CanvasRenderingContext2D;
    models: Map<string, ReturnType<typeof createSkimmerModel>>;
    scale: number;
    canvasWidth = 0;
    canvasHeight = 0;
    canvasPixelScale = 0;
    cameraYawSine = 0;
    cameraYawCosine = 1;
    projectionFocalLength = 0;
    projectionOriginY = 0;
    cameraPositionX = 0;
    cameraPositionY = 0;
    cameraPositionZ = 0;
    race!: Race;
    sceneRenderOperations: SceneRenderOperation[] = [];

    constructor(canvas: HTMLCanvasElement) {
        const renderingContext = canvas.getContext("2d");
        if (!renderingContext) {
            throw new Error("The browser could not create a 2D canvas context.");
        }

        this.canvas = canvas;
        this.renderingContext = renderingContext;
        this.models = new Map();
        this.scale = 1;
    }

    resizeCanvas(): void {
        const canvasWidth = this.canvas.clientWidth;
        const canvasHeight = this.canvas.clientHeight;
        const pixelRatio = clampToRange(devicePixelRatio, 1, 1.4) * this.scale;

        if (
            canvasWidth !== this.canvasWidth ||
            canvasHeight !== this.canvasHeight ||
            this.canvasPixelScale !== pixelRatio
        ) {
            this.canvasWidth = canvasWidth;
            this.canvasHeight = canvasHeight;
            this.canvasPixelScale = pixelRatio;
            this.canvas.width = canvasWidth * pixelRatio;
            this.canvas.height = canvasHeight * pixelRatio;
            this.renderingContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        }

        this.renderingContext.clearRect(0, 0, canvasWidth, canvasHeight);
    }

    projectToScreen(
        worldPositionX: number,
        worldPositionY: number,
        worldPositionZ: number,
    ): ProjectedPoint | null {
        const cameraRelativeX = worldPositionX - this.cameraPositionX;
        const cameraRelativeY = worldPositionY - this.cameraPositionY;
        const cameraRelativeZ = worldPositionZ - this.cameraPositionZ;
        const cameraDepth =
            this.cameraYawSine * cameraRelativeX + this.cameraYawCosine * cameraRelativeZ;

        if (cameraDepth < 0.5) return null;

        const pixelScale = this.projectionFocalLength / cameraDepth;
        const screenPositionX =
            this.canvasWidth * 0.5 +
            (cameraRelativeX * this.cameraYawCosine - cameraRelativeZ * this.cameraYawSine) *
                pixelScale;
        const screenPositionY = this.projectionOriginY - cameraRelativeY * pixelScale;
        return [screenPositionX, screenPositionY, pixelScale, cameraDepth];
    }

    fillPolygon(points: readonly PolygonPoint[], fillColor: string): void {
        if (points.length < 3) return;

        const firstPoint = points[0];
        if (!firstPoint) return;

        for (const point of points) {
            if (!point) return;
        }

        this.renderingContext.beginPath();
        this.renderingContext.moveTo(firstPoint[0], firstPoint[1]);
        for (let pointIndex = 1; pointIndex < points.length; pointIndex++) {
            const point = points[pointIndex];
            if (!point) return;
            this.renderingContext.lineTo(point[0], point[1]);
        }
        this.renderingContext.closePath();
        this.renderingContext.fillStyle = fillColor;
        this.renderingContext.fill();
    }

    renderShip(renderOperation: SceneRenderOperation): void {
        const ship = renderOperation.ship;
        const worldPositionX = renderOperation.worldPositionX;
        const worldPositionY = renderOperation.worldPositionY;
        const worldPositionZ = renderOperation.worldPositionZ;
        const yawAngleRadians = renderOperation.yawAngleRadians;
        const rollAngleRadians = renderOperation.rollAngleRadians;
        const modelScale = renderOperation.modelScale;
        const pitchAngleRadians = ship.pitchAngleRadians;
        const cosineOfYaw = cosine(yawAngleRadians);
        const sineOfYaw = sine(yawAngleRadians);
        const cosineOfRoll = cosine(rollAngleRadians);
        const sineOfRoll = sine(rollAngleRadians);
        const cosineOfPitch = cosine(pitchAngleRadians);
        const sineOfPitch = sine(pitchAngleRadians);
        const modelCacheKey = ship.paintColor + ":" + (ship.rivalIndex >= 0);

        let shipModel = this.models.get(modelCacheKey);
        if (!shipModel) {
            shipModel = createSkimmerModel(ship.paintColor, ship.rivalIndex >= 0);
            this.models.set(modelCacheKey, shipModel);
        }

        const vertexData = shipModel.vertexData;
        const projectedTriangles: ProjectedTriangle[] = [];
        for (
            let triangleStartIndex = 0;
            triangleStartIndex < vertexData.length;
            triangleStartIndex += 30
        ) {
            let accumulatedCameraDepth = 0;
            const projectedVertices: ProjectedPoint[] = [];

            for (
                let vertexStartIndex = triangleStartIndex;
                vertexStartIndex < triangleStartIndex + 30;
                vertexStartIndex += 10
            ) {
                const localPositionX = vertexData[vertexStartIndex];
                const localPositionY = vertexData[vertexStartIndex + 1];
                const localPositionZ = vertexData[vertexStartIndex + 2];
                const rolledPositionX = cosineOfRoll * localPositionX - sineOfRoll * localPositionY;
                const rolledPositionY = sineOfRoll * localPositionX + cosineOfRoll * localPositionY;
                const pitchedPositionY =
                    cosineOfPitch * rolledPositionY + sineOfPitch * localPositionZ;
                const pitchedPositionZ =
                    cosineOfPitch * localPositionZ - sineOfPitch * rolledPositionY;
                const projectedPoint = this.projectToScreen(
                    worldPositionX +
                        (rolledPositionX * cosineOfYaw + pitchedPositionZ * sineOfYaw) * modelScale,
                    worldPositionY + pitchedPositionY * modelScale,
                    worldPositionZ +
                        (pitchedPositionZ * cosineOfYaw - rolledPositionX * sineOfYaw) * modelScale,
                );

                if (!projectedPoint) break;
                projectedVertices.push(projectedPoint);
                accumulatedCameraDepth += projectedPoint[3];
            }

            if (projectedVertices.length !== 3) continue;

            const materialId = vertexData[triangleStartIndex + 9];
            const surfaceNormalY = vertexData[triangleStartIndex + 4];
            const surfaceNormalZ = vertexData[triangleStartIndex + 3];
            const brightnessMultiplier =
                materialId === 1
                    ? 1.2
                    : 0.66 + absoluteValue(surfaceNormalY) * 0.39 + surfaceNormalZ * 0.14;
            const faceColor = convertColorToCss(
                vertexData.slice(triangleStartIndex + 6, triangleStartIndex + 9),
                brightnessMultiplier,
            );
            projectedTriangles.push({
                accumulatedCameraDepth,
                vertices: projectedVertices,
                fillColor: faceColor,
            });
        }

        this.renderingContext.globalAlpha = ship.rivalIndex === 6 ? 0.48 : 1;
        projectedTriangles.sort(compareTrianglesFarToNear);
        for (const projectedTriangle of projectedTriangles) {
            this.fillPolygon(projectedTriangle.vertices, projectedTriangle.fillColor);
        }
        this.renderingContext.globalAlpha = 1;
    }

    renderHangarShip(paintColor: number, yawAngleRadians: number, elapsedSeconds: number): void {
        this.resizeCanvas();
        this.cameraYawSine = 0;
        this.cameraYawCosine = 1;
        this.projectionFocalLength = minimum(this.canvasWidth * 1.11, this.canvasHeight * 1.65);
        this.projectionOriginY = this.canvasHeight * 0.5 - this.projectionFocalLength * 0.39;
        this.cameraPositionX = 0;
        this.cameraPositionY = 3.4;
        this.cameraPositionZ = -8.6;
        this.renderShip({
            ship: createShip(-1, paintColor),
            worldPositionX: 0,
            worldPositionY: 0,
            worldPositionZ: 0,
            yawAngleRadians,
            rollAngleRadians: 0.03 * sine(elapsedSeconds),
            modelScale: 1,
        });
    }

    render(race: Race, elapsedSeconds: number, staging: number, isSteadyCamera = false): void {
        // The software view keeps its existing camera regardless of the WebGL steady-camera option.
        void isSteadyCamera;
        this.race = race;
        this.resizeCanvas();

        const course = race.course;
        const playerShip = race.ship;
        const canvasWidth = this.canvasWidth;
        const canvasHeight = this.canvasHeight;
        const renderingContext = this.renderingContext;
        const cameraYawRadians = arctangent2(
            course.centerlineOffsetAtDistance(playerShip.distanceAlongCourse + 32) -
                course.centerlineOffsetAtDistance(playerShip.distanceAlongCourse) -
                playerShip.lateralPosition * 0.53,
            32,
        );

        this.projectionFocalLength = minimum(0.91 * canvasHeight, canvasWidth);
        this.cameraYawSine = sine(cameraYawRadians);
        this.cameraYawCosine = cosine(cameraYawRadians);
        const cameraDistance =
            10.85 + clampToRange(1.45 - canvasWidth / canvasHeight) * 2.1 + staging * 2.1;
        this.cameraPositionX =
            course.centerlineOffsetAtDistance(playerShip.distanceAlongCourse) +
            playerShip.lateralPosition -
            this.cameraYawSine * cameraDistance -
            playerShip.lateralVelocity * 0.064;
        this.cameraPositionZ =
            playerShip.distanceAlongCourse - this.cameraYawCosine * cameraDistance;
        this.cameraPositionY = 4.59 + playerShip.verticalPosition * 0.8 + staging;
        this.projectionOriginY =
            (0.39 + clampToRange(1 - canvasWidth / canvasHeight) * 0.155) * canvasHeight;

        const horizonPositionY = this.projectionOriginY;
        const stretchedHorizonWidth = maximum(canvasWidth, 3.18 * horizonPositionY);
        renderingContext.fillStyle = convertColorToCss(course.mistColor);
        renderingContext.fillRect(0, 0, canvasWidth, horizonPositionY + 2);

        if (horizonTextureAtlas.naturalWidth) {
            const horizonSourceY = [1, 419, 836][course.courseIndex];
            const horizonSourceHeight = [382, 366, 365][course.courseIndex];
            renderingContext.drawImage(
                horizonTextureAtlas,
                0,
                horizonSourceY,
                1254,
                horizonSourceHeight,
                (canvasWidth - stretchedHorizonWidth) * (0.5 + this.cameraYawSine * 0.23),
                0,
                stretchedHorizonWidth,
                horizonPositionY + 1,
            );
        }

        const waterGradient = renderingContext.createLinearGradient(
            0,
            horizonPositionY,
            0,
            canvasHeight,
        );
        waterGradient.addColorStop(0, convertColorToCss(course.mistColor));
        waterGradient.addColorStop(0.27, convertColorToCss(course.oceanColor, 1.6));
        waterGradient.addColorStop(1, convertColorToCss(course.oceanColor, 0.74));
        renderingContext.fillStyle = waterGradient;
        renderingContext.fillRect(0, horizonPositionY, canvasWidth, canvasHeight);

        const createWaterSparkleRandom = createSeededRandomGenerator(188);
        for (let sparkleIndex = 0; sparkleIndex < 400; sparkleIndex++) {
            const sparkleProgress =
                (createWaterSparkleRandom() +
                    playerShip.distanceAlongCourse * 0.0009 +
                    (0.05 + createWaterSparkleRandom() * 0.015) * elapsedSeconds) %
                1;
            renderingContext.fillStyle =
                "rgba(189,240,255," + createWaterSparkleRandom() * 0.25 + ")";
            renderingContext.fillRect(
                createWaterSparkleRandom() * canvasWidth,
                horizonPositionY +
                    sparkleProgress * sparkleProgress * (canvasHeight - horizonPositionY),
                createWaterSparkleRandom() * (5 + sparkleProgress * canvasWidth * 0.09),
                0.55 + sparkleProgress * 1.3,
            );
        }

        this.sceneRenderOperations = [];
        const candidateShips: (Ship | null)[] = [...race.rivalShips, playerShip, race.ghostShip];
        for (const candidateShip of candidateShips) {
            if (
                !candidateShip ||
                candidateShip.distanceAlongCourse < playerShip.distanceAlongCourse - 3 ||
                candidateShip.distanceAlongCourse > playerShip.distanceAlongCourse + 160 ||
                (candidateShip !== playerShip &&
                    candidateShip.distanceAlongCourse <= playerShip.distanceAlongCourse + 4 &&
                    absoluteValue(candidateShip.lateralPosition - playerShip.lateralPosition) <=
                        4.5)
            ) {
                continue;
            }

            const worldPositionX =
                course.centerlineOffsetAtDistance(candidateShip.distanceAlongCourse) +
                candidateShip.lateralPosition;
            const worldPositionY =
                1.03 +
                candidateShip.verticalPosition +
                calculateWaterWaveHeight(
                    candidateShip.distanceAlongCourse,
                    candidateShip.lateralPosition,
                    elapsedSeconds,
                );
            const yawAngleRadians =
                Math.atan(course.centerlineSlopeAtDistance(candidateShip.distanceAlongCourse)) +
                0.017 * candidateShip.lateralVelocity;
            const modelScale = candidateShip === playerShip ? 1 : 0.79;

            if (
                candidateShip !== playerShip &&
                candidateShip.distanceAlongCourse < playerShip.distanceAlongCourse + 4 &&
                absoluteValue(candidateShip.lateralPosition - playerShip.lateralPosition) < 4.75 &&
                absoluteValue(candidateShip.verticalPosition - playerShip.verticalPosition) < 2.5
            ) {
                continue;
            }

            this.sceneRenderOperations.push({
                ship: candidateShip,
                worldPositionX,
                worldPositionY,
                worldPositionZ: candidateShip.distanceAlongCourse,
                yawAngleRadians,
                rollAngleRadians: candidateShip.rollAngleRadians,
                modelScale,
            });
        }

        const drawCommands: DrawCommand[] = [];
        const firstVisibleRailIndex = floorToInteger((playerShip.distanceAlongCourse - 9) / 15);
        for (
            let railSegmentIndex = firstVisibleRailIndex;
            railSegmentIndex * 15 < playerShip.distanceAlongCourse + 345;
            railSegmentIndex++
        ) {
            const railDistance = railSegmentIndex * 15;
            for (const sideDirection of [-1, 1]) {
                const railStartX =
                    course.centerlineOffsetAtDistance(railDistance) + 22 * sideDirection;
                const railStart = this.projectToScreen(railStartX, 0.2, railDistance);
                if (!railStart) continue;

                const railEndDistance = railDistance + 15;
                const railEndX =
                    course.centerlineOffsetAtDistance(railEndDistance) + 22 * sideDirection;
                const railEnd = this.projectToScreen(railEndX, 0.2, railEndDistance);
                if (railEnd) {
                    renderingContext.lineWidth = maximum(1, railStart[2] * 0.21);
                    renderingContext.strokeStyle = "#66edff";
                    renderingContext.beginPath();
                    renderingContext.moveTo(railStart[0], railStart[1]);
                    renderingContext.lineTo(railEnd[0], railEnd[1]);
                    renderingContext.stroke();
                }

                drawCommands.push({
                    kind: "cliff",
                    worldDistance: railDistance,
                    sideDirection,
                    railSegmentIndex,
                    screenPositionX: railStart[0],
                    screenPositionY: railStart[1],
                    pixelScale: railStart[2],
                });
            }
        }

        for (const renderOperation of this.sceneRenderOperations) {
            drawCommands.push({
                kind: "ship",
                worldDistance: renderOperation.worldPositionZ,
                renderOperation,
            });
        }

        this.queueCourseMarkers(drawCommands, course, race);
        drawCommands.sort(compareDrawCommandsFarToNear);
        for (const drawCommand of drawCommands) {
            this.executeDrawCommand(drawCommand, course);
        }
    }

    private queueCourseMarkers(drawCommands: DrawCommand[], course: Course, race: Race): void {
        for (const gate of course.gates) {
            this.queueCourseMarker(drawCommands, gate, "gate", course, race);
        }
        for (const jumpRamp of course.jumpRamps) {
            this.queueCourseMarker(drawCommands, jumpRamp, "jumpRamp", course, race);
        }
        for (const obstacle of course.obstacles) {
            this.queueCourseMarker(drawCommands, obstacle, "obstacle", course, race);
        }

        const finishMarker: CourseMarker = {
            distanceAlongCourse: course.courseLength - (race.isEndlessRun ? 75 : 0),
            lateralPosition: 0,
        };
        this.queueCourseMarker(
            drawCommands,
            finishMarker,
            race.isEndlessRun ? "portal" : "finish",
            course,
            race,
        );
    }

    private queueCourseMarker(
        drawCommands: DrawCommand[],
        marker: CourseMarker,
        markerKind: CourseMarkerKind,
        course: Course,
        race: Race,
    ): void {
        if (
            marker.distanceAlongCourse < race.ship.distanceAlongCourse - 6 ||
            marker.distanceAlongCourse > race.ship.distanceAlongCourse + 340
        ) {
            return;
        }

        const worldPositionY = marker.centerHeight || 0;
        const worldPositionX =
            course.centerlineOffsetAtDistance(marker.distanceAlongCourse) + marker.lateralPosition;
        const projectedMarker = this.projectToScreen(
            worldPositionX,
            worldPositionY,
            marker.distanceAlongCourse,
        );
        if (!projectedMarker) return;

        drawCommands.push({
            kind: "courseMarker",
            worldDistance: marker.distanceAlongCourse,
            markerKind,
            marker,
            screenPositionX: projectedMarker[0],
            screenPositionY: projectedMarker[1],
            pixelScale: projectedMarker[2],
        });
    }

    private executeDrawCommand(command: DrawCommand, course: Course): void {
        if (command.kind === "cliff") {
            this.drawCliffSegment(command, course);
            return;
        }
        if (command.kind === "ship") {
            this.renderShip(command.renderOperation);
            return;
        }

        this.drawCourseMarker(command, course);
    }

    private drawCliffSegment(command: CliffDrawCommand, course: Course): void {
        const screenPositionX = command.screenPositionX;
        const screenPositionY = command.screenPositionY;
        const pixelScale = command.pixelScale;
        const sideDirection = command.sideDirection;
        const railSegmentIndex = command.railSegmentIndex;
        const cliffBrightness = 0.8 + 0.25 * sine(railSegmentIndex * 323 + sideDirection);

        if (railSegmentIndex % 3 === 0) {
            this.fillPolygon(
                [
                    [screenPositionX + sideDirection * pixelScale * 7, screenPositionY],
                    [
                        screenPositionX + sideDirection * pixelScale * 15,
                        screenPositionY - pixelScale * 33 * cliffBrightness,
                    ],
                    [
                        screenPositionX + sideDirection * pixelScale * 28,
                        screenPositionY - pixelScale * 40 * cliffBrightness,
                    ],
                    [
                        screenPositionX + sideDirection * pixelScale * 44,
                        screenPositionY - pixelScale * 26 * cliffBrightness,
                    ],
                    [screenPositionX + sideDirection * pixelScale * 50, screenPositionY],
                ],
                convertColorToCss(course.cliffColor, cliffBrightness),
            );
            this.fillPolygon(
                [
                    [
                        screenPositionX + sideDirection * pixelScale * 15,
                        screenPositionY - pixelScale * 33 * cliffBrightness,
                    ],
                    [
                        screenPositionX + sideDirection * pixelScale * 28,
                        screenPositionY - pixelScale * 40 * cliffBrightness,
                    ],
                    [
                        screenPositionX + sideDirection * pixelScale * 44,
                        screenPositionY - pixelScale * 26 * cliffBrightness,
                    ],
                    [
                        screenPositionX + sideDirection * pixelScale * 29,
                        screenPositionY - pixelScale * 31 * cliffBrightness,
                    ],
                ],
                convertColorToCss(course.terrainTopColor),
            );
        }

        this.renderingContext.fillStyle = "#0b2940";
        this.renderingContext.fillRect(
            screenPositionX - pixelScale * 0.49,
            screenPositionY - 2 * pixelScale,
            pixelScale,
            2 * pixelScale,
        );
        this.renderingContext.fillStyle = "#5efbff";
        this.renderingContext.fillRect(
            screenPositionX - 0.6 * pixelScale,
            screenPositionY - 2 * pixelScale,
            1.2 * pixelScale,
            pixelScale * 0.48,
        );
    }

    private drawCourseMarker(command: CourseMarkerDrawCommand, course: Course): void {
        const marker = command.marker;
        const screenPositionX = command.screenPositionX;
        const screenPositionY = command.screenPositionY;
        const pixelScale = command.pixelScale;

        if (marker.centerHeight) {
            const ringStyles = [
                { radius: 7.9, lineWidth: 1.26, color: "#08233d" },
                { radius: 8.1, lineWidth: 0.62, color: "#e6f2fe" },
                {
                    radius: 7.54,
                    lineWidth: 0.39,
                    color: marker.isAerial ? "#ffdb19" : "#35ffff",
                },
            ];
            for (const ringStyle of ringStyles) {
                this.renderingContext.strokeStyle = ringStyle.color;
                this.renderingContext.lineWidth = pixelScale * ringStyle.lineWidth;
                this.renderingContext.beginPath();
                this.renderingContext.arc(
                    screenPositionX,
                    screenPositionY,
                    ringStyle.radius * pixelScale,
                    marker.isAerial ? 0 : PI_RADIANS - 0.18,
                    FULL_TURN_RADIANS + 0.18,
                );
                this.renderingContext.stroke();
            }
            return;
        }

        if (command.markerKind === "jumpRamp") {
            this.drawJumpRampMarker(marker, course);
            return;
        }

        if (command.markerKind === "obstacle") {
            this.drawObstacleMarker(screenPositionX, screenPositionY, pixelScale);
            return;
        }

        if (command.markerKind === "portal") {
            this.renderingContext.strokeStyle = "#91d1ff";
            this.renderingContext.lineWidth = pixelScale;
            this.renderingContext.beginPath();
            this.renderingContext.arc(
                screenPositionX,
                screenPositionY,
                pixelScale * 22,
                PI_RADIANS,
                FULL_TURN_RADIANS,
            );
            this.renderingContext.stroke();
            return;
        }

        this.drawFinishLineMarker(screenPositionX, screenPositionY, pixelScale);
    }

    private drawJumpRampMarker(marker: CourseMarker, course: Course): void {
        this.fillPolygon(
            [
                this.projectCoursePosition(course, marker, 1, -6),
                this.projectCoursePosition(course, marker, 1, 6),
                this.projectCoursePosition(course, marker, 0.1, 6, -13),
                this.projectCoursePosition(course, marker, 0.1, -6, -13),
            ],
            "#092030",
        );

        for (let rampStripeIndex = 0; rampStripeIndex < 3; rampStripeIndex++) {
            const stripeLongitudinalOffset = -rampStripeIndex * 3 - 0.8;
            this.fillPolygon(
                [
                    this.projectCoursePosition(course, marker, 0.9, 0, stripeLongitudinalOffset),
                    this.projectCoursePosition(
                        course,
                        marker,
                        0.6,
                        5,
                        stripeLongitudinalOffset - 2,
                    ),
                    this.projectCoursePosition(
                        course,
                        marker,
                        0.5,
                        5,
                        stripeLongitudinalOffset - 3,
                    ),
                    this.projectCoursePosition(
                        course,
                        marker,
                        0.8,
                        0,
                        stripeLongitudinalOffset - 1,
                    ),
                    this.projectCoursePosition(
                        course,
                        marker,
                        0.5,
                        -5,
                        stripeLongitudinalOffset - 3,
                    ),
                    this.projectCoursePosition(
                        course,
                        marker,
                        0.6,
                        -5,
                        stripeLongitudinalOffset - 2,
                    ),
                ],
                "#ffdd00",
            );
        }
    }

    private drawObstacleMarker(
        screenPositionX: number,
        screenPositionY: number,
        pixelScale: number,
    ): void {
        this.renderingContext.fillStyle = "#fb2f25";
        this.renderingContext.fillRect(
            screenPositionX - 3 * pixelScale,
            screenPositionY - 2.7 * pixelScale,
            6 * pixelScale,
            2.7 * pixelScale,
        );

        for (let warningStripeIndex = -2; warningStripeIndex < 3; warningStripeIndex++) {
            this.fillPolygon(
                [
                    [screenPositionX + (warningStripeIndex - 0.8) * pixelScale, screenPositionY],
                    [screenPositionX + (warningStripeIndex - 0.35) * pixelScale, screenPositionY],
                    [
                        screenPositionX + (warningStripeIndex + 0.45) * pixelScale,
                        screenPositionY - pixelScale * 2,
                    ],
                    [
                        screenPositionX + warningStripeIndex * pixelScale,
                        screenPositionY - pixelScale * 2,
                    ],
                ],
                "#081c2d",
            );
        }
    }

    private drawFinishLineMarker(
        screenPositionX: number,
        screenPositionY: number,
        pixelScale: number,
    ): void {
        for (let checkerColumnIndex = -20; checkerColumnIndex < 20; checkerColumnIndex++) {
            for (let checkerRowIndex = 0; checkerRowIndex < 3; checkerRowIndex++) {
                this.renderingContext.fillStyle =
                    (checkerColumnIndex + checkerRowIndex) % 2 === 0 ? "white" : "#001327";
                this.renderingContext.fillRect(
                    screenPositionX + checkerColumnIndex * pixelScale,
                    screenPositionY - pixelScale * (14 - checkerRowIndex),
                    pixelScale + 1,
                    pixelScale + 1,
                );
            }
        }
    }

    private projectCoursePosition(
        course: Course,
        marker: CourseMarker,
        worldPositionY = 0,
        lateralOffset = 0,
        longitudinalOffset = 0,
    ): ProjectedPoint | null {
        return this.projectToScreen(
            course.centerlineOffsetAtDistance(marker.distanceAlongCourse) +
                marker.lateralPosition +
                lateralOffset,
            worldPositionY,
            marker.distanceAlongCourse + longitudinalOffset,
        );
    }
}

export { SoftwareRenderer };
