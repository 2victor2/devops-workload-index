# Workload Index — Forge dashboard gadget

An [Atlassian Forge](https://developer.atlassian.com/platform/forge/) dashboard
gadget for Jira Cloud that shows a team's **workload level** as a band —
**Very Low / Low / Medium / High / Very High** — for the **whole team** and
**per engineer**, computed from a **priority- and request-type-weighted** count
of active tickets.

Stock Jira gadgets can only count or sum a field; they can't apply weights or
map a number to a band word. This gadget does exactly that, and every weight,
threshold, and label is editable from the gadget's config UI.

---

## How it works

```
┌─ Gadget VIEW (UI Kit, @forge/react) ───┐     ┌─ Resolver (backend fn) ──────────┐
│ reads saved config (useConfig)         │     │ @forge/api requestJira (asUser)  │
│ invokes the resolver with that config  │───▶ │ 1. read the source filter's JQL  │
│ renders:                               │     │ 2. paginate POST search/jql      │
│  • the big TEAM band word              │ ◀───│ 3. weight = priority × req-type  │
│  • a per-engineer table (name/score/band)    │ 4. sum per assignee → band       │
│ + a config EDIT view (the form)        │     │ 5. team avg per engineer → band  │
└────────────────────────────────────────┘     └──────────────────────────────────┘
```

- **Auth:** `asUser()` — the gadget respects each viewer's Jira permissions.
- **Scope:** `read:jira-work` only. **No external egress** — all calls are
  in-platform Jira REST.
- **Pagination:** `POST /rest/api/3/search/jql` is paged via `nextPageToken`.

### The weighting model

**Per-ticket weight = priority weight × request-type factor × (sub-task ? sub-task factor : 1).**
Multiplicative, so a high-priority incident is genuinely heavy and a low-effort
access request stays light. These are the shipped **defaults** (all editable in
the config UI):

| Priority | Weight |   | Request type | Factor |
|---|---|---|---|---|
| Highest | 8 |   | Bug / Incident | 1.5 |
| High | 5 |   | Initial Deployment (Backend) | 1.3 |
| Medium | 3 |   | Initial Deployment (Frontend) | 1.2 |
| Low | 2 |   | Resource Provisioning | 1.1 |
| Lowest | 1 |   | Scope Definition / General / Emailed | 1.0 |
|  |  |   | Access Request | 0.6 |
|  |  |   | *(sub-tasks)* | ×0.5 |
|  |  |   | *(unmapped request type)* | 1.0 |

**Bands** come from the sum of an engineer's active ticket weights `s`, using 4
ascending ceilings (defaults `[0, 4, 9, 16]`):

| Band | Score |
|---|---|
| Very Low | `s == 0` |
| Low | `0 < s ≤ 4` |
| Medium | `4 < s ≤ 9` |
| High | `9 < s ≤ 16` |
| Very High | `s > 16` |

The **team** band is the **average weighted load per engineer with ≥1 active
ticket**, run through the same thresholds so it's directly comparable to
individuals.

The model lives in one place — [`src/constants.js`](src/constants.js) — and the
pure computation in [`src/compute.js`](src/compute.js).

---

## Configuration

Two layers, both keep site-specific values out of the source tree.

**1. Per-gadget config UI** (the edit view, persisted via `view.submit`, read
with `useConfig`): priority weights, request-type factors + a default factor,
sub-task factor, the 4 band thresholds (validated strictly ascending), the 5
band label texts, and the source filter id. Defaults ship baked in, so a fresh
gadget works before anyone opens the form.

**2. Forge variables** (app-level, read in the resolver via `process.env`):

| Variable | Purpose |
|---|---|
| `APP_ID` | The Forge app id — injected into `manifest.yml` as `${APP_ID}` at deploy. |
| `WORKLOAD_FILTER_ID` | Default source filter when a gadget instance hasn't set one. |
| `REQUEST_TYPE_FIELD` | Custom field id holding the JSM "Request Type" (default `customfield_10010`). |
| `WORKLOAD_FALLBACK_JQL` | Optional JQL used only if the filter can't be read. |

Filter precedence: per-gadget config → `WORKLOAD_FILTER_ID` → `WORKLOAD_FALLBACK_JQL`.

These are supplied from a local, gitignored `.env` (see `.env.example`). The
Forge CLI does not auto-load `.env`; [`scripts/forge-env.sh`](scripts/forge-env.sh)
bridges it.

---

## Setup

Prerequisites: **Node 22.x or 24.x** (the Forge CLI requires it), npm, and the
Forge CLI (`npm i -g @forge/cli`).

```bash
# 1. Install dependencies (@compiled/react is pinned via "overrides" in package.json)
npm install

# 2. Authenticate with Forge. If you have an OS keychain:
forge login
#    Headless / no keychain — export an Atlassian API token instead:
export FORGE_EMAIL="you@example.com"
export FORGE_API_TOKEN="<atlassian-api-token>"

# 3. Configure. Copy and fill in your values:
cp .env.example .env
#    If you don't have a Forge app yet, register one (writes the id):
forge register            # then put the generated app id in .env as APP_ID

# 4. Push the runtime variables to Forge and export APP_ID for the manifest:
source scripts/forge-env.sh --set-variables

# 5. Deploy and install:
forge deploy
forge install --site <your-site>.atlassian.net --product jira \
  --environment development --confirm-scopes --non-interactive
```

Then add the gadget to a dashboard: open the dashboard → **Add gadget** → search
**"Workload Index"** → add it, and **Save** the config form (defaults are fine).

The chrome title shown on the dashboard comes from the manifest `title`
(`Workload Index`); it's static and not driven by config.

### Local development

```bash
source scripts/forge-env.sh   # export APP_ID
forge tunnel                  # live reload while iterating
```

---

## Project layout

| Path | What |
|---|---|
| `manifest.yml` | One `jira:dashboardGadget` module (view + edit), one resolver function, `read:jira-work`, `app.id` as `${APP_ID}`. |
| `src/constants.js` | The model: defaults, request-type catalog, `normalizeConfig`, band classifier. Single source of truth for tuning. |
| `src/compute.js` | Pure `computeWorkload(issues, cfg, requestTypeFieldId)` — no Forge deps, unit-testable. |
| `src/resolvers/index.js` | Reads Forge variables, resolves the filter JQL, paginates `search/jql`, calls compute. |
| `src/frontend/index.jsx` | The View (team band + table) and the Edit config form. |
| `scripts/forge-env.sh` | Reads `.env` → exports `APP_ID`, pushes runtime variables. |

Defaults are deliberately generic; the request-type catalog in `constants.js`
mirrors a specific JSM service desk and can be edited to match yours.
