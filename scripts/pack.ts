import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

function read(file: string): string {
    return readFileSync(file, "utf8");
}

function assetPath(reference: string): string {
    return join(dist, reference.replace(/^\.\//, "").replaceAll("/", sep));
}

async function pack(): Promise<void> {
    await build();

    let html = read(join(dist, "index.html"));
    const scriptTag = html.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/);
    const styleTag = html.match(/<link\b[^>]*\bhref="([^"]+\.css)"[^>]*>/);

    if (!scriptTag || !styleTag) {
        throw new Error("Could not find the built JavaScript and stylesheet in dist/index.html.");
    }

    let script = read(assetPath(scriptTag[1]));
    let styles = read(assetPath(styleTag[1]));
    const assetsDirectory = join(dist, "assets");

    for (const name of readdirSync(assetsDirectory)) {
        if (extname(name) !== ".webp") {
            continue;
        }

        const encoded = readFileSync(join(assetsDirectory, name)).toString("base64");
        const dataUrl = `data:image/webp;base64,${encoded}`;
        script = script.replaceAll(name, dataUrl);
        styles = styles.replaceAll(`url(./${name})`, `url("${dataUrl}")`);
    }

    html = html.replace(styleTag[0], `<style>\n${styles}\n</style>`);
    html = html.replace(
        scriptTag[0],
        `<script type="module">\n${script.replace(/<\/script/gi, "<\\/script")}\n</script>`,
    );

    const output = resolve(process.argv[2] ?? join(root, "Riftwache.html"));
    writeFileSync(output, html, "utf8");
    console.log(`Wrote ${output}`);
}

void pack().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
