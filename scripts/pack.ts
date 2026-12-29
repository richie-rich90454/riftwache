import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

function read(file: string): string {
    return readFileSync(file, "utf8");
}

async function pack(): Promise<void> {
    await build();

    const output = resolve(process.argv[2] ?? join(root, "Riftwache.html"));
    const html = read(join(dist, "index.html"));
    writeFileSync(output, html, "utf8");

    for (const name of readdirSync(dist)) {
        if (extname(name) === ".svg") {
            copyFileSync(join(dist, name), join(dirname(output), name));
        }
    }

    console.log(`Wrote ${output}`);
}

void pack().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
