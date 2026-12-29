# Source Code Style Guide

This guide applies to first-party TypeScript in `src/`, `scripts/`, and the Vite configuration. Generated `dist/` output, `node_modules/`, and third-party code are excluded.

## Names

- Use complete, domain-specific names for variables, parameters, functions, classes, interfaces, and modules.
- Do not use single-letter local names. Name coordinates by frame and purpose, such as `worldPositionX` or `screenPositionY`.
- Keep established public names and browser or platform API property names when compatibility requires them. Document any such exception near the interface.
- Use `is`, `has`, or `should` prefixes for booleans, verbs for functions, singular names for one item, and plural names for collections.
- Prefer one consistent term for one concept across modules.

## Functions and control flow

- Use named function declarations and class methods. Do not add arrow functions or anonymous function expressions.
- Pass named functions as callbacks. When a callback needs local state, use a named function in the smallest useful scope or an existing method without changing `this` behavior.
- Use `const` unless reassignment is needed. Keep one declaration per line when the values represent different concepts.
- Prefer explicit branches and meaningful intermediate values over nested ternaries, coercion tricks, or dense expressions.
- Keep functions cohesive. Extract a helper when it names a real operation or makes a substantial calculation easier to follow.
- Avoid callback pipelines and allocations in rendering or simulation hot paths when a direct loop preserves performance and intent.

## Types and modules

- Keep strict TypeScript checks enabled. Avoid `any`, unjustified assertions, and non-null assertions; model uncertainty in the type or validate it at the boundary.
- Give structured data named interfaces or types. Use tuples only when their positions have stable, documented meaning.
- Keep module responsibilities focused and imports acyclic. Separate type-only imports when that improves clarity.
- Preserve exported APIs and serialization formats unless a compatibility-safe migration is explicitly implemented.

## Math, rendering, and simulation

- Name quantities by meaning, coordinate space, and units where that information is not obvious.
- State whether angles are radians or degrees and whether coordinates are local, world, or screen coordinates.
- Preserve operation order, rounding, random-number consumption, simulation timing, draw order, and mutation behavior when refactoring.
- Explain non-obvious formulas, approximations, and performance constraints with concise comments that add information beyond the code.

## Comments and formatting

- Explain why an unusual implementation or constraint exists; do not narrate obvious statements.
- Keep comments and documentation synchronized with observed behavior. Avoid generic boilerplate.
- Use Oxfmt as the repository formatter. The Git attributes pin text checkouts to LF so local and CI checks agree.

## Required checks

- `npm run format:check`
- `npm run lint`
- `npm run typecheck`
- `npm test`
- `npm run build`
