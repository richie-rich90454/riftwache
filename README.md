# Riftwache

**Single-player sci-fi hydrofoil racing in your browser.** Skim alien seas, chase a local ghost, and launch off gold ramps toward the finish.

![Riftwache social preview artwork: a yellow hydrofoil racing through an alien ocean under the Riftwache title](public/social-preview.jpg)

## Play

[Open the Riftwache browser game](https://richie-rich90454.github.io/riftwache/). This is the expected GitHub Pages project URL; the maintainer still needs to confirm the live Pages deployment and source setting.

The game is designed for desktop and mobile browsers. Race records, settings, and time-trial ghosts stay in local browser storage on the current device and origin.

## Modes and controls

- **Fleet race:** race five rival pilots through the course.
- **Time trial:** set a course time and chase a translucent replay of your fastest run.
- **Rift run:** keep your shields while scoring through gates, ramps, and portals.

| Action | Keyboard | Touch or mouse |
| --- | --- | --- |
| Steer | A/D or left/right arrows | Drag sideways or hold a steering button |
| Boost | Space or Shift | Hold the lightning button |
| Pause or resume | Escape or P | Use the pause button, then Resume |
| Mute | M | Use the sound button on the main menu or pause screen |
| Full screen | F | Use the full-screen button where supported |

Choose a course from the thumbnail and choose a mode with the mode selector. The hangar lets you change the craft's paint.

## Build and run

Requirements: Node.js 20.19 or newer, or 22.12 or newer, and npm.

```sh
git clone https://github.com/richie-rich90454/riftwache.git
cd riftwache
npm ci
npm run dev
```

Vite prints the local URL. Use a local HTTP server; browser module loading does not work reliably from `file://`.

```sh
npm run typecheck
npm test
npm run build
npm run format:check
```

The production build uses `vite-plugin-singlefile`: JavaScript and CSS are inlined in `dist/index.html`; SVG files and the public search/social assets remain separate. The Vite base is `./`, so the page's relative resources work at the GitHub Pages project path.

`npm run pack` writes `Riftwache.html` in the repository root and copies the external SVG files beside it. Keep those SVGs with the HTML when moving the packed game.

## Project structure

- `src/race.ts` — course generation and race simulation.
- `src/graphics.ts` — WebGL scene renderer.
- `src/software-renderer.ts` — Canvas renderer fallback.
- `src/effects.ts` — visual effects and synthesized Web Audio.
- `src/game.ts` — input, menu, HUD, modes, and browser-local saves.
- `src/ui.css` and `src/assets/` — responsive interface and visual assets.
- `scripts/test.ts` — simulation checks; `scripts/pack.ts` — portable HTML packaging.
- `.github/workflows/deploy.yml` — pull-request checks and Pages deployment.

## Contributing and support

See [CONTRIBUTING.md](CONTRIBUTING.md), [SUPPORT.md](SUPPORT.md), and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Use the repository issue forms for bugs, feature ideas, documentation, or questions. Report security concerns using the private path described in [SECURITY.md](SECURITY.md); do not post vulnerability details publicly.

The [discoverability audit](DISCOVERABILITY_AUDIT.md), [SEO strategy](SEO_STRATEGY.md), [community health audit](COMMUNITY_HEALTH_AUDIT.md), [competitive analysis](COMPETITIVE_ANALYSIS.md), and [growth roadmap](GROWTH_ROADMAP.md) describe current evidence and outstanding maintainer actions.

## License

No license is currently included. The source and artwork are not granted an open-source reuse license. The maintainer needs to choose a license before others can rely on permission to reuse or redistribute the project.
