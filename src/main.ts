import faviconDataUrl from "./assets/favicon.svg?inline";
import "./ui.css";
import "./game.ts";

const faviconLink = document.createElement("link");
faviconLink.rel = "icon";
faviconLink.type = "image/svg+xml";
faviconLink.href = faviconDataUrl;
document.head.append(faviconLink);
