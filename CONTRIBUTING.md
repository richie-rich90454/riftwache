# Contributing to Riftwache

Thanks for taking an interest in Riftwache. This is a small, single-player browser game. Useful contributions include reproducible bug reports, accessible controls, focused fixes, and clear improvements to the project documentation.

## Before you start

The repository currently has no license. That means the source and artwork do not carry an open-source reuse grant. Until the maintainer chooses a license and contribution terms, please open an issue or ask before submitting copied, adapted, or substantial code. Do not assume a pull request grants permission to reuse the project.

For a larger feature, open a feature request first so the intended behavior and scope can be discussed. Small fixes and documentation corrections can go directly to a pull request.

## Development setup

Requirements: Node.js 20.19 or newer, or 22.12 or newer, and npm.

```sh
git clone https://github.com/richie-rich90454/riftwache.git
cd riftwache
npm ci
npm run dev
```

Open the local URL printed by Vite. The game uses browser APIs and should be served over HTTP rather than opened with `file://`.

## Project map

- `src/race.ts` contains race simulation and course generation.
- `src/graphics.ts` draws the WebGL scene; `src/software-renderer.ts` provides a Canvas fallback.
- `src/effects.ts` contains visual effects and Web Audio synthesis.
- `src/game.ts` connects input, menus, HUD, race state, and browser storage.
- `src/ui.css` contains the interface styles; `src/assets/` contains game artwork and SVG icons.
- `index.html`, `vite.config.ts`, and `.github/workflows/deploy.yml` define the page and static deployment.

## Checks

See [STYLE_GUIDE.md](STYLE_GUIDE.md) for source naming and implementation conventions. Run the checks that match your change before opening a pull request:

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run format:check
```

Use `npm run format` to apply the repository's Oxfmt formatting. `npm run lint` checks first-party TypeScript for arrow functions, anonymous function expressions, explicit `any`, and single-letter bindings. The strict TypeScript check also reports unused declarations. For visual changes, check a desktop and narrow mobile viewport; for controls or race logic, try the affected input and game mode in the browser.

## Pull requests

- Keep the change focused and explain the user problem it solves.
- Include reproduction steps for fixes and describe the expected result.
- Update user documentation when controls, modes, or setup change.
- Include screenshots for visible interface changes when practical.
- Do not add tracking, network services, dependencies, or public claims without explaining why they are needed.
- Use a Conventional Commit subject such as `fix(input): preserve touch steering after pause`, with a short body for non-obvious details.
- Avoid bundling generated `dist/` output; the workflow builds it.

Pull requests are reviewed when maintainer time allows. No review or response-time guarantee is currently published.
