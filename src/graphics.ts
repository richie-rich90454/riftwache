import { Course, createSeededRandomGenerator, calculateWaterWaveHeight } from "./race.ts";
import type { Race, Ship } from "./race.ts";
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
    squareRoot,
    FULL_TURN_RADIANS,
} from "./math.ts";

// All model geometry is authored in metres. The track runs along positive Z.
type Vector3 = [firstComponent: number, secondComponent: number, thirdComponent: number];
type Mesh = {
    vertexArray: WebGLVertexArrayObject | null;
    vertexBuffer: WebGLBuffer | null;
    vertexCount: number;
};
type WebGLProgramInfo = {
    program: WebGLProgram;
    uniformLocations: Map<string, WebGLUniformLocation | null>;
};
type SceneRenderOperation = {
    ship: Ship;
    worldPositionX: number;
    worldPositionY: number;
    worldPositionZ: number;
    yawAngleRadians: number;
    rollAngleRadians: number;
    modelScale: number;
};
type HullSection = [
    longitudinalPosition: number,
    halfWidth: number,
    verticalCenter: number,
    lowerDepth: number,
    upperHeight: number,
];
type ModelColor = number | Vector3;

export type { SceneRenderOperation };

function convertHexColorToNormalizedRgb(hexColor: number): Vector3 {
    const redChannel = ((hexColor >> 16) & 255) / 255;
    const greenChannel = ((hexColor >> 8) & 255) / 255;
    const blueChannel = (hexColor & 255) / 255;
    return [redChannel, greenChannel, blueChannel];
}

function tintColor(hexColor: number, brightnessMultiplier: number): Vector3 {
    const colorChannels = convertHexColorToNormalizedRgb(hexColor);
    return [
        minimum(1, colorChannels[0] * brightnessMultiplier),
        minimum(1, colorChannels[1] * brightnessMultiplier),
        minimum(1, colorChannels[2] * brightnessMultiplier),
    ];
}

function subtractVectors(firstVector: Vector3, secondVector: Vector3): Vector3 {
    return [
        firstVector[0] - secondVector[0],
        firstVector[1] - secondVector[1],
        firstVector[2] - secondVector[2],
    ];
}

function crossVectors(firstVector: Vector3, secondVector: Vector3): Vector3 {
    return [
        firstVector[1] * secondVector[2] - firstVector[2] * secondVector[1],
        firstVector[2] * secondVector[0] - firstVector[0] * secondVector[2],
        firstVector[0] * secondVector[1] - firstVector[1] * secondVector[0],
    ];
}

function calculateTriangleNormal(
    firstVertex: Vector3,
    secondVertex: Vector3,
    thirdVertex: Vector3,
): Vector3 {
    const firstEdge = subtractVectors(secondVertex, firstVertex);
    const secondEdge = subtractVectors(thirdVertex, firstVertex);
    const unnormalizedNormal = crossVectors(firstEdge, secondEdge);
    const normalLength = Math.hypot(...unnormalizedNormal) || 1;

    return [
        unnormalizedNormal[0] / normalLength,
        unnormalizedNormal[1] / normalLength,
        unnormalizedNormal[2] / normalLength,
    ];
}

const steel = 0xc0d1dd;
const black = 0x102032;
const coal = 0x273749;
const white = 0xf5fbff;
const cyan = 0x21ecff;

class MeshModel {
    vertexData: number[] = [];

    addTriangle(
        firstVertex: Vector3,
        secondVertex: Vector3,
        thirdVertex: Vector3,
        color: ModelColor,
        materialId = 0,
    ): void {
        const triangleNormal = calculateTriangleNormal(firstVertex, secondVertex, thirdVertex);
        const colorChannels =
            typeof color === "number" ? convertHexColorToNormalizedRgb(color) : color;

        this.vertexData.push(
            ...firstVertex,
            ...triangleNormal,
            ...colorChannels,
            materialId,
            ...secondVertex,
            ...triangleNormal,
            ...colorChannels,
            materialId,
            ...thirdVertex,
            ...triangleNormal,
            ...colorChannels,
            materialId,
        );
    }

    addQuad(
        firstVertex: Vector3,
        secondVertex: Vector3,
        thirdVertex: Vector3,
        fourthVertex: Vector3,
        color: ModelColor,
        materialId = 0,
    ): void {
        this.addTriangle(firstVertex, secondVertex, thirdVertex, color, materialId);
        this.addTriangle(thirdVertex, fourthVertex, firstVertex, color, materialId);
    }

    addBox(
        centerX: number,
        centerY: number,
        centerZ: number,
        width: number,
        height: number,
        length: number,
        color: ModelColor,
        materialId = 0,
    ): void {
        const leftX = centerX - width * 0.5;
        const rightX = centerX + width * 0.5;
        const bottomY = centerY - height * 0.5;
        const topY = centerY + height * 0.5;
        const aftZ = centerZ - length * 0.5;
        const bowZ = centerZ + length * 0.5;
        const aftLowerLeft: Vector3 = [leftX, bottomY, aftZ];
        const aftLowerRight: Vector3 = [rightX, bottomY, aftZ];
        const aftUpperRight: Vector3 = [rightX, topY, aftZ];
        const aftUpperLeft: Vector3 = [leftX, topY, aftZ];
        const bowLowerLeft: Vector3 = [leftX, bottomY, bowZ];
        const bowLowerRight: Vector3 = [rightX, bottomY, bowZ];
        const bowUpperRight: Vector3 = [rightX, topY, bowZ];
        const bowUpperLeft: Vector3 = [leftX, topY, bowZ];

        this.addQuad(aftLowerLeft, aftUpperLeft, aftUpperRight, aftLowerRight, color, materialId);
        this.addQuad(bowLowerLeft, bowLowerRight, bowUpperRight, bowUpperLeft, color, materialId);
        this.addQuad(aftLowerLeft, bowLowerLeft, bowUpperLeft, aftUpperLeft, color, materialId);
        this.addQuad(aftLowerRight, aftUpperRight, bowUpperRight, bowLowerRight, color, materialId);
        this.addQuad(aftUpperLeft, bowUpperLeft, bowUpperRight, aftUpperRight, color, materialId);
        this.addQuad(aftLowerLeft, aftLowerRight, bowLowerRight, bowLowerLeft, color, materialId);
    }

    // Layered bevelled sections run from the stern toward the bow.
    addHullSections(
        centerX: number,
        sections: readonly HullSection[],
        palette: readonly ModelColor[],
        materialId = 0,
    ): void {
        let previousRing: Vector3[] | undefined;

        for (const section of sections) {
            const longitudinalPosition = section[0];
            const halfWidth = section[1];
            const verticalCenter = section[2];
            const lowerDepth = section[3];
            const upperHeight = section[4];
            const currentRing: Vector3[] = [
                [centerX + halfWidth * 0.7, verticalCenter + upperHeight, longitudinalPosition],
                [centerX + halfWidth, verticalCenter + upperHeight * 0.55, longitudinalPosition],
                [centerX + halfWidth, verticalCenter - lowerDepth * 0.55, longitudinalPosition],
                [centerX + halfWidth * 0.7, verticalCenter - lowerDepth, longitudinalPosition],
                [centerX - halfWidth * 0.7, verticalCenter - lowerDepth, longitudinalPosition],
                [centerX - halfWidth, verticalCenter - lowerDepth * 0.55, longitudinalPosition],
                [centerX - halfWidth, verticalCenter + upperHeight * 0.55, longitudinalPosition],
                [centerX - halfWidth * 0.7, verticalCenter + upperHeight, longitudinalPosition],
            ];

            if (previousRing) {
                const sidePaletteIndices = [1, 2, 3, 3, 3, 2, 1, 0];
                for (let vertexIndex = 0; vertexIndex < currentRing.length; vertexIndex++) {
                    const nextVertexIndex = (vertexIndex + 1) % currentRing.length;
                    const sideColor = palette[sidePaletteIndices[vertexIndex]] ?? palette[0];
                    this.addQuad(
                        previousRing[vertexIndex],
                        currentRing[vertexIndex],
                        currentRing[nextVertexIndex],
                        previousRing[nextVertexIndex],
                        sideColor,
                        materialId,
                    );
                }
            } else {
                for (let vertexIndex = 1; vertexIndex < 7; vertexIndex++) {
                    this.addTriangle(
                        currentRing[0],
                        currentRing[vertexIndex],
                        currentRing[vertexIndex + 1],
                        palette[2] ?? palette[0],
                        materialId,
                    );
                }
            }

            previousRing = currentRing;
        }

        if (!previousRing) return;
        for (let vertexIndex = 1; vertexIndex < 7; vertexIndex++) {
            this.addTriangle(
                previousRing[0],
                previousRing[vertexIndex + 1],
                previousRing[vertexIndex],
                palette[0],
                materialId,
            );
        }
    }

    addSegmentedBand(
        centerX: number,
        centerY: number,
        centerZ: number,
        innerRadius: number,
        outerRadius: number,
        startLongitudinalOffset: number,
        endLongitudinalOffset: number,
        startAngleRadians: number,
        endAngleRadians: number,
        segmentCount: number,
        color: ModelColor,
        materialId = 0,
    ): void {
        function createBandVertex(
            angleRadians: number,
            radius: number,
            longitudinalOffset: number,
        ): Vector3 {
            return [
                centerX + radius * cosine(angleRadians),
                centerY + radius * sine(angleRadians),
                centerZ + longitudinalOffset,
            ];
        }

        for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex++) {
            const segmentStartAngle = interpolateAngle(
                startAngleRadians,
                endAngleRadians,
                segmentIndex / segmentCount,
            );
            const segmentEndAngle = interpolateAngle(
                startAngleRadians,
                endAngleRadians,
                (segmentIndex + 1) / segmentCount,
            );
            const innerStartAtFront = createBandVertex(
                segmentStartAngle,
                innerRadius,
                startLongitudinalOffset,
            );
            const innerEndAtFront = createBandVertex(
                segmentEndAngle,
                innerRadius,
                startLongitudinalOffset,
            );
            const outerEndAtFront = createBandVertex(
                segmentEndAngle,
                outerRadius,
                startLongitudinalOffset,
            );
            const outerStartAtFront = createBandVertex(
                segmentStartAngle,
                outerRadius,
                startLongitudinalOffset,
            );
            const innerStartAtBack = createBandVertex(
                segmentStartAngle,
                innerRadius,
                endLongitudinalOffset,
            );
            const innerEndAtBack = createBandVertex(
                segmentEndAngle,
                innerRadius,
                endLongitudinalOffset,
            );
            const outerEndAtBack = createBandVertex(
                segmentEndAngle,
                outerRadius,
                endLongitudinalOffset,
            );
            const outerStartAtBack = createBandVertex(
                segmentStartAngle,
                outerRadius,
                endLongitudinalOffset,
            );

            this.addQuad(
                innerStartAtFront,
                innerEndAtFront,
                outerEndAtFront,
                outerStartAtFront,
                color,
                materialId,
            );
            this.addQuad(
                innerStartAtBack,
                outerStartAtBack,
                outerEndAtBack,
                innerEndAtBack,
                color,
                materialId,
            );
            this.addQuad(
                innerStartAtFront,
                innerStartAtBack,
                innerEndAtBack,
                innerEndAtFront,
                color,
                materialId,
            );
            this.addQuad(
                outerStartAtFront,
                outerEndAtFront,
                outerEndAtBack,
                outerStartAtBack,
                color,
                materialId,
            );

            if (segmentIndex === 0) {
                this.addQuad(
                    innerStartAtFront,
                    outerStartAtFront,
                    outerStartAtBack,
                    innerStartAtBack,
                    color,
                    materialId,
                );
            }
            if (segmentIndex === segmentCount - 1) {
                this.addQuad(
                    innerEndAtFront,
                    innerEndAtBack,
                    outerEndAtBack,
                    outerEndAtFront,
                    color,
                    materialId,
                );
            }
        }
    }
}

function interpolateAngle(startAngle: number, endAngle: number, amount: number): number {
    return startAngle + (endAngle - startAngle) * amount;
}
function createSkimmerModel(shipPaintHex: number, isLowDetail = false): MeshModel {
    const shipModel = new MeshModel();
    const primaryPaintColor = shipPaintHex;
    const shadowPaintColor = tintColor(primaryPaintColor, 0.68);
    const highlightPaintColor = tintColor(primaryPaintColor, 1.21);
    shipModel.addHullSections(
        0,
        [
            [-2, 0.48, 0.08, 0.24, 0.3],
            [-1.45, 1.08, 0.08, 0.36, 0.4],
            [0.35, 1.04, 0.09, 0.38, 0.46],
            [1.5, 0.7, 0.1, 0.34, 0.31],
            [3.43, 0.034, 0.24, 0.06, 0.06],
        ],
        [primaryPaintColor, highlightPaintColor, shadowPaintColor, black],
    );
    shipModel.addHullSections(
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
    for (let detailIndex = 0; detailIndex < 2; detailIndex++)
        shipModel.addHullSections(
            0,
            [
                [-0.52, 0.39 - detailIndex * 0.05, 0.55, 0.04, 0.02],
                [-0.09, 0.55 - detailIndex * 0.06, 0.51, 0.06, detailIndex ? 0.36 : 0.14],
                [0.64, 0.52 - detailIndex * 0.06, 0.52, 0.06, detailIndex ? 0.38 : 0.13],
                [1.23, 0.4 - detailIndex * 0.05, 0.45, 0.07, detailIndex ? 0.27 : 0.12],
                [1.98, 0.075, 0.379, 0.028, 0.018],
            ],
            [detailIndex ? 0x1c4364 : steel, detailIndex ? 0x346389 : coal, black, black],
            detailIndex ? 3 : 0,
        );
    for (const side of [-1, 1]) {
        const sideDirection = side;
        function createSideVertex(
            localPositionX: number,
            localPositionY: number,
            localPositionZ: number,
        ): Vector3 {
            return [sideDirection * localPositionX, localPositionY, localPositionZ];
        }

        const firstWingVertex = createSideVertex(0.73, 0.22, 1.15);
        const outerWingTipVertex = createSideVertex(2.94, 0.08, -1.56);
        const outerWingEdgeVertex = createSideVertex(3, 0.14, -2.04);
        const innerWingRootVertex = createSideVertex(1.01, 0.26, -1.8);
        shipModel.addQuad(
            firstWingVertex,
            outerWingTipVertex,
            outerWingEdgeVertex,
            innerWingRootVertex,
            primaryPaintColor,
        );
        shipModel.addQuad(
            innerWingRootVertex,
            outerWingEdgeVertex,
            createSideVertex(2.98, 0.02, -2.04),
            createSideVertex(0.97, 0.08, -1.83),
            black,
        );
        shipModel.addQuad(
            firstWingVertex,
            outerWingTipVertex,
            createSideVertex(2.94, -0.03, -1.56),
            createSideVertex(0.74, 0.12, 1.15),
            highlightPaintColor,
        );
        shipModel.addTriangle(
            createSideVertex(1, 0.16, -1.9),
            createSideVertex(2.98, 0.01, -2.04),
            createSideVertex(0.8, -0.12, 1.1),
            shadowPaintColor,
        );
        for (let stripeIndex = 0; stripeIndex < 2; stripeIndex++) {
            const stripePositionX = 1.63 + 0.21 * stripeIndex,
                wingTipZ = 1.15 - (stripePositionX - 0.73) * 1.226,
                wingRootZ = -1.8 - (stripePositionX - 1.01) * 0.12;
            shipModel.addQuad(
                createSideVertex(stripePositionX, 0.257 - (stripePositionX - 1) * 0.054, wingRootZ),
                createSideVertex(
                    stripePositionX + 0.125,
                    0.25 - (stripePositionX - 1) * 0.054,
                    wingRootZ - 0.017,
                ),
                createSideVertex(
                    stripePositionX + 0.052,
                    0.24 - 0.064 * (stripePositionX - 0.73),
                    wingTipZ - 0.068,
                ),
                createSideVertex(
                    stripePositionX - 0.08,
                    0.244 - 0.064 * (stripePositionX - 0.73),
                    wingTipZ + 0.094,
                ),
                white,
                1,
            );
        }
        shipModel.addQuad(
            createSideVertex(1.32, 0.245, -1.66),
            createSideVertex(2.98, 0.129, -1.901),
            createSideVertex(2.98, 0.159, -2.042),
            createSideVertex(1.31, 0.285, -1.84),
            black,
        );
        // Raked stabilizer.
        const stabilizerRootVertex = createSideVertex(2.86, 0.08, -1.5),
            stabilizerTopVertex = createSideVertex(3.17, 0.92, -1.86),
            stabilizerTipVertex = createSideVertex(3.22, 0.945, -2.32),
            stabilizerEdgeVertex = createSideVertex(2.99, 0.13, -2.055);
        shipModel.addQuad(
            stabilizerRootVertex,
            stabilizerTopVertex,
            stabilizerTipVertex,
            stabilizerEdgeVertex,
            primaryPaintColor,
        );
        shipModel.addQuad(
            stabilizerEdgeVertex,
            stabilizerTipVertex,
            createSideVertex(3.16, 0.945, -2.32),
            createSideVertex(2.92, 0.13, -2.055),
            highlightPaintColor,
        );
        shipModel.addQuad(
            createSideVertex(2.94, 0.205, -1.65),
            createSideVertex(3.155, 0.837, -1.906),
            createSideVertex(3.18, 0.855, -2.244),
            createSideVertex(2.982, 0.215, -1.99),
            coal,
        );
        shipModel.addQuad(
            createSideVertex(3.1, 0.69, -1.83),
            createSideVertex(3.13, 0.76, -1.88),
            createSideVertex(3.16, 0.781, -2.21),
            createSideVertex(3.14, 0.71, -2.17),
            white,
        );
        shipModel.addBox(
            sideDirection * 2.92,
            0.128,
            -2.054,
            0.115,
            0.058,
            0.032,
            sideDirection === 1 ? 0x27ffea : 0xff3e20,
            1,
        );
        // Twin turbines, concentric nozzle housing and vanes.
        shipModel.addHullSections(
            0.86 * sideDirection,
            [
                [-2.12, 0.64, 0, 0.35, 0.41],
                [-1.71, 0.74, 0, 0.45, 0.51],
                [-0.83, 0.76, 0.015, 0.46, 0.5],
                [0.47, 0.53, 0.056, 0.41, 0.32],
                [1.35, 0.19, 0.18, 0.24, 0.1],
            ],
            [coal, steel, black, black],
        );
        shipModel.addHullSections(
            0.86 * sideDirection,
            [
                [-1.93, 0.42, 0.407, 0.1, 0.055],
                [-1.61, 0.548, 0.444, 0.13, 0.08],
                [-0.64, 0.58, 0.48, 0.095, 0.114],
                [0.54, 0.36, 0.4, 0.12, 0.112],
                [1.72, 0.095, 0.31, 0.14, 0.07],
            ],
            [primaryPaintColor, highlightPaintColor, shadowPaintColor, black],
        );
        shipModel.addHullSections(
            0.86 * sideDirection,
            [
                [-2.39, 0.53, 0.04, 0.33, 0.32],
                [-2.17, 0.581, 0.043, 0.36, 0.35],
                [-2.095, 0.57, 0.04, 0.33, 0.31],
            ],
            [0x4c6881, steel, black, coal],
        );
        shipModel.addHullSections(
            0.86 * sideDirection,
            [
                [-2.405, 0.423, 0.04, 0.207, 0.207],
                [-2.39, 0.425, 0.04, 0.21, 0.21],
            ],
            [cyan, cyan, cyan, cyan],
            1,
        );
        shipModel.addHullSections(
            0.86 * sideDirection,
            [
                [-2.418, 0.368, 0.04, 0.147, 0.147],
                [-2.41, 0.37, 0.04, 0.15, 0.15],
            ],
            [white, white, white, white],
            1,
        );
        shipModel.addQuad(
            createSideVertex(1.37, -0.17, -1.67),
            createSideVertex(1.18, -0.63, -1.13),
            createSideVertex(1.22, -0.77, -0.13),
            createSideVertex(1.35, -0.12, 0.35),
            black,
        );
        if (!isLowDetail) {
            shipModel.addBox(sideDirection * 0.87, 0.552, -1.17, 0.56, 0.016, 0.69, black);
            for (let detailIndex = 0; detailIndex < 5; detailIndex++)
                shipModel.addBox(
                    sideDirection * 0.87,
                    0.573,
                    -1.414 + detailIndex * 0.127,
                    0.501,
                    0.038,
                    0.044,
                    0x617589,
                );
            for (let detailIndex = 0; detailIndex < 4; detailIndex++)
                shipModel.addBox(
                    sideDirection * 0.86,
                    0.41,
                    -2.32 + detailIndex * 0.057,
                    0.66,
                    0.052,
                    0.026,
                    coal,
                );
            for (let detailIndex = 0; detailIndex < 3; detailIndex++)
                shipModel.addBox(
                    0.86 * sideDirection + (detailIndex - 1) * 0.17,
                    0.04,
                    -2.424,
                    0.022,
                    0.28,
                    0.015,
                    0x1383a2,
                    1,
                );
            shipModel.addQuad(
                createSideVertex(1.41, 0.449, -1.59),
                createSideVertex(1.57, 0.39, -1.23),
                createSideVertex(1.59, 0.38, -1.41),
                createSideVertex(1.45, 0.427, -1.77),
                0xff4733,
                1,
            );
            shipModel.addBox(
                sideDirection * 0.198,
                0.461,
                -1.404,
                0.032,
                0.049,
                0.53,
                primaryPaintColor,
            );
            shipModel.addBox(sideDirection * 0.1, 0.297, -2.09, 0.13, 0.04, 0.03, 0xff4823, 1);
        }
    }
    for (let hullRidgeIndex = 0; hullRidgeIndex < 6; hullRidgeIndex++)
        shipModel.addBox(
            0,
            0.478 + hullRidgeIndex * 0.01,
            -1.35 + hullRidgeIndex * 0.12,
            0.35,
            0.028,
            0.064,
            coal,
        );
    return shipModel;
}
function createGateModel(isAirGate: boolean): MeshModel {
    const gateModel = new MeshModel();
    const innerRadius = 7.35;
    const gateColor = isAirGate ? 0xffdb19 : 0x2afaff;
    const startAngleRadians = isAirGate ? 0 : -0.26;
    const angularSweepRadians = isAirGate ? FULL_TURN_RADIANS : PI_RADIANS + 0.52;
    const segmentCount = isAirGate ? 20 : 12;

    gateModel.addSegmentedBand(
        0,
        0,
        0,
        innerRadius,
        innerRadius + 0.91,
        -0.33,
        0.41,
        startAngleRadians,
        startAngleRadians + angularSweepRadians,
        segmentCount * 3,
        black,
    );

    for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex++) {
        const segmentStartAngle =
            startAngleRadians + (angularSweepRadians * segmentIndex) / segmentCount;
        const segmentEndAngle = segmentStartAngle + angularSweepRadians / segmentCount;
        gateModel.addSegmentedBand(
            0,
            0,
            0,
            innerRadius + 0.4,
            innerRadius + 1.02,
            -0.45,
            0.5,
            segmentStartAngle + 0.006,
            segmentEndAngle - 0.006,
            2,
            segmentIndex % 3 === 0 ? coal : white,
        );
        gateModel.addSegmentedBand(
            0,
            0,
            0,
            innerRadius - 0.05,
            innerRadius + 0.27,
            -0.48,
            0.45,
            segmentStartAngle + 0.008,
            segmentEndAngle - 0.008,
            2,
            gateColor,
            1,
        );
        if (segmentIndex % 3 === 0) {
            gateModel.addSegmentedBand(
                0,
                0,
                0,
                innerRadius + 0.73,
                innerRadius + 0.89,
                -0.48,
                -0.46,
                segmentStartAngle + 0.042,
                segmentEndAngle - 0.042,
                1,
                gateColor,
                1,
            );
        }
    }

    if (!isAirGate) {
        for (const sideDirection of [-1, 1]) {
            gateModel.addBox(sideDirection * 7.89, -0.45, 0, 1.45, 3, 2, coal);
            gateModel.addBox(sideDirection * 7.89, 0.75, 0, 1.55, 0.3, 2.05, gateColor, 1);
            gateModel.addBox(sideDirection * 7.89, -1, 0, 1.89, 0.26, 2.38, gateColor, 1);
        }
    }

    for (const sideDirection of [-1, 1]) {
        for (let chevronIndex = 0; chevronIndex < 3; chevronIndex++) {
            const chevronCenterX = 6.61 * sideDirection;
            let chevronCenterY = chevronIndex * 0.76 - 0.1;
            if (isAirGate) {
                chevronCenterY -= 0.75;
            }
            gateModel.addTriangle(
                [chevronCenterX, chevronCenterY - 0.31, -0.44],
                [chevronCenterX, chevronCenterY + 0.31, -0.44],
                [chevronCenterX - sideDirection * 0.51, chevronCenterY, -0.44],
                gateColor,
                1,
            );
        }
    }

    return gateModel;
}

function createBarrierModel(): MeshModel {
    const barrierModel = new MeshModel();
    barrierModel.addBox(0, 1, 0, 5.8, 2.4, 1.3, black);
    barrierModel.addBox(0, 2.26, 0, 5.6, 0.22, 1.2, 0xff472f, 1);

    for (let warningStripeIndex = -2; warningStripeIndex <= 2; warningStripeIndex++) {
        barrierModel.addQuad(
            [warningStripeIndex - 1, 0.28, -0.66],
            [warningStripeIndex - 0.36, 0.28, -0.66],
            [warningStripeIndex + 0.8, 1.98, -0.66],
            [warningStripeIndex + 0.16, 1.98, -0.66],
            0xff3020,
            1,
        );
    }

    for (const sideDirection of [-1, 1]) {
        barrierModel.addBox(sideDirection * 2.76, 1.46, 0, 0.55, 3.2, 1.52, coal);
        barrierModel.addBox(sideDirection * 2.76, 2.72, 0, 0.62, 0.78, 1.56, 0xff281a, 1);
    }

    return barrierModel;
}

function createLaunchPadModel(): MeshModel {
    const launchPadModel = new MeshModel();

    function createLaunchPadVertex(
        lateralPosition: number,
        longitudinalPosition: number,
        heightOffset = 0.04,
    ): Vector3 {
        return [
            lateralPosition,
            0.08 + (longitudinalPosition + 13) * 0.068 + heightOffset,
            longitudinalPosition,
        ];
    }

    launchPadModel.addQuad(
        createLaunchPadVertex(-6.25, -13, 0),
        createLaunchPadVertex(6.25, -13, 0),
        createLaunchPadVertex(6.25, 1, 0),
        createLaunchPadVertex(-6.25, 1, 0),
        0x232830,
    );

    for (const sideDirection of [-1, 1]) {
        launchPadModel.addQuad(
            createLaunchPadVertex(5.53 * sideDirection, -13),
            createLaunchPadVertex(6.25 * sideDirection, -13),
            createLaunchPadVertex(6.25 * sideDirection, 1),
            createLaunchPadVertex(5.53 * sideDirection, 1),
            0xffbb09,
            1,
        );

        for (let arrowIndex = 0; arrowIndex < 3; arrowIndex++) {
            const arrowLongitudinalPosition = -12 + arrowIndex * 4.07;
            launchPadModel.addQuad(
                createLaunchPadVertex(0, arrowLongitudinalPosition + 2.34),
                createLaunchPadVertex(0, arrowLongitudinalPosition + 3.82),
                createLaunchPadVertex(sideDirection * 4.91, arrowLongitudinalPosition + 1.5),
                createLaunchPadVertex(sideDirection * 4.91, arrowLongitudinalPosition),
                0xffe728,
                1,
            );
        }
    }

    return launchPadModel;
}

function createPortalModel(): MeshModel {
    const portalModel = new MeshModel();

    for (let ringIndex = 0; ringIndex < 6; ringIndex++) {
        portalModel.addSegmentedBand(
            0,
            0,
            0,
            22 + ringIndex,
            22.5 + ringIndex,
            -ringIndex * 2,
            -ringIndex * 2 + 0.4,
            0,
            PI_RADIANS,
            40,
            ringIndex % 2 === 0 ? 0x52ffff : 0xac61ff,
            1,
        );
    }

    return portalModel;
}

function createFinishLineModel(): MeshModel {
    const finishLineModel = new MeshModel();

    for (const sideDirection of [-1, 1]) {
        finishLineModel.addBox(20 * sideDirection, 7, 0, 1.4, 16, 2, black);
        finishLineModel.addBox(20 * sideDirection, 7, -1, 0.38, 16, 0.1, white, 1);
    }

    finishLineModel.addBox(0, 14, 0, 42, 4, 2, 0xffdc18);
    for (let finishPanelIndex = -20; finishPanelIndex < 20; finishPanelIndex++) {
        for (let finishRowIndex = 0; finishRowIndex < 3; finishRowIndex++) {
            const panelColor = (finishPanelIndex + finishRowIndex) % 2 === 0 ? black : white;
            finishLineModel.addBox(
                finishPanelIndex + 0.5,
                13 + finishRowIndex,
                -1.1,
                1,
                1,
                0.12,
                panelColor,
                1,
            );
        }
    }
    for (let finishPanelIndex = -20; finishPanelIndex < 20; finishPanelIndex++) {
        for (let finishDepthIndex = 0; finishDepthIndex < 4; finishDepthIndex++) {
            const panelColor = (finishPanelIndex + finishDepthIndex) % 2 === 0 ? black : white;
            finishLineModel.addBox(
                finishPanelIndex + 0.5,
                0.11,
                finishDepthIndex - 2,
                1,
                0.09,
                1,
                panelColor,
                1,
            );
        }
    }

    return finishLineModel;
}
type SprayParticleSeed = [
    sideDirection: number,
    phase: number,
    lateralOffset: number,
    particleScale: number,
    speedMultiplier: number,
];
type RandomGenerator = () => number;
type CliffCrag = [radialScale: number, heightScale: number];
type CliffProfilePoint = [verticalProgress: number, radialScale: number];

function addCliffGeometry(
    meshModel: MeshModel,
    centerX: number,
    centerZ: number,
    baseRadius: number,
    summitHeight: number,
    course: Course,
    randomGenerator: RandomGenerator,
): void {
    const cragCount = 10;
    let previousRing: Vector3[] | undefined;
    const startingAngleRadians = randomGenerator() * FULL_TURN_RADIANS;
    const crags: CliffCrag[] = [];

    for (let cragIndex = 0; cragIndex < cragCount; cragIndex++) {
        crags.push([0.76 + randomGenerator() * 0.38, 0.87 + randomGenerator() * 0.21]);
    }

    const profilePoints: CliffProfilePoint[] =
        course.courseIndex === 2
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
    const centerOffsetX = (randomGenerator() - 0.5) * baseRadius * 0.6;
    const centerOffsetZ = (randomGenerator() - 0.5) * baseRadius * 0.7;

    for (const profilePoint of profilePoints) {
        const verticalProgress = profilePoint[0];
        const profileWidth = profilePoint[1];
        const nextRing: Vector3[] = [];

        for (let cragIndex = 0; cragIndex < cragCount; cragIndex++) {
            const [radialVariation, heightVariation] = crags[cragIndex];
            const cragAngleRadians =
                startingAngleRadians + (cragIndex * FULL_TURN_RADIANS) / cragCount;
            const cragRadius =
                (radialVariation + randomGenerator() * 0.128) * profileWidth * baseRadius;
            nextRing.push([
                centerX + cosine(cragAngleRadians) * cragRadius + centerOffsetX * verticalProgress,
                summitHeight * verticalProgress * heightVariation,
                centerZ + sine(cragAngleRadians) * cragRadius + centerOffsetZ * verticalProgress,
            ]);
        }

        if (previousRing) {
            const isUpperCliff = verticalProgress > 0.96;
            const faceMaterialId = isUpperCliff ? 5 : 4;
            const baseFaceColor = isUpperCliff ? course.terrainTopColor : course.cliffColor;

            for (let vertexIndex = 0; vertexIndex < cragCount; vertexIndex++) {
                const nextVertexIndex = (vertexIndex + 1) % cragCount;
                const faceColor = tintColor(baseFaceColor, 0.87 + randomGenerator() * 0.29);
                meshModel.addQuad(
                    previousRing[vertexIndex],
                    nextRing[vertexIndex],
                    nextRing[nextVertexIndex],
                    previousRing[nextVertexIndex],
                    faceColor,
                    faceMaterialId,
                );
            }
        }

        previousRing = nextRing;
    }

    if (!previousRing) return;

    const summitVertex: Vector3 = [centerX + centerOffsetX, summitHeight, centerZ + centerOffsetZ];
    for (let vertexIndex = 0; vertexIndex < cragCount; vertexIndex++) {
        const nextVertexIndex = (vertexIndex + 1) % cragCount;
        meshModel.addTriangle(
            previousRing[vertexIndex],
            previousRing[nextVertexIndex],
            summitVertex,
            course.terrainTopColor,
            5,
        );
    }
}

function addObservationTowerGeometry(
    meshModel: MeshModel,
    centerX: number,
    centerZ: number,
    towerHeight: number,
    course: Course,
): void {
    const towerScale = towerHeight / 25;
    meshModel.addBox(
        centerX,
        towerHeight * 0.38,
        centerZ,
        5 * towerScale,
        towerHeight * 0.89,
        5 * towerScale,
        coal,
    );
    meshModel.addBox(
        centerX + towerScale * 0.6,
        towerHeight * 0.51,
        centerZ,
        3.2 * towerScale,
        towerHeight * 1.02,
        3.2 * towerScale,
        steel,
    );

    for (const sideDirection of [-1, 1]) {
        meshModel.addBox(
            centerX + sideDirection * towerScale * 1.9,
            towerHeight * 0.44,
            centerZ - towerScale * 2.54,
            towerScale * 0.68,
            towerHeight * 0.89,
            0.4 * towerScale,
            white,
        );
        meshModel.addBox(
            centerX + sideDirection * towerScale * 1.9,
            towerHeight * 0.69,
            centerZ - towerScale * 2.81,
            towerScale * 0.44,
            towerHeight * 0.22,
            0.15 * towerScale,
            course.trimColor,
            1,
        );
    }

    for (let lightPanelIndex = 0; lightPanelIndex < 6; lightPanelIndex++) {
        const panelHeight = towerHeight * (0.43 + lightPanelIndex * 0.068);
        const panelColor = lightPanelIndex % 2 === 0 ? course.glowColor : steel;
        meshModel.addBox(
            centerX,
            panelHeight,
            centerZ - 2.56 * towerScale,
            towerScale * 2.63,
            0.34 * towerScale,
            0.23 * towerScale,
            panelColor,
            1,
        );
    }

    meshModel.addBox(
        centerX,
        towerHeight * 1.09,
        centerZ,
        0.25 * towerScale,
        towerHeight * 0.2,
        0.29 * towerScale,
        black,
    );
    meshModel.addBox(
        centerX,
        towerHeight * 1.19,
        centerZ,
        0.48 * towerScale,
        0.48 * towerScale,
        0.48 * towerScale,
        0xff493a,
        1,
    );
}

function createCourseChunkModel(course: Course, chunkStartDistance: number): MeshModel {
    const chunkModel = new MeshModel();
    const randomGenerator = createSeededRandomGenerator(
        9721 + chunkStartDistance * 3471 + course.courseIndex,
    );

    for (const sideDirection of [-1, 1]) {
        for (let railOffset = 0; railOffset < 180; railOffset += 9) {
            const railStartDistance = chunkStartDistance + railOffset;
            const railEndDistance = railStartDistance + 8;
            const railStartX =
                course.centerlineOffsetAtDistance(railStartDistance) + 21.5 * sideDirection;
            const railEndX =
                course.centerlineOffsetAtDistance(railEndDistance) + 21.5 * sideDirection;

            chunkModel.addQuad(
                [railStartX, 0.16, railStartDistance],
                [railEndX, 0.16, railEndDistance],
                [railEndX + sideDirection * 0.31, 0.16, railEndDistance],
                [railStartX + sideDirection * 0.31, 0.16, railStartDistance],
                course.glowColor,
                1,
            );

            if (railOffset % 27 === 0) {
                chunkModel.addBox(railStartX, 0, railStartDistance, 1.23, 1.55, 1.23, black);
                chunkModel.addBox(railStartX, 0.71, railStartDistance, 1.25, 0.19, 1.25, cyan, 1);
                chunkModel.addBox(railStartX, 1.27, railStartDistance, 0.36, 1.03, 0.36, white);
                chunkModel.addBox(
                    railStartX,
                    1.89,
                    railStartDistance,
                    0.39,
                    0.32,
                    0.39,
                    course.trimColor,
                    1,
                );
            }
        }

        for (let cliffClusterOffset = 0; cliffClusterOffset < 180; cliffClusterOffset += 60) {
            const cliffDistance = chunkStartDistance + cliffClusterOffset + randomGenerator() * 26;
            const cliffRadius = 7 + randomGenerator() * 19;
            const cliffCenterX =
                course.centerlineOffsetAtDistance(cliffDistance) +
                sideDirection * (32 + cliffRadius * 1.4 + randomGenerator() * 22);
            const cliffHeight = 14 + randomGenerator() * 60;

            if (randomGenerator() > 0.29) {
                addCliffGeometry(
                    chunkModel,
                    cliffCenterX,
                    cliffDistance,
                    cliffRadius,
                    cliffHeight,
                    course,
                    randomGenerator,
                );

                for (let outcropIndex = 0; outcropIndex < 4; outcropIndex++) {
                    const outcropRadius = cliffRadius * (0.16 + randomGenerator() * 0.29);
                    const outcropCenterX =
                        cliffCenterX -
                        sideDirection * cliffRadius * (0.42 + randomGenerator() * 0.63);
                    const outcropCenterZ =
                        cliffDistance + (randomGenerator() - 0.5) * cliffRadius * 1.7;
                    const outcropHeight = cliffHeight * (0.2 + randomGenerator() * 0.63);

                    addCliffGeometry(
                        chunkModel,
                        outcropCenterX,
                        outcropCenterZ,
                        outcropRadius,
                        outcropHeight,
                        course,
                        randomGenerator,
                    );
                }

                if (randomGenerator() > 0.74) {
                    addObservationTowerGeometry(
                        chunkModel,
                        cliffCenterX,
                        cliffDistance,
                        cliffHeight * 1.44,
                        course,
                    );
                } else if (course.courseIndex === 0 && cliffHeight > 25) {
                    const bridgeCenterX = cliffCenterX - cliffRadius * 0.82 * sideDirection;
                    for (let bridgeSpanIndex = 0; bridgeSpanIndex < 3; bridgeSpanIndex++) {
                        const bridgeBaseHeight = bridgeSpanIndex ? 2 : 0;
                        const bridgeSpanDistance = cliffDistance + bridgeSpanIndex * 1.24;
                        chunkModel.addQuad(
                            [
                                bridgeCenterX - 0.9 * sideDirection,
                                bridgeBaseHeight,
                                bridgeSpanDistance,
                            ],
                            [bridgeCenterX - 0.9 * sideDirection, 0, bridgeSpanDistance + 1.2],
                            [
                                bridgeCenterX + sideDirection * 2,
                                cliffHeight * 0.88,
                                bridgeSpanDistance + 0.6,
                            ],
                            [
                                bridgeCenterX + sideDirection * 2,
                                cliffHeight * 0.88,
                                bridgeSpanDistance,
                            ],
                            0xa9eafa,
                            6,
                        );
                    }
                }
            } else {
                addObservationTowerGeometry(
                    chunkModel,
                    cliffCenterX - sideDirection * cliffRadius,
                    cliffDistance,
                    cliffHeight,
                    course,
                );
            }

            for (let distantCragIndex = 0; distantCragIndex < 3; distantCragIndex++) {
                const distantCragX = cliffCenterX + sideDirection * (randomGenerator() * 86 + 32);
                const distantCragZ = cliffDistance + (randomGenerator() - 0.5) * 92;
                const distantCragRadius = randomGenerator() * 27 + 8;
                const distantCragHeight = randomGenerator() * 106 + 26;
                addCliffGeometry(
                    chunkModel,
                    distantCragX,
                    distantCragZ,
                    distantCragRadius,
                    distantCragHeight,
                    course,
                    randomGenerator,
                );
            }
        }

        const towerDistance = chunkStartDistance + 27 + (sideDirection === 1 ? 54 : 0);
        const towerCenterX =
            course.centerlineOffsetAtDistance(towerDistance) + sideDirection * 23.6;
        chunkModel.addBox(towerCenterX, 4, towerDistance, 0.23, 9, 0.24, coal);
        chunkModel.addBox(towerCenterX, 0.15, towerDistance, 1.9, 1.94, 1.94, coal);
        chunkModel.addQuad(
            [towerCenterX, 8.5, towerDistance],
            [towerCenterX + 3.2 * sideDirection, 8.5, towerDistance],
            [towerCenterX + 2 * sideDirection, 2, towerDistance],
            [towerCenterX, 2, towerDistance],
            course.trimColor,
            1,
        );

        for (let towerWindowIndex = 0; towerWindowIndex < 3; towerWindowIndex++) {
            const windowHeight = 4.84 + towerWindowIndex * 1.03;
            chunkModel.addQuad(
                [towerCenterX + 0.2 * sideDirection, windowHeight, towerDistance - 0.04],
                [towerCenterX + 1.89 * sideDirection, windowHeight + 0.65, towerDistance - 0.04],
                [towerCenterX + 1.89 * sideDirection, windowHeight + 1, towerDistance - 0.04],
                [towerCenterX + 0.2 * sideDirection, windowHeight + 0.35, towerDistance - 0.04],
                black,
            );
        }

        for (let stoneIndex = 0; stoneIndex < 12; stoneIndex++) {
            const stoneDistance = chunkStartDistance + randomGenerator() * 180;
            const stoneCenterX =
                course.centerlineOffsetAtDistance(stoneDistance) +
                sideDirection * (26 + randomGenerator() * 17);
            const stoneRadius = randomGenerator() * 2.6;
            const stoneTop: Vector3 = [stoneCenterX, stoneRadius * 1.3, stoneDistance];

            chunkModel.addTriangle(
                [stoneCenterX - stoneRadius, -0.3, stoneDistance - stoneRadius],
                [stoneCenterX + stoneRadius, -0.3, stoneDistance - stoneRadius],
                stoneTop,
                course.cliffColor,
                4,
            );
            chunkModel.addTriangle(
                [stoneCenterX + stoneRadius, -0.3, stoneDistance - stoneRadius],
                [stoneCenterX - stoneRadius, -0.3, stoneDistance + stoneRadius],
                stoneTop,
                course.cliffColor,
                4,
            );
        }
    }

    if (chunkStartDistance >= 0 && chunkStartDistance % 540 === 180) {
        const ringDistance = chunkStartDistance + 80;
        const ringCenterX = course.centerlineOffsetAtDistance(ringDistance);

        for (let archIndex = 0; archIndex < 3; archIndex++) {
            const archDistance = ringDistance + archIndex * 11;
            chunkModel.addSegmentedBand(
                ringCenterX,
                0,
                archDistance,
                39,
                42,
                -2,
                2,
                0,
                PI_RADIANS,
                36,
                coal,
            );
            chunkModel.addSegmentedBand(
                ringCenterX,
                0,
                archDistance,
                38.8,
                39.35,
                -2.06,
                2.1,
                0,
                PI_RADIANS,
                36,
                course.glowColor,
                1,
            );

            for (let archPanelIndex = 0; archPanelIndex < 18; archPanelIndex++) {
                const panelStartAngle = (PI_RADIANS * archPanelIndex) / 18 + 0.01;
                const panelEndAngle = (PI_RADIANS * (archPanelIndex + 1)) / 18 - 0.01;
                const panelColor = archPanelIndex % 4 ? steel : course.trimColor;
                chunkModel.addSegmentedBand(
                    ringCenterX,
                    0,
                    archDistance,
                    39.9,
                    42.3,
                    -2.24,
                    2.31,
                    panelStartAngle,
                    panelEndAngle,
                    2,
                    panelColor,
                );
            }
        }
    }

    return chunkModel;
}

function createSprayParticleSeeds(): SprayParticleSeed[] {
    const randomGenerator = createSeededRandomGenerator(1024);
    const particleSeeds: SprayParticleSeed[] = [];

    for (let particleIndex = 0; particleIndex < 290; particleIndex++) {
        particleSeeds.push([
            particleIndex % 2 === 0 ? 1 : -1,
            randomGenerator(),
            randomGenerator(),
            randomGenerator(),
            randomGenerator(),
        ]);
    }

    return particleSeeds;
}

const sprayParticleSeeds = createSprayParticleSeeds();
const meshVS = `#version 300 es
precision highp float;
layout(location=0) in vec3 modelPosition;
layout(location=1) in vec3 modelNormal;
layout(location=2) in vec3 modelAlbedo;
layout(location=3) in float materialCode;
uniform vec3 cameraPosition, objectTranslation, objectRotation;
uniform vec4 projectionParameters;
uniform vec2 cameraYawBasis;
uniform float reflectionScale, objectScale;
out vec3 surfaceColor, interpolatedNormal, worldPosition;
out float vertexCameraDepth;
flat out float vertexMaterialCode;

vec3 rotateModelVector(vec3 vectorToRotate) {
    float rollAngleRadians = objectRotation.z;
    float pitchAngleRadians = objectRotation.x;
    float yawAngleRadians = objectRotation.y;
    vectorToRotate.xy = mat2(
        cos(rollAngleRadians), sin(rollAngleRadians),
        -sin(rollAngleRadians), cos(rollAngleRadians)
    ) * vectorToRotate.xy;
    vectorToRotate.yz = mat2(
        cos(pitchAngleRadians), -sin(pitchAngleRadians),
        sin(pitchAngleRadians), cos(pitchAngleRadians)
    ) * vectorToRotate.yz;
    vectorToRotate.xz = mat2(
        cos(yawAngleRadians), -sin(yawAngleRadians),
        sin(yawAngleRadians), cos(yawAngleRadians)
    ) * vectorToRotate.xz;
    return vectorToRotate;
}

void main() {
    vec3 rotatedModelPosition = rotateModelVector(modelPosition * objectScale) + objectTranslation;
    worldPosition = rotatedModelPosition;
    interpolatedNormal = rotateModelVector(modelNormal);
    surfaceColor = modelAlbedo;
    vertexMaterialCode = materialCode;
    rotatedModelPosition.y *= reflectionScale;
    rotatedModelPosition -= cameraPosition;

    float cameraDepth = dot(rotatedModelPosition.xz, cameraYawBasis);
    float horizontalScreenPosition =
        rotatedModelPosition.x * cameraYawBasis.y - rotatedModelPosition.z * cameraYawBasis.x;
    gl_Position = vec4(
        horizontalScreenPosition * projectionParameters.x + projectionParameters.w * cameraDepth,
        rotatedModelPosition.y * projectionParameters.y + projectionParameters.z * cameraDepth,
        cameraDepth * 1.00025 - 0.32,
        cameraDepth
    );
    vertexCameraDepth = cameraDepth;
}`;

const meshFS = `#version 300 es
precision highp float;
in vec3 surfaceColor, interpolatedNormal, worldPosition;
in float vertexCameraDepth;
flat in float vertexMaterialCode;
uniform vec3 cameraPosition, mistColor, lightingMultipliers;
uniform sampler2D noiseTexture;
uniform float elapsedSeconds, isStudioRendering, isGhostRendering, reflectionScale;
out vec4 fragmentColor;

float sampleNoiseTexture(vec2 textureCoordinate) {
    return texture(noiseTexture, textureCoordinate * 0.00390625).r;
}

void main() {
    if (worldPosition.y < -0.03 && isStudioRendering < 0.5) discard;

    vec3 viewDirection = normalize(cameraPosition - worldPosition);
    vec3 surfaceNormal = normalize(interpolatedNormal);
    if (dot(viewDirection, surfaceNormal) < 0.0) surfaceNormal = -surfaceNormal;
    vec3 sunlightDirection = normalize(vec3(0.64, 0.82, 0.29));
    float diffuseLighting = max(0.0, dot(surfaceNormal, sunlightDirection));
    float rimLighting = pow(max(0.0, 1.0 - abs(dot(surfaceNormal, viewDirection))), 3.0);
    vec3 halfwayDirection = normalize(sunlightDirection + viewDirection);
    float specularLighting = pow(max(0.0, dot(halfwayDirection, surfaceNormal)), 28.0);
    vec3 shadedColor = surfaceColor;

    if (vertexMaterialCode < 0.5) {
        shadedColor *=
            vec3(0.31, 0.36, 0.47) +
            lightingMultipliers * (0.21 + 0.48 * diffuseLighting) +
            surfaceNormal.y * 0.15;
        shadedColor +=
            rimLighting * 0.17 +
            specularLighting * 0.51 +
            pow(max(0.0, dot(halfwayDirection, surfaceNormal)), 110.0) * 0.6;
    } else if (vertexMaterialCode < 1.5) {
        shadedColor = surfaceColor * 1.16 + vec3(0.017);
    } else if (vertexMaterialCode < 3.5) {
        vec3 reflectedViewDirection = reflect(-viewDirection, surfaceNormal);
        float reflectionNoise = sampleNoiseTexture(reflectedViewDirection.xy * 13.0);
        shadedColor = mix(
            vec3(0.01, 0.041, 0.103),
            vec3(0.27, 0.54, 0.86),
            smoothstep(0.15, 1.0, reflectedViewDirection.y)
        );
        shadedColor +=
            reflectionNoise * 0.09 +
            smoothstep(0.77, 0.82, reflectionNoise) * 0.21 +
            rimLighting * 0.6 +
            specularLighting * 1.4;
    } else if (vertexMaterialCode < 5.5) {
        vec2 terrainNoiseCoordinate =
            vec2(worldPosition.x + worldPosition.z * 0.76, worldPosition.y * 0.71);
        float terrainNoise =
            sampleNoiseTexture(terrainNoiseCoordinate * 0.25) * 0.4 +
            sampleNoiseTexture(terrainNoiseCoordinate * vec2(1.5, 0.32)) * 0.28 +
            sampleNoiseTexture(terrainNoiseCoordinate * vec2(4.0, 1.1)) * 0.22 +
            sampleNoiseTexture(terrainNoiseCoordinate * 12.0) * 0.10;
        shadedColor *= 0.4 + terrainNoise * 1.14;
        shadedColor *=
            vec3(0.24, 0.38, 0.52) +
            lightingMultipliers * (0.19 + diffuseLighting * 0.76) +
            surfaceNormal.y * 0.099;
        shadedColor += step(0.64, terrainNoise) * 0.074;
        shadedColor = mix(
            vec3(0.72, 0.94, 1.0),
            shadedColor,
            smoothstep(-0.09, 0.54 + sampleNoiseTexture(terrainNoiseCoordinate) * 0.16, worldPosition.y)
        );
    } else {
        float detailNoise = sampleNoiseTexture(
            worldPosition.xy * vec2(3.0, 0.31) + vec2(0.2, elapsedSeconds * 6.0)
        );
        shadedColor *= 0.8 + 0.2 * detailNoise;
    }

    float fogAmount =
        1.0 - exp(-0.00195 * max(0.0, vertexCameraDepth - 17.0) -
                  0.0000080 * vertexCameraDepth * vertexCameraDepth);
    fogAmount = max(fogAmount, smoothstep(340.0, 525.0, vertexCameraDepth));
    if (isGhostRendering > 0.5) {
        shadedColor = vec3(0.2, 0.99, 1.0) + rimLighting * 0.44;
        if (mod(gl_FragCoord.y, 4.0) < 1.0) discard;
    }
    fragmentColor = vec4(
        mix(shadedColor, mistColor, fogAmount),
        isGhostRendering > 0.5 ? 0.4 : 1.0
    );
}`;

const oceanVS = `#version 300 es
out vec2 textureCoordinate;

void main() {
    textureCoordinate = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
    gl_Position = vec4(textureCoordinate * 2.0 - 1.0, 0.9999, 1.0);
}`;

const oceanFS = `#version 300 es
precision highp float;
in vec2 textureCoordinate;
out vec4 fragmentColor;
uniform sampler2D skyTexture, reflectionTexture, noiseTexture;
uniform vec3 cameraPosition, mistColor, waterColor, lightingMultipliers, shipPosition;
uniform vec4 projectionParameters;
uniform vec2 cameraYawBasis;
uniform float elapsedSeconds, courseLightingLevel;

vec2 sampleNoiseTexture(vec2 textureCoordinate) {
    return texture(noiseTexture, textureCoordinate / 256.0).rg - 0.5;
}

vec3 sampleCloudColor(vec2 normalizedScreenPosition) {
    float cloudTextureWidth = clamp(
        projectionParameters.y / projectionParameters.x * 0.335 /
            (1.0 - projectionParameters.z),
        0.134,
        0.50
    );
    float cloudTextureX = clamp(
        0.5 +
            (normalizedScreenPosition.x - projectionParameters.w) * cloudTextureWidth +
            cameraYawBasis.x * (0.50 - cloudTextureWidth) * 0.45,
        0.002,
        0.998
    );
    float verticalHorizonProgress = clamp(
        1.0 -
            (normalizedScreenPosition.y - projectionParameters.z) /
                max(0.1, 1.0 - projectionParameters.z),
        0.0,
        1.0
    );
    float cloudTextureTop =
        courseLightingLevel < 0.5 ? 1.0 : (courseLightingLevel < 1.5 ? 419.0 : 837.0);
    float cloudTextureHorizon =
        courseLightingLevel < 0.5 ? 382.0 : (courseLightingLevel < 1.5 ? 784.0 : 1199.0);
    float cloudTextureY =
        mix(cloudTextureTop + 2.0, cloudTextureHorizon, verticalHorizonProgress) / 1254.0;
    return texture(skyTexture, vec2(cloudTextureX, cloudTextureY)).rgb;
}

void main() {
    vec2 normalizedScreenPosition = textureCoordinate * 2.0 - 1.0;
    vec2 viewRay = (normalizedScreenPosition - projectionParameters.wz) / projectionParameters.xy;
    if (viewRay.y >= -0.00002) {
        fragmentColor = vec4(sampleCloudColor(normalizedScreenPosition), 1.0);
        return;
    }

    float distanceToWater = -cameraPosition.y / viewRay.y;
    vec2 horizontalViewDirection = vec2(
        cameraYawBasis.y * viewRay.x + cameraYawBasis.x,
        cameraYawBasis.y - cameraYawBasis.x * viewRay.x
    );
    vec2 waterWorldPosition = cameraPosition.xz + distanceToWater * horizontalViewDirection;
    vec2 waterNoiseCoordinate = waterWorldPosition * vec2(0.48, 1.31);
    vec2 largeWaveNoise = sampleNoiseTexture(
        waterNoiseCoordinate * 0.33 + vec2(elapsedSeconds * 0.11, -elapsedSeconds * 0.29)
    );
    vec2 mediumWaveNoise = sampleNoiseTexture(
        waterNoiseCoordinate * 1.5 + vec2(-elapsedSeconds * 0.31, elapsedSeconds * 0.82)
    );
    vec2 smallWaveNoise = sampleNoiseTexture(
        waterNoiseCoordinate * 5.1 + vec2(elapsedSeconds * 0.68, -elapsedSeconds * 1.7)
    );
    vec2 fineWaveNoise = sampleNoiseTexture(
        waterNoiseCoordinate * 13.5 + vec2(0.43, elapsedSeconds * 3.0)
    );
    vec2 waterSlope =
        largeWaveNoise * 0.52 + mediumWaveNoise * 0.46 + smallWaveNoise * 0.29 + fineWaveNoise * 0.18;
    float distanceFade = 1.0 - smoothstep(36.0, 300.0, distanceToWater);
    waterSlope *= 0.69 + 0.31 * distanceFade;

    vec3 waterSurfaceNormal = normalize(vec3(waterSlope.x * 0.71, 1.0, waterSlope.y));
    vec3 viewDirection = normalize(
        vec3(-horizontalViewDirection.x, -viewRay.y, -horizontalViewDirection.y)
    );
    float fresnelReflection = pow(1.0 - max(0.0, dot(waterSurfaceNormal, viewDirection)), 3.3);
    float waterNoiseBrightness = texture(noiseTexture, waterWorldPosition * 0.00026).b;
    vec3 baseWaterColor =
        waterColor * (0.68 + waterNoiseBrightness * 0.48 + 0.24 * largeWaveNoise.x) +
        lightingMultipliers * vec3(0.0, 0.1, 0.078) * distanceFade;
    vec3 reflectedSkyColor = sampleCloudColor(
        vec2(
            normalizedScreenPosition.x + waterSlope.x * 0.18,
            2.0 * projectionParameters.z - normalizedScreenPosition.y + waterSlope.y * 0.52
        )
    );
    vec2 reflectionScreenPosition = clamp(
        textureCoordinate + vec2(0.021, 0.048) * waterSlope,
        vec2(0.002),
        vec2(0.998)
    );
    vec4 reflectedSurface = texture(reflectionTexture, reflectionScreenPosition);
    reflectedSkyColor = mix(reflectedSkyColor, reflectedSurface.rgb, reflectedSurface.a);
    vec3 shadedWaterColor = mix(
        baseWaterColor,
        reflectedSkyColor,
        0.125 + 0.63 * fresnelReflection
    );
    shadedWaterColor +=
        vec3(0.03, 0.17, 0.16) *
        lightingMultipliers *
        max(0.0, -waterSlope.y + abs(waterSlope.x) * 0.43);

    vec3 sunlightDirection = normalize(vec3(
        courseLightingLevel > 0.5 ? -0.41 : 0.66,
        courseLightingLevel > 0.5 ? 0.21 : 0.6,
        1.0
    ));
    vec3 halfwayDirection = normalize(viewDirection + sunlightDirection);
    float specularAlignment = max(0.0, dot(waterSurfaceNormal, halfwayDirection));
    float sunHighlight = pow(specularAlignment, 148.0) + 0.39 * pow(specularAlignment, 18.0);
    shadedWaterColor +=
        lightingMultipliers * (courseLightingLevel > 1.5 ? 0.32 : 1.0) * sunHighlight;
    shadedWaterColor +=
        smoothstep(
            0.31,
            0.61,
            smallWaveNoise.x + mediumWaveNoise.y * 0.45 + fineWaveNoise.x * 0.28
        ) *
        vec3(0.16, 0.24, 0.23) * distanceFade;

    vec2 distanceFromShip = waterWorldPosition - shipPosition.xz;
    shadedWaterColor *=
        1.0 -
        0.6 * exp(-dot(distanceFromShip, distanceFromShip) * 0.21) *
            exp(-shipPosition.y * 0.23);
    shadedWaterColor = mix(
        shadedWaterColor,
        mistColor,
        smoothstep(125.0, 710.0, distanceToWater) * 0.88
    );
    fragmentColor = vec4(shadedWaterColor, 1.0);
}`;
const horizonTextureAtlas = new Image();
horizonTextureAtlas.src = new URL("./assets/horizons.webp", import.meta.url).href;
const hangarCourse = new Course(0);
function getProgramUniform(
    programInfo: WebGLProgramInfo,
    uniformName: string,
): WebGLUniformLocation | null {
    return programInfo.uniformLocations.get(uniformName) ?? null;
}

function buildWebGLProgram(
    renderingContext: WebGL2RenderingContext,
    vertexShaderSource: string,
    fragmentShaderSource: string,
): WebGLProgramInfo {
    const linkedProgram = renderingContext.createProgram();
    if (!linkedProgram) {
        throw new Error("The browser could not create a WebGL program.");
    }

    const shaderStages: [shaderType: number, shaderSource: string][] = [
        [renderingContext.VERTEX_SHADER, vertexShaderSource],
        [renderingContext.FRAGMENT_SHADER, fragmentShaderSource],
    ];

    for (const shaderStage of shaderStages) {
        const shader = renderingContext.createShader(shaderStage[0]);
        if (!shader) {
            throw new Error("The browser could not create a WebGL shader.");
        }

        renderingContext.shaderSource(shader, shaderStage[1]);
        renderingContext.compileShader(shader);
        if (!renderingContext.getShaderParameter(shader, renderingContext.COMPILE_STATUS)) {
            const shaderError = renderingContext.getShaderInfoLog(shader);
            renderingContext.deleteShader(shader);
            throw new Error(shaderError ?? "A WebGL shader failed to compile.");
        }

        renderingContext.attachShader(linkedProgram, shader);
        renderingContext.deleteShader(shader);
    }

    renderingContext.linkProgram(linkedProgram);
    if (!renderingContext.getProgramParameter(linkedProgram, renderingContext.LINK_STATUS)) {
        const programError = renderingContext.getProgramInfoLog(linkedProgram);
        renderingContext.deleteProgram(linkedProgram);
        throw new Error(programError ?? "A WebGL program failed to link.");
    }

    const uniformLocations = new Map<string, WebGLUniformLocation | null>();
    const activeUniformCount = renderingContext.getProgramParameter(
        linkedProgram,
        renderingContext.ACTIVE_UNIFORMS,
    ) as number;

    for (let uniformIndex = 0; uniformIndex < activeUniformCount; uniformIndex++) {
        const activeUniform = renderingContext.getActiveUniform(linkedProgram, uniformIndex);
        if (activeUniform) {
            uniformLocations.set(
                activeUniform.name,
                renderingContext.getUniformLocation(linkedProgram, activeUniform.name),
            );
        }
    }

    return { program: linkedProgram, uniformLocations };
}

class WebGLRenderer {
    canvas: HTMLCanvasElement;
    studio: boolean;
    meshes = new Map<string, Mesh>();
    courseChunks = new Map<number, Mesh>();
    scale = 1;
    gl: WebGL2RenderingContext;
    mainProgram: WebGLProgramInfo;
    oceanProgram: WebGLProgramInfo;
    noiseTexture: WebGLTexture;
    skyTexture: WebGLTexture;
    reflectionFramebuffer: WebGLFramebuffer;
    reflectionTexture: WebGLTexture;
    reflectionDepthBuffer: WebGLRenderbuffer;
    hasLoadedHorizonTexture = false;
    canvasWidth = 0;
    canvasHeight = 0;
    reflectionWidth = 0;
    reflectionHeight = 0;
    course: Course = hangarCourse;
    elapsedSeconds = 0;
    cameraPosition: Vector3 = [0, 0, 0];
    cameraYawSine = 0;
    cameraYawCosine = 1;
    projectionParameters: [number, number, number, number] = [0, 0, 0, 0];
    race: Race | null = null;
    sceneRenderOperations: SceneRenderOperation[] = [];

    constructor(canvas: HTMLCanvasElement, studio = false) {
        this.canvas = canvas;
        this.studio = studio;

        const renderingContext = canvas.getContext("webgl2", {
            antialias: true,
            alpha: studio,
            powerPreference: "high-performance",
            premultipliedAlpha: false,
        });
        if (!renderingContext) {
            throw new Error("WebGL 2 is unavailable.");
        }
        this.gl = renderingContext;

        this.mainProgram = buildWebGLProgram(renderingContext, meshVS, meshFS);
        this.oceanProgram = buildWebGLProgram(renderingContext, oceanVS, oceanFS);

        const noiseTexture = renderingContext.createTexture();
        const skyTexture = renderingContext.createTexture();
        const reflectionFramebuffer = renderingContext.createFramebuffer();
        const reflectionTexture = renderingContext.createTexture();
        const reflectionDepthBuffer = renderingContext.createRenderbuffer();
        if (
            !noiseTexture ||
            !skyTexture ||
            !reflectionFramebuffer ||
            !reflectionTexture ||
            !reflectionDepthBuffer
        ) {
            throw new Error("The browser could not allocate WebGL scene resources.");
        }

        this.noiseTexture = noiseTexture;
        this.skyTexture = skyTexture;
        this.reflectionFramebuffer = reflectionFramebuffer;
        this.reflectionTexture = reflectionTexture;
        this.reflectionDepthBuffer = reflectionDepthBuffer;

        renderingContext.activeTexture(renderingContext.TEXTURE0);
        renderingContext.bindTexture(renderingContext.TEXTURE_2D, this.noiseTexture);
        const noisePixels = new Uint8Array(256 * 256 * 4);
        const noiseRandomGenerator = createSeededRandomGenerator(112);
        for (
            let pixelChannelIndex = 0;
            pixelChannelIndex < noisePixels.length;
            pixelChannelIndex++
        ) {
            noisePixels[pixelChannelIndex] = noiseRandomGenerator() * 256;
        }
        renderingContext.texImage2D(
            renderingContext.TEXTURE_2D,
            0,
            renderingContext.RGBA,
            256,
            256,
            0,
            renderingContext.RGBA,
            renderingContext.UNSIGNED_BYTE,
            noisePixels,
        );
        renderingContext.generateMipmap(renderingContext.TEXTURE_2D);
        renderingContext.texParameteri(
            renderingContext.TEXTURE_2D,
            renderingContext.TEXTURE_MIN_FILTER,
            renderingContext.LINEAR_MIPMAP_LINEAR,
        );

        renderingContext.activeTexture(renderingContext.TEXTURE1);
        renderingContext.bindTexture(renderingContext.TEXTURE_2D, this.skyTexture);
        renderingContext.texImage2D(
            renderingContext.TEXTURE_2D,
            0,
            renderingContext.RGBA,
            1,
            1,
            0,
            renderingContext.RGBA,
            renderingContext.UNSIGNED_BYTE,
            new Uint8Array([86, 178, 237, 255]),
        );
        renderingContext.texParameteri(
            renderingContext.TEXTURE_2D,
            renderingContext.TEXTURE_MIN_FILTER,
            renderingContext.LINEAR,
        );

        this.loadHorizonTexture();
    }

    loadHorizonTexture(): void {
        if (
            !horizonTextureAtlas.complete ||
            !horizonTextureAtlas.naturalWidth ||
            this.hasLoadedHorizonTexture
        ) {
            return;
        }

        this.gl.activeTexture(this.gl.TEXTURE1);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.skyTexture);
        this.gl.texImage2D(
            this.gl.TEXTURE_2D,
            0,
            this.gl.RGBA,
            this.gl.RGBA,
            this.gl.UNSIGNED_BYTE,
            horizonTextureAtlas,
        );
        this.hasLoadedHorizonTexture = true;
    }

    bindModel(model: MeshModel): Mesh {
        const vertexArray = this.gl.createVertexArray();
        const vertexBuffer = this.gl.createBuffer();
        if (!vertexArray || !vertexBuffer) {
            throw new Error("The browser could not allocate a WebGL mesh.");
        }

        this.gl.bindVertexArray(vertexArray);
        this.gl.bindBuffer(this.gl.ARRAY_BUFFER, vertexBuffer);
        this.gl.bufferData(
            this.gl.ARRAY_BUFFER,
            new Float32Array(model.vertexData),
            this.gl.STATIC_DRAW,
        );

        for (let attributeIndex = 0; attributeIndex < 4; attributeIndex++) {
            this.gl.enableVertexAttribArray(attributeIndex);
            this.gl.vertexAttribPointer(
                attributeIndex,
                attributeIndex === 3 ? 1 : 3,
                this.gl.FLOAT,
                false,
                40,
                attributeIndex * 12,
            );
        }

        this.gl.bindVertexArray(null);
        return {
            vertexArray,
            vertexBuffer,
            vertexCount: model.vertexData.length / 10,
        };
    }

    releaseMesh(mesh: Mesh): void {
        if (mesh.vertexBuffer) {
            this.gl.deleteBuffer(mesh.vertexBuffer);
        }
        if (mesh.vertexArray) {
            this.gl.deleteVertexArray(mesh.vertexArray);
        }
    }

    getStaticMesh(meshKey: string, createModel: () => MeshModel): Mesh {
        let mesh = this.meshes.get(meshKey);
        if (!mesh) {
            mesh = this.bindModel(createModel());
            this.meshes.set(meshKey, mesh);
        }

        return mesh;
    }

    getShipMesh(paintColor: number, isLowDetail: boolean): Mesh {
        const meshKey = String(paintColor) + (isLowDetail ? "low-detail" : "high-detail");
        let mesh = this.meshes.get(meshKey);
        if (!mesh) {
            mesh = this.bindModel(createSkimmerModel(paintColor, isLowDetail));
            this.meshes.set(meshKey, mesh);
        }

        return mesh;
    }

    getGateMesh(isAerialGate: boolean): Mesh {
        const meshKey = isAerialGate ? "aerial-gate" : "water-gate";
        let mesh = this.meshes.get(meshKey);
        if (!mesh) {
            mesh = this.bindModel(createGateModel(isAerialGate));
            this.meshes.set(meshKey, mesh);
        }

        return mesh;
    }

    resizeCanvas(): void {
        const devicePixelRatio = window.devicePixelRatio || 1;
        const pixelScale =
            minimum(
                devicePixelRatio,
                this.studio ? 2 : 1.65,
                squareRoot(2450000 / (this.canvas.clientWidth * this.canvas.clientHeight)),
            ) * this.scale;
        const nextCanvasWidth = maximum(
            2,
            roundToNearestInteger(this.canvas.clientWidth * pixelScale),
        );
        const nextCanvasHeight = maximum(
            2,
            roundToNearestInteger(this.canvas.clientHeight * pixelScale),
        );

        if (nextCanvasWidth === this.canvasWidth && nextCanvasHeight === this.canvasHeight) {
            return;
        }

        this.canvasWidth = this.canvas.width = nextCanvasWidth;
        this.canvasHeight = this.canvas.height = nextCanvasHeight;
        this.reflectionWidth = roundToNearestInteger(nextCanvasWidth * 0.48);
        this.reflectionHeight = roundToNearestInteger(nextCanvasHeight * 0.48);

        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.reflectionFramebuffer);
        this.gl.activeTexture(this.gl.TEXTURE2);
        this.gl.bindTexture(this.gl.TEXTURE_2D, this.reflectionTexture);
        this.gl.texImage2D(
            this.gl.TEXTURE_2D,
            0,
            this.gl.RGBA,
            this.reflectionWidth,
            this.reflectionHeight,
            0,
            this.gl.RGBA,
            this.gl.UNSIGNED_BYTE,
            null,
        );
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
        this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
        this.gl.framebufferTexture2D(
            this.gl.FRAMEBUFFER,
            this.gl.COLOR_ATTACHMENT0,
            this.gl.TEXTURE_2D,
            this.reflectionTexture,
            0,
        );
        this.gl.bindRenderbuffer(this.gl.RENDERBUFFER, this.reflectionDepthBuffer);
        this.gl.renderbufferStorage(
            this.gl.RENDERBUFFER,
            this.gl.DEPTH_COMPONENT16,
            this.reflectionWidth,
            this.reflectionHeight,
        );
        this.gl.framebufferRenderbuffer(
            this.gl.FRAMEBUFFER,
            this.gl.DEPTH_ATTACHMENT,
            this.gl.RENDERBUFFER,
            this.reflectionDepthBuffer,
        );
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    }

    setCommonProgramUniforms(programInfo: WebGLProgramInfo): void {
        this.gl.useProgram(programInfo.program);
        this.gl.uniform3fv(getProgramUniform(programInfo, "cameraPosition"), this.cameraPosition);
        this.gl.uniform2f(
            getProgramUniform(programInfo, "cameraYawBasis"),
            this.cameraYawSine,
            this.cameraYawCosine,
        );
        this.gl.uniform4fv(
            getProgramUniform(programInfo, "projectionParameters"),
            this.projectionParameters,
        );
        this.gl.uniform3fv(
            getProgramUniform(programInfo, "mistColor"),
            convertHexColorToNormalizedRgb(this.course.mistColor),
        );
        this.gl.uniform3fv(
            getProgramUniform(programInfo, "lightingMultipliers"),
            this.course.lightingMultipliers,
        );
        this.gl.uniform1i(getProgramUniform(programInfo, "noiseTexture"), 0);
        this.gl.uniform1f(getProgramUniform(programInfo, "elapsedSeconds"), this.elapsedSeconds);
    }

    drawMesh(
        mesh: Mesh,
        worldPositionX = 0,
        worldPositionY = 0,
        worldPositionZ = 0,
        yawAngleRadians = 0,
        pitchAngleRadians = 0,
        rollAngleRadians = 0,
        modelScale = 1,
    ): void {
        this.gl.uniform3f(
            getProgramUniform(this.mainProgram, "objectTranslation"),
            worldPositionX,
            worldPositionY,
            worldPositionZ,
        );
        this.gl.uniform3f(
            getProgramUniform(this.mainProgram, "objectRotation"),
            pitchAngleRadians,
            yawAngleRadians,
            rollAngleRadians,
        );
        this.gl.uniform1f(getProgramUniform(this.mainProgram, "objectScale"), modelScale);
        this.gl.bindVertexArray(mesh.vertexArray);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, mesh.vertexCount);
    }

    renderHangarShip(paintColor: number, yawAngleRadians: number, elapsedSeconds: number): void {
        this.resizeCanvas();
        this.course = hangarCourse;
        this.elapsedSeconds = elapsedSeconds;
        this.cameraPosition = [0, 3.4, -8.6];
        this.cameraYawSine = 0;
        this.cameraYawCosine = 1;

        const verticalFocalScale = minimum(1.73, (this.canvasWidth / this.canvasHeight) * 1.07);
        this.projectionParameters = [
            (verticalFocalScale * 2 * this.canvasHeight) / this.canvasWidth,
            verticalFocalScale * 2,
            0.91 * verticalFocalScale,
            0,
        ];

        this.gl.viewport(0, 0, this.canvasWidth, this.canvasHeight);
        this.gl.enable(this.gl.DEPTH_TEST);
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.setCommonProgramUniforms(this.mainProgram);
        this.gl.uniform1f(getProgramUniform(this.mainProgram, "isStudioRendering"), 1);
        this.gl.uniform1f(getProgramUniform(this.mainProgram, "reflectionScale"), 1);
        this.gl.uniform1f(getProgramUniform(this.mainProgram, "isGhostRendering"), 0);
        this.drawMesh(
            this.getShipMesh(paintColor, false),
            0,
            0,
            0,
            yawAngleRadians,
            0.035,
            sine(elapsedSeconds) * 0.035,
        );
    }

    prepareCourseGeometry(course: Course, playerDistance: number): void {
        if (this.course !== course) {
            for (const mesh of this.courseChunks.values()) {
                this.releaseMesh(mesh);
            }
            this.courseChunks.clear();
            this.course = course;
        }

        const firstChunkDistance = floorToInteger((playerDistance - 40) / 180) * 180;
        for (const [chunkDistance, mesh] of this.courseChunks) {
            if (chunkDistance < firstChunkDistance || chunkDistance > firstChunkDistance + 720) {
                this.releaseMesh(mesh);
                this.courseChunks.delete(chunkDistance);
            }
        }

        for (let chunkOffset = 0; chunkOffset <= 720; chunkOffset += 180) {
            const chunkDistance = firstChunkDistance + chunkOffset;
            if (!this.courseChunks.has(chunkDistance)) {
                this.courseChunks.set(
                    chunkDistance,
                    this.bindModel(createCourseChunkModel(course, chunkDistance)),
                );
            }
        }
    }

    drawCourseMarker(
        mesh: Mesh,
        distanceAlongCourse: number,
        lateralPosition: number,
        worldPositionY: number,
    ): void {
        const worldPositionX =
            this.course.centerlineOffsetAtDistance(distanceAlongCourse) + lateralPosition;
        const yawAngleRadians =
            Math.atan(this.course.centerlineSlopeAtDistance(distanceAlongCourse)) * 0.72;
        this.drawMesh(mesh, worldPositionX, worldPositionY, distanceAlongCourse, yawAngleRadians);
    }

    isCourseMarkerVisible(
        distanceAlongCourse: number,
        playerDistance: number,
        isReflectionPass: boolean,
    ): boolean {
        return (
            distanceAlongCourse > playerDistance - 14 &&
            distanceAlongCourse < playerDistance + (isReflectionPass ? 140 : 390)
        );
    }

    appendShipRenderOperation(ship: Ship | null, playerShip: Ship): void {
        if (
            !ship ||
            ship.distanceAlongCourse < playerShip.distanceAlongCourse - 5 ||
            ship.distanceAlongCourse > playerShip.distanceAlongCourse + 260
        ) {
            return;
        }

        const isPlayerShip = ship === playerShip;
        if (
            !isPlayerShip &&
            ship.distanceAlongCourse < playerShip.distanceAlongCourse + 4 &&
            absoluteValue(ship.lateralPosition - playerShip.lateralPosition) < 4.75 &&
            absoluteValue(ship.verticalPosition - playerShip.verticalPosition) < 2.5
        ) {
            return;
        }

        this.sceneRenderOperations.push({
            ship,
            worldPositionX:
                this.course.centerlineOffsetAtDistance(ship.distanceAlongCourse) +
                ship.lateralPosition,
            worldPositionY:
                1.03 +
                ship.verticalPosition +
                calculateWaterWaveHeight(
                    ship.distanceAlongCourse,
                    ship.lateralPosition,
                    this.elapsedSeconds,
                ),
            worldPositionZ: ship.distanceAlongCourse,
            yawAngleRadians:
                Math.atan(this.course.centerlineSlopeAtDistance(ship.distanceAlongCourse)) +
                0.017 * ship.lateralVelocity,
            rollAngleRadians: ship.rollAngleRadians,
            modelScale: isPlayerShip ? 1 : 0.79,
        });
    }

    renderWorld(isReflectionPass: boolean): void {
        const race = this.race;
        if (!race) {
            throw new Error("A race must be active before the WebGL world can render.");
        }

        const playerShip = race.ship;
        this.setCommonProgramUniforms(this.mainProgram);
        this.gl.uniform1f(
            getProgramUniform(this.mainProgram, "reflectionScale"),
            isReflectionPass ? -1 : 1,
        );
        this.gl.uniform1f(getProgramUniform(this.mainProgram, "isStudioRendering"), 0);
        this.gl.uniform1f(getProgramUniform(this.mainProgram, "isGhostRendering"), 0);
        this.gl.enable(this.gl.DEPTH_TEST);

        for (const [chunkDistance, mesh] of this.courseChunks) {
            if (chunkDistance < playerShip.distanceAlongCourse + (isReflectionPass ? 210 : 490)) {
                this.drawMesh(mesh);
            }
        }

        for (const gate of this.course.gates) {
            if (
                this.isCourseMarkerVisible(
                    gate.distanceAlongCourse,
                    playerShip.distanceAlongCourse,
                    isReflectionPass,
                )
            ) {
                this.drawCourseMarker(
                    this.getGateMesh(gate.isAerial),
                    gate.distanceAlongCourse,
                    gate.lateralPosition,
                    gate.centerHeight,
                );
            }
        }

        for (const jumpRamp of this.course.jumpRamps) {
            if (
                this.isCourseMarkerVisible(
                    jumpRamp.distanceAlongCourse,
                    playerShip.distanceAlongCourse,
                    isReflectionPass,
                )
            ) {
                this.drawCourseMarker(
                    this.getStaticMesh("launch-pad", createLaunchPadModel),
                    jumpRamp.distanceAlongCourse,
                    jumpRamp.lateralPosition,
                    0,
                );
            }
        }

        for (const obstacle of this.course.obstacles) {
            if (
                this.isCourseMarkerVisible(
                    obstacle.distanceAlongCourse,
                    playerShip.distanceAlongCourse,
                    isReflectionPass,
                )
            ) {
                this.drawCourseMarker(
                    this.getStaticMesh("barrier", createBarrierModel),
                    obstacle.distanceAlongCourse,
                    obstacle.lateralPosition,
                    0.1 + sine(this.elapsedSeconds * 4 + obstacle.distanceAlongCourse) * 0.1,
                );
            }
        }

        if (race.isEndlessRun && playerShip.distanceAlongCourse > this.course.courseLength - 240) {
            this.drawCourseMarker(
                this.getStaticMesh("endless-portal", createPortalModel),
                this.course.courseLength - 74,
                0,
                0,
            );
        }

        if (!race.isEndlessRun && playerShip.distanceAlongCourse > this.course.courseLength - 420) {
            this.drawCourseMarker(
                this.getStaticMesh("finish-line", createFinishLineModel),
                this.course.courseLength,
                0,
                0,
            );
        }

        if (isReflectionPass) {
            return;
        }

        for (const renderOperation of this.sceneRenderOperations) {
            const isGhostShip = renderOperation.ship === race.ghostShip;
            if (isGhostShip) {
                this.gl.uniform1f(getProgramUniform(this.mainProgram, "isGhostRendering"), 1);
                this.gl.enable(this.gl.BLEND);
                this.gl.blendFunc(this.gl.SRC_ALPHA, this.gl.ONE_MINUS_SRC_ALPHA);
                this.gl.depthMask(false);
            }

            this.drawMesh(
                this.getShipMesh(
                    renderOperation.ship.paintColor,
                    renderOperation.ship !== playerShip,
                ),
                renderOperation.worldPositionX,
                renderOperation.worldPositionY,
                renderOperation.worldPositionZ,
                renderOperation.yawAngleRadians,
                renderOperation.ship.pitchAngleRadians,
                renderOperation.rollAngleRadians,
                renderOperation.modelScale,
            );

            if (isGhostShip) {
                this.gl.depthMask(true);
                this.gl.disable(this.gl.BLEND);
                this.gl.uniform1f(getProgramUniform(this.mainProgram, "isGhostRendering"), 0);
            }
        }

        this.gl.bindVertexArray(null);
    }

    projectToScreen(
        worldPositionX: number,
        worldPositionY: number,
        worldPositionZ: number,
        viewportWidth: number,
        viewportHeight: number,
    ):
        | [screenPositionX: number, screenPositionY: number, pixelScale: number, distance: number]
        | null {
        const relativePositionX = worldPositionX - this.cameraPosition[0];
        const relativePositionY = worldPositionY - this.cameraPosition[1];
        const relativePositionZ = worldPositionZ - this.cameraPosition[2];
        const cameraDepth =
            relativePositionX * this.cameraYawSine + relativePositionZ * this.cameraYawCosine;
        if (cameraDepth < 0.15) {
            return null;
        }

        const pixelScale = (this.projectionParameters[1] * viewportHeight * 0.5) / cameraDepth;
        return [
            (1 + this.projectionParameters[3]) * viewportWidth * 0.5 +
                (relativePositionX * this.cameraYawCosine -
                    relativePositionZ * this.cameraYawSine) *
                    pixelScale,
            (1 - this.projectionParameters[2]) * viewportHeight * 0.5 -
                relativePositionY * pixelScale,
            pixelScale,
            cameraDepth,
        ];
    }

    render(race: Race, elapsedSeconds: number, staging: number, isSteadyCamera: boolean): void {
        this.resizeCanvas();
        this.loadHorizonTexture();
        this.race = race;
        this.elapsedSeconds = elapsedSeconds;

        const playerShip = race.ship;
        const course = race.course;
        const sizeRatio = this.canvasWidth / this.canvasHeight;
        this.prepareCourseGeometry(course, playerShip.distanceAlongCourse);

        const boostStrength = clampToRange(playerShip.forwardSpeed / 69);
        const playerWorldPositionX =
            course.centerlineOffsetAtDistance(playerShip.distanceAlongCourse) +
            playerShip.lateralPosition;
        const cameraYawRadians = arctangent2(
            course.centerlineOffsetAtDistance(playerShip.distanceAlongCourse + 32) -
                course.centerlineOffsetAtDistance(playerShip.distanceAlongCourse) -
                playerShip.lateralPosition * 0.53,
            32,
        );
        this.cameraYawSine = sine(cameraYawRadians);
        this.cameraYawCosine = cosine(cameraYawRadians);

        const screenShake = isSteadyCamera ? 0 : race.screenShake;
        const cameraDistance = 10.85 + clampToRange(1.45 - sizeRatio) * 2.1 + staging * 2.1;
        const cameraSideOffset =
            clampToRange(
                playerShip.lateralVelocity * 0.072 + playerShip.lateralPosition * 0.045,
                -1.65,
                1.65,
            ) * minimum(sizeRatio, 1);
        this.cameraPosition = [
            playerWorldPositionX -
                this.cameraYawSine * cameraDistance -
                this.cameraYawCosine * cameraSideOffset +
                screenShake * 0.14 * sine(elapsedSeconds * 95),
            4.59 +
                staging * 1.05 +
                playerShip.verticalPosition * 0.8 +
                calculateWaterWaveHeight(
                    playerShip.distanceAlongCourse,
                    playerShip.lateralPosition,
                    elapsedSeconds,
                ) *
                    0.54 +
                sine(elapsedSeconds * 83) * screenShake * 0.16,
            playerShip.distanceAlongCourse -
                this.cameraYawCosine * cameraDistance +
                this.cameraYawSine * cameraSideOffset,
        ];

        const verticalFocalScale = minimum(0.958 - 0.076 * boostStrength, 1.03 * sizeRatio);
        this.projectionParameters = [
            (2 * verticalFocalScale) / sizeRatio,
            verticalFocalScale * 2,
            0.206 +
                staging * 0.07 +
                playerShip.verticalPosition * 0.0035 -
                clampToRange(1 - sizeRatio) * 0.31,
            0,
        ];

        this.sceneRenderOperations = [];
        for (const rivalShip of race.rivalShips) {
            this.appendShipRenderOperation(rivalShip, playerShip);
        }
        this.appendShipRenderOperation(playerShip, playerShip);
        this.appendShipRenderOperation(race.ghostShip, playerShip);

        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.reflectionFramebuffer);
        this.gl.viewport(0, 0, this.reflectionWidth, this.reflectionHeight);
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.renderWorld(true);

        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.viewport(0, 0, this.canvasWidth, this.canvasHeight);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.gl.disable(this.gl.DEPTH_TEST);
        this.setCommonProgramUniforms(this.oceanProgram);
        this.gl.uniform1i(getProgramUniform(this.oceanProgram, "skyTexture"), 1);
        this.gl.uniform1i(getProgramUniform(this.oceanProgram, "reflectionTexture"), 2);
        this.gl.uniform3fv(
            getProgramUniform(this.oceanProgram, "waterColor"),
            convertHexColorToNormalizedRgb(course.oceanColor),
        );
        this.gl.uniform3f(
            getProgramUniform(this.oceanProgram, "shipPosition"),
            playerWorldPositionX,
            playerShip.verticalPosition,
            playerShip.distanceAlongCourse,
        );
        this.gl.uniform1f(
            getProgramUniform(this.oceanProgram, "courseLightingLevel"),
            course.courseIndex,
        );
        this.gl.bindVertexArray(null);
        this.gl.drawArrays(this.gl.TRIANGLES, 0, 3);
        this.renderWorld(false);
    }
}

export {
    WebGLRenderer,
    convertHexColorToNormalizedRgb,
    createSkimmerModel,
    horizonTextureAtlas,
    sprayParticleSeeds,
};
