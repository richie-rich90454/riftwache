# Riftwache

A single-player hydrofoil racer for desktop and mobile browsers. The craft accelerates automatically. Steer through glowing gates, follow a rival to charge your boost, and center on gold ramps to reach sky gates.

## Play

| Action | Keyboard | Touch or mouse |
| --- | --- | --- |
| Steer | A and D or left and right arrows | Drag sideways or hold a steering button on touchscreens |
| Boost | Space or Shift | Hold the lightning button on touchscreens |
| Pause or resume | Escape or P | Use the pause button, then Resume |
| Mute | M | Use the sound button on the main menu or pause screen |
| Full screen | F | Use the full screen button where the browser supports it |

Use the course thumbnail or mode selector to switch between three formats.

- **Fleet race** pits you against five pilots. Blue rings add speed and charge. Passing close to the middle adds extra charge. Red barriers and hard impacts with the course edge break your streak.
- **Time trial** saves your fastest ghost for each course. The distance at the top left tells you how far ahead or behind you are.
- **Rift run** starts with three shields. Each missed gate costs one. A portal changes the sea and restores one shield, up to three. Gates score 100 points, center hits score 150, and sky gates score 200. A boost doubles these points.

Choose a paint finish in the hangar. Finish a race or trial, collect 15 gates in a single run, and win a fleet race to unlock three extra paints. Records, replays, and colors stay in browser storage on that device and origin.

## Development

Use Node.js 20.19 or newer, or 22.12 or newer.

```sh
npm ci
npm run dev
```

Vite serves the game locally and builds the static site into `dist`.

```sh
npm run build
npm run preview
npm run typecheck
npm run format
npm run format:check
npm test
```

Run `npm run pack` to create a portable `Riftwache.html` file in the repository root. It embeds the built JavaScript, styles, and images so it can be opened directly in a modern browser.

## GitHub Pages

The workflow in `.github/workflows/deploy.yml` builds and deploys `dist` whenever `main` is updated. After creating and pushing the repository, set the Pages build and deployment source to **GitHub Actions** in the repository settings. The Vite base is `./`, so the built files work at a domain root or a repository subpath without baking in a repository name.

## Project structure

```text
.
├── .github/workflows/deploy.yml
├── index.html
├── scripts/
│   ├── pack.ts
│   └── test.ts
├── src/
│   ├── assets/
│   ├── effects.ts
│   ├── game.ts
│   ├── graphics.ts
│   ├── lite.ts
│   ├── main.ts
│   ├── math.ts
│   ├── race.ts
│   └── ui.css
├── package.json
├── tsconfig.json
├── vite.config.ts
└── .oxfmtrc.json
```

`race.ts` contains the simulation and course generator. `graphics.ts` renders the WebGL scene, while `lite.ts` provides a Canvas fallback. `effects.ts` handles wake particles, engine plumes, and Web Audio. `game.ts` connects input, menus, HUD, race states, and browser storage.
