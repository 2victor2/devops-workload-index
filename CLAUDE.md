# CLAUDE.md — working in the Workload Index gadget

This is a built, deployed **Atlassian Forge** dashboard gadget for Jira Cloud
(UI Kit, `@forge/react`). `README.md` has the full picture; this file is the
operating guide for making changes safely.

## What it is

A single Forge app, one `jira:dashboardGadget` module (view + edit) plus a
resolver function. It reads a team's active tickets, computes a
**priority × request-type weighted** load per engineer, maps it to a band word
(Very Low → Very High), and renders a **team band** plus a **per-engineer
table**. All weights, thresholds, and band labels are editable from the gadget's
config UI.

## Code map

- `src/constants.js` — **the model, single source of truth.** Defaults, the
  request-type catalog, `normalizeConfig` (saved config → compute-ready), flat
  form defaults, the band classifier. Tune the model here, not in the UI.
- `src/compute.js` — pure `computeWorkload(issues, cfg, requestTypeFieldId)`.
  No Forge/network deps, so it's runnable offline against real data.
- `src/resolvers/index.js` — `asUser()` Jira calls: resolve filter JQL,
  paginate `search/jql`, call compute. Reads Forge variables via `process.env`.
- `src/frontend/index.jsx` — View (team band + table) and Edit (config form).

## Invariants (don't change without asking)

- Weighting is **multiplicative**: priority weight × request-type factor, then
  **×0.5** for sub-tasks, **×1.0** for unmapped request types.
- Team rollup is the **average weighted load per engineer with ≥1 active ticket**,
  run through the **same** thresholds as individuals.
- Bands use 4 ascending ceilings; the config form **validates them strictly
  ascending**.
- Auth is **`asUser()`**; scope is **`read:jira-work`** only; **no external
  egress**.

## Configuration is externalized

Site-specific values are not hardcoded:

- `app.id` is `${APP_ID}` in the manifest, injected from the `APP_ID` env var.
- `WORKLOAD_FILTER_ID`, `REQUEST_TYPE_FIELD`, `WORKLOAD_FALLBACK_JQL` are Forge
  variables read in the resolver (`process.env`). Per-gadget config filter id
  overrides `WORKLOAD_FILTER_ID`.
- Real values live in a gitignored `.env` (see `.env.example`).
  `scripts/forge-env.sh` exports `APP_ID` and pushes the runtime variables.

## Guardrails

- **Never commit secrets or the real `.env`.** `.gitignore` excludes `.env*`
  (keeping `.env.example`), `node_modules`, and Forge logs. The Atlassian API
  token used for `forge login` must never land in this repo.
- Keep the weight model in `src/constants.js` — don't scatter magic numbers
  through the UI or resolver.
- Don't add scopes beyond `read:jira-work` without a clear reason.
- UI Kit frontend can't read `process.env`; backend-only config flows through
  the resolver.

## How to run / verify

Requires **Node 22.x/24.x** (Forge CLI), and either `forge login` or
`FORGE_EMAIL`/`FORGE_API_TOKEN` exported.

```bash
npm install
source scripts/forge-env.sh --set-variables   # export APP_ID + push variables
forge lint        # must be clean
forge deploy      # must succeed
forge tunnel      # live iteration
```

`compute.js` is pure — verify model changes by importing it in a small Node
script and checking scores/bands against known inputs before deploying.
