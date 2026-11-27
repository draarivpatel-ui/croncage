# Contributing

## Ground rules

- Preserve zero runtime dependencies.
- Preserve Node.js 18 compatibility.
- Keep ESM sources in `src/` authoritative and regenerate `cjs/index.cjs` with `node scripts/build-cjs.mjs`.
- Keep TypeScript declarations in `types/index.d.ts` synchronized with the public API.
- Add deterministic tests for every parser, scheduler, policy, CLI, or packaging change.
- Do not introduce network access, native modules, or generated files outside the documented build outputs.

## Verification

Run these commands before submitting a change:

```sh
npm test
node scripts/build-cjs.mjs --check
node scripts/check-types.mjs
node scripts/cli-smoke.mjs
npm pack --dry-run
```

The package is intentionally strict. Convenience that hides hostile input, ambiguity, or resource exhaustion is not a compatible design goal.
