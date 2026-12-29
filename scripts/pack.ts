import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distributionDirectory = join(repositoryRoot, "dist");

function readUtf8File(filePath: string): string {
    return readFileSync(filePath, "utf8");
}

function getOutputHtmlPath(): string {
    const requestedOutputPath = process.argv[2];

    if (requestedOutputPath === undefined) {
        return join(repositoryRoot, "Riftwache.html");
    }

    return resolve(requestedOutputPath);
}

async function buildAndWritePortableHtml(): Promise<void> {
    await build();

    const outputHtmlPath = getOutputHtmlPath();
    const htmlDocument = readUtf8File(join(distributionDirectory, "index.html"));
    writeFileSync(outputHtmlPath, htmlDocument, "utf8");

    for (const assetFileName of readdirSync(distributionDirectory)) {
        if (extname(assetFileName) === ".svg") {
            copyFileSync(
                join(distributionDirectory, assetFileName),
                join(dirname(outputHtmlPath), assetFileName),
            );
        }
    }

    console.log(`Wrote ${outputHtmlPath}`);
}

function reportPackingFailure(error: unknown): void {
    console.error(error);
    process.exitCode = 1;
}

void buildAndWritePortableHtml().catch(reportPackingFailure);
