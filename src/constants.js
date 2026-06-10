/**
 * Single source of truth for the workload model — defaults, config shape, and
 * the pure helpers that turn a saved gadget configuration into a compute-ready
 * config and classify a score into a band.
 *
 * Everything tunable lives here (README §2). The resolver and the view both
 * import from this module so weights/thresholds/labels are never duplicated.
 *
 *   per-ticket weight = priorityWeight × requestTypeFactor × (subTask ? subTaskFactor : 1)
 *   per-engineer score = Σ ticket weights
 *   team score        = Σ engineer scores ÷ number of engineers with ≥1 active ticket
 *
 * Weights are multiplicative and the team rollup is the average per active
 * engineer — both are settled decisions (CLAUDE.md), not to be changed here.
 */

// Native Jira priorities, heaviest → lightest. Used to render the config form.
export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];

// The 8 stable request types in this service desk (README §1).
//  - key:  stable identifier used in config + factor maps (never shown raw)
//  - name: display name as returned by customfield_10010.requestType.name
//  - id:   JSM request-type id, used as a fallback match when name is absent
export const REQUEST_TYPES = [
  { key: 'bugIncident', name: 'Bug / Incident', id: '102' },
  { key: 'scopeDefinition', name: 'Scope Definition', id: '273' },
  { key: 'deployBackend', name: 'Initial Deployment (Backend)', id: '174' },
  { key: 'deployFrontend', name: 'Initial Deployment (Frontend)', id: '100' },
  { key: 'resourceProvisioning', name: 'Resource Provisioning', id: '101' },
  { key: 'accessRequest', name: 'Access Request', id: '67' },
  { key: 'generalRequest', name: 'General Request', id: '104' },
  { key: 'emailedRequest', name: 'Emailed request', id: '5' },
];

/**
 * Default workload model — the README §2 values. Shipped as the initial config
 * so the gadget produces correct output before anyone touches the config form.
 *
 * thresholds: 4 ascending band ceilings [veryLowMax, lowMax, mediumMax, highMax].
 *   With the defaults [0, 4, 9, 16] this reproduces README §2 exactly:
 *     s == 0 → Very Low, 0 < s ≤ 4 → Low, 4 < s ≤ 9 → Medium,
 *     9 < s ≤ 16 → High, s > 16 → Very High.
 * bandLabels: 5 words for the 5 bands (Very Low … Very High), in ascending order.
 */
export const DEFAULT_CONFIG = {
  // Blank by default — the source filter is supplied per-gadget in the config
  // UI, or falls back to the WORKLOAD_FILTER_ID Forge variable in the resolver.
  filterId: '',
  priorityWeights: { Highest: 8, High: 5, Medium: 3, Low: 2, Lowest: 1 },
  requestTypeFactors: {
    bugIncident: 1.5,
    deployBackend: 1.3,
    deployFrontend: 1.2,
    resourceProvisioning: 1.1,
    scopeDefinition: 1.0,
    generalRequest: 1.0,
    emailedRequest: 1.0,
    accessRequest: 0.6,
  },
  defaultFactor: 1.0, // any unmapped request type → safe baseline
  subTaskFactor: 0.5, // applied on top for sub-tasks (partial work)
  thresholds: [0, 4, 9, 16],
  bandLabels: ['Very Low', 'Low', 'Medium', 'High', 'Very High'],
};

// --- coercion helpers ------------------------------------------------------
// Gadget configuration is persisted as strings (form fields), so every read
// must coerce and fall back to the default when blank/invalid.

const num = (v, fallback) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

const str = (v, fallback) => {
  if (v === undefined || v === null) return fallback;
  const s = String(v).trim();
  return s === '' ? fallback : s;
};

/**
 * Turn a raw saved configuration (flat string keys, possibly partial/empty)
 * into a fully-populated, type-coerced config object used by compute + display.
 * Unknown/blank fields fall back to DEFAULT_CONFIG, so this is always complete.
 */
export function normalizeConfig(raw = {}) {
  const d = DEFAULT_CONFIG;
  const r = raw || {};
  return {
    filterId: str(r.filterId, d.filterId),
    priorityWeights: PRIORITIES.reduce((acc, p) => {
      acc[p] = num(r[`pw_${p}`], d.priorityWeights[p]);
      return acc;
    }, {}),
    requestTypeFactors: REQUEST_TYPES.reduce((acc, rt) => {
      acc[rt.key] = num(r[`rtf_${rt.key}`], d.requestTypeFactors[rt.key]);
      return acc;
    }, {}),
    defaultFactor: num(r.defaultFactor, d.defaultFactor),
    subTaskFactor: num(r.subTaskFactor, d.subTaskFactor),
    thresholds: [0, 1, 2, 3].map((i) => num(r[`th_${i}`], d.thresholds[i])),
    bandLabels: [0, 1, 2, 3, 4].map((i) => str(r[`lbl_${i}`], d.bandLabels[i])),
  };
}

/**
 * Flat string defaults keyed exactly as the config form fields (and as the
 * saved gadget configuration). Used to pre-fill the edit form; the saved config
 * is spread on top so existing values win.
 */
export function defaultFlatConfig() {
  const d = DEFAULT_CONFIG;
  const flat = {
    filterId: String(d.filterId),
    defaultFactor: String(d.defaultFactor),
    subTaskFactor: String(d.subTaskFactor),
  };
  PRIORITIES.forEach((p) => (flat[`pw_${p}`] = String(d.priorityWeights[p])));
  REQUEST_TYPES.forEach((rt) => (flat[`rtf_${rt.key}`] = String(d.requestTypeFactors[rt.key])));
  d.thresholds.forEach((t, i) => (flat[`th_${i}`] = String(t)));
  d.bandLabels.forEach((l, i) => (flat[`lbl_${i}`] = l));
  return flat;
}

/**
 * Map a JSM request-type field value (customfield_10010) to one of our known
 * request-type keys, or null if unmapped. Matches by display name first, then
 * by request-type id (with a tolerance for "PROJECT/123"-style composite ids).
 */
export function requestTypeKey(fieldValue) {
  if (!fieldValue) return null;
  const rt = fieldValue.requestType || fieldValue;
  const name = rt && rt.name ? String(rt.name) : null;
  const id = rt && rt.id != null ? String(rt.id) : null;

  let match = name ? REQUEST_TYPES.find((t) => t.name === name) : null;
  if (!match && id) {
    match = REQUEST_TYPES.find((t) => id === t.id || id.endsWith(`/${t.id}`));
  }
  return match ? match.key : null;
}

/**
 * Band index 0..4 for a score given the 4 ascending ceilings.
 * score ≤ thresholds[0] → 0 (Very Low); … ; score > thresholds[3] → 4 (Very High).
 */
export function bandIndex(score, thresholds) {
  for (let i = 0; i < thresholds.length; i += 1) {
    if (score <= thresholds[i]) return i;
  }
  return thresholds.length; // 4 → Very High
}
