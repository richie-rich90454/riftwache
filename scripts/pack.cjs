const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const dist = path.join(root, "dist");

function read(file) {
    return fs.readFileSync(file, "utf8");
}

function assetPath(reference) {
    return path.join(dist, reference.replace(/^\.\//, "").replaceAll("/", path.sep));
}

async function pack() {
    const { build } = await import("vite");
    await build();

    let html = read(path.join(dist, "index.html"));
    const scriptTag = html.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/);
    const styleTag = html.match(/<link\b[^>]*\bhref="([^"]+\.css)"[^>]*>/);

    if (!scriptTag || !styleTag) {
        throw new Error("Could not find the built JavaScript and stylesheet in dist/index.html.");
    }

    let script = read(assetPath(scriptTag[1]));
    let styles = read(assetPath(styleTag[1]));
    const assetsDirectory = path.join(dist, "assets");

    for (const name of fs.readdirSync(assetsDirectory)) {
        if (path.extname(name) !== ".webp") {
            continue;
        }

        const encoded = fs.readFileSync(path.join(assetsDirectory, name)).toString("base64");
        const dataUrl = `data:image/webp;base64,${encoded}`;
        script = script.replaceAll(name, dataUrl);
        styles = styles.replaceAll(`url(./${name})`, `url("${dataUrl}")`);
    }

    html = html.replace(styleTag[0], `<style>\n${styles}\n</style>`);
    html = html.replace(
        scriptTag[0],
        `<script type="module">\n${script.replace(/<\/script/gi, "<\\/script")}\n</script>`,
    );

    const output = path.resolve(process.argv[2] || path.join(root, "Riftwache.html"));
    fs.writeFileSync(output, html);
    console.log(`Wrote ${output}`);
}

pack().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
