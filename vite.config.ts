import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
    base: "./",
    plugins: [viteSingleFile()],
    build: {
        assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    },
});
