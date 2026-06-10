/**
 * Pure workload computation — no Forge/network dependencies, so it can be unit
 * tested against live data offline. Given the raw issues from search/jql and a
 * normalized config, it returns the team band + per-engineer rows.
 *
 * See constants.js for the model (multiplicative weights, ×0.5 sub-tasks,
 * unmapped request types → defaultFactor, team = avg per active engineer).
 */
import { requestTypeKey, bandIndex } from './constants.js';

const round1 = (n) => Math.round(n * 10) / 10;

export function computeWorkload(issues, cfg, requestTypeFieldId = 'customfield_10010') {
  const byAssignee = new Map();

  for (const issue of issues) {
    const f = issue.fields || {};
    const assignee = f.assignee;
    if (!assignee || !assignee.accountId) continue; // filter excludes these, but guard

    const priorityName = f.priority && f.priority.name;
    // Unmapped/missing priority falls back to the lightest weight rather than 0,
    // so a ticket is never silently dropped from the load.
    const pw =
      cfg.priorityWeights[priorityName] !== undefined
        ? cfg.priorityWeights[priorityName]
        : cfg.priorityWeights.Lowest;

    const rtKey = requestTypeKey(f[requestTypeFieldId]);
    const factor =
      rtKey && cfg.requestTypeFactors[rtKey] !== undefined
        ? cfg.requestTypeFactors[rtKey]
        : cfg.defaultFactor;

    const isSubTask = !!(f.issuetype && f.issuetype.subtask);
    const weight = pw * factor * (isSubTask ? cfg.subTaskFactor : 1);

    const id = assignee.accountId;
    const row = byAssignee.get(id) || {
      accountId: id,
      name: assignee.displayName || 'Unknown',
      avatarUrl: (assignee.avatarUrls && assignee.avatarUrls['24x24']) || null,
      score: 0,
      count: 0,
    };
    row.score += weight;
    row.count += 1;
    byAssignee.set(id, row);
  }

  const rows = Array.from(byAssignee.values())
    .map((r) => {
      const idx = bandIndex(r.score, cfg.thresholds);
      return { ...r, score: round1(r.score), bandIndex: idx, band: cfg.bandLabels[idx] };
    })
    .sort((a, b) => b.score - a.score);

  // Team = average weighted load per engineer with ≥1 active ticket (every row
  // here has ≥1 ticket by construction), run through the same thresholds.
  const total = rows.reduce((s, r) => s + r.score, 0);
  const engineerCount = rows.length;
  const teamScore = engineerCount ? total / engineerCount : 0;
  const teamIdx = bandIndex(teamScore, cfg.thresholds);

  return {
    team: { score: round1(teamScore), bandIndex: teamIdx, band: cfg.bandLabels[teamIdx] },
    rows,
    totals: {
      teamTotal: round1(total),
      engineerCount,
      ticketCount: issues.length,
    },
  };
}
