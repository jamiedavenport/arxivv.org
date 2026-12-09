# arXivv

The missing data layer for arXiv, built for AI and LLMs. Read `README.md`,
`docs/architecture.md` (the build contract) and `docs/decisions.md` (why)
before changing anything.

## Commands

- `mise install` then `bun install` on a fresh checkout.
- `bun run typecheck` / `bun run test` / `bun run lint` / `bun run format` (root, via Turbo/oxc).
- Per package: `bun run --filter @arxivv/<name> test`.
- Deploy: manually, with `bun run build --filter=arxivv-docs` then `bun run deploy`
  (Alchemy, stage `prod`). Pushing to `main` runs CI checks only; nothing deploys
  from GitHub Actions (decision 59). Never use Wrangler to deploy.

## Rules

- TypeScript 7, strict, `exactOptionalPropertyTypes` on. No `any`. ESM only.
- Effect v4 (`effect@4.0.4`). The API changed from v3; the source of truth is
  `node_modules/effect/AGENTS.md` and `node_modules/effect/ai-docs/`. Use
  `Context.Service`, `Effect.fn`, `Schema.TaggedError`, `Effect.catch`,
  `Schema.Literals([...])`, `Schema.optional`, `Schema.toJsonSchemaDocument`.
  Do not use `Context.Tag`, `Effect.Service`, `catchAll`, `Schema.Literal(a, b)`,
  `JSONSchema.make`, `Effect.makeSemaphore`.
- Hono for routing; Effect for all logic. One memoised `ManagedRuntime` per isolate.
- Keep code concise and idiomatic. Match the surrounding style. No comments that
  restate the code.
- Every user-facing change (routes, formats, schema, MCP tools, limits) updates
  `apps/docs` in the same change. Decisions go in `docs/decisions.md` as new
  numbered entries; never rewrite history.
- Tests: Vitest. Workers packages use `@cloudflare/vitest-plugin` on vitest 4.1.x
  (`catalog:workers`); pure packages use vitest 5 (`catalog:`).
- Secrets come from Infisical via Alchemy. Never commit secrets or `.env` files.
