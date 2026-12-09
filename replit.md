# Central LUME

Central de acompanhamento, mentoria e operação LUME em português do Brasil, com web e aplicativo Expo sobre a mesma API, identidade e banco.

Fonte integral: `docs/lume/LUME_Documento_Mestre_Replit.docx`. Continuidade, cobertura e operação em `docs/lume/`. A implementação inicial é **parcial**, não a conclusão dos 50 capítulos.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the shared API server (managed PORT)
- `pnpm --filter @workspace/lume-web run dev` — web console
- `pnpm --filter @workspace/lume-mobile run dev` — Expo app, native and browser previews
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required secrets: database, Clerk identity and session signing; manage through workspace secrets, never commit values

## Stack

- pnpm workspaces, Node.js 24, TypeScript (5.9 shared / SDK-selected mobile)
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (API ESM), Vite (web), Metro (Expo)

## Where things live

- `artifacts/lume-web`: React/Vite at `/`.
- `artifacts/lume-mobile`: React Native/Expo Router; preserve native routing and Expo Go.
- `artifacts/api-server`: Express at `/api`.
- `lib/db`: PostgreSQL/Drizzle schema and SQL migrations.
- `lib/api-spec`: OpenAPI, source of generated React Query clients and Zod validators.

## Architecture decisions

- Web uses Clerk cookie/proxy authentication; mobile uses the same identity, token and secure storage. No local passwords.
- Public signup never grants administration. First admin requires a confirmed account and trusted provisioning; see `docs/lume/OPERACAO.md`.
- The demo is isolated per visitor and from live data. Never seed production with fictional people or points.
- Private tasks belong only to their owner, including against administrators. Mentor access requires current identity assignments, not textual names.
- Contract snapshots, product selection, ecosystem dates, program dates and session credits are separate.

## Product

Initial operational web: people, versioned catalog, enrollment snapshots, tasks, contacts, internal meetings, real counts and dependencies. Mobile shares the same services with a smaller interface.

Guided entry, forms, kits, projects/comments, collective presence, Google synchronization, full Pulse/reports, Game/migration, community, dose, feedback, events, neuropsychology, verified restore and store releases remain pending as documented. Lua's server integration is gated and remains off until an administrator explicitly configures it; its preview demo uses only local fictitious state.

## User preferences

- Preserve all seven cumulative deliveries; no scope reduction or claiming drawn screens as functional modules.
- Founder/mentor: Vitor. Operations: **Gean**, with G.
- Jornada: no individual sessions or mandatory individual onboarding. Círculo/Black: 12 individual sessions plus separate extra onboarding.
- Ecosystem: 15 calendar months initially, 12 on upgrade with dates confirmed by Gean; never silently add remaining time.
- Dark graphite/black, warm light text, ember/amber. Black gold, Círculo silver. Lua's preview uses a locally served lunar mosaic; the real assistant remains opt-in and server-gated. Logo provisional.

## Gotchas

- Never invent official questions, content, links, rules/tiers, game history, ascension metrics or diagnoses.
- Dates use `America/Sao_Paulo`; months are calendar months, never 30-day multiples.
- Regenerate API clients/validators when OpenAPI changes; do not edit generated files.
- Preview and typecheck do not prove authenticated UI, native device behavior, backup restoration or publication.
- Use managed artifact workflows and configuration tools; do not create duplicate servers or edit `artifact.toml` directly.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
