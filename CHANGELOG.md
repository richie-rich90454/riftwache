# Changelog

This file records user-facing changes for tagged releases. The first release is `v1.0.0`.

## Unreleased

### Added

- Added the MIT License to `main` after the `v1.0.0` release.

## [1.0.0] - 2026-12-29

### Added

- Three solo race modes: Fleet race, Time trial with a local ghost replay, and Rift run score challenges.
- Three courses: Azure Reach, Ember Strait, and Polar Rift.
- Keyboard and touch controls, craft paint choices, a custom WebGL scene renderer with a Canvas fallback, and synthesized Web Audio effects.
- Browser-local race records, settings, and time-trial ghosts.
- A single-file production game page with JavaScript, CSS, SVGs, and runtime artwork embedded. Search and social-preview files stay available as separate GitHub Pages resources.
- GitHub Pages CI, search metadata, a sitemap, a social preview, contributor guidance, and issue-reporting forms.

### Changed

- Corrected the game identity to Riftwache. Existing saves under the old `riftwake.v3` key remain readable; new writes use `riftwache.v3`.
- Documented the keyboard, mouse, and touch controls, build steps, and current license status.

### Fixed

- Corrected the Riftwache spelling in the rendered wordmark and game identity.

### Scope

- The game is single-player and has no accounts, cloud saves, online multiplayer, or project-operated backend.
- No license is included. The release does not grant permission to reuse or redistribute the source or artwork.

### Checks

- The repository workflow checks formatting, TypeScript style, type correctness, simulation behavior, and the production build.
