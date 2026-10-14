# @arxivv/infra

The Alchemy stack (`alchemy.run.ts`) for arXivv, and the `EdgeEnv`, `PipelineEnv` and
`McpEnv` types the apps import from `@arxivv/infra/env`. See
`docs/architecture.md` §10.

Run everything from the repo root: relative paths in the stack (`apps/...`,
`packages/db/drizzle`) resolve against the CLI's working directory.

## Plan and deploy

```sh
bun run alchemy plan --stage prod     # dry run against production
bun run alchemy deploy --stage prod   # what CI runs (with --yes)
bun run alchemy dev --stage dev       # local dev
```

`plan` takes no `--yes`; `deploy` needs it in non-interactive shells.

## Local auth (one-time)

Alchemy reads every cloud credential (Cloudflare, Neon, Axiom, Anthropic) from
Infisical project `arxivv` (environment `dev` or `prod` by stage). Locally, only a
Universal Auth machine identity is needed. Export its client id and secret, then save
a profile that references the env vars:

```sh
export INFISICAL_CLIENT_ID=<machine identity client id>
export INFISICAL_CLIENT_SECRET=<machine identity client secret>
alchemy profile edit --add Infisical --method universal-auth \
  --set clientId=env:INFISICAL_CLIENT_ID --set clientSecret=env:INFISICAL_CLIENT_SECRET
```

Never put secrets in the repo, `.env` files or GitHub secrets.

## CI

`deploy.yml` runs `bun run deploy` (`--stage prod --yes`) in the `production`
environment with `id-token: write`, `CI=true`, `INFISICAL_IDENTITY_ID` (repo
variable) and `INFISICAL_OIDC_AUDIENCE`. Alchemy exchanges the GitHub OIDC token for an
Infisical login; profiles are not used in CI.
