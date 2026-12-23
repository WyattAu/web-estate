// Build-time fetch of metric history from the estate-metrics worker API.
//
// At Astro build time each repo with a warehouse history gets an inline
// SVG sparkline per numeric metric. Static output: no client JS, no
// runtime API calls. Falls back silently to no sparkline when the API
// is unreachable or a repo has no history.

const API = "https://estate-metrics-worker.wyatt-au.workers.dev/api/estate";

export interface HistoryPoint {
  metric: string;
  value: number | null;
  commit_sha: string;
  collected_at: string;
}

export async function fetchHistory(repo: string): Promise<HistoryPoint[]> {
  try {
    const res = await fetch(`${API}/repos/${encodeURIComponent(repo)}/history`);
    if (!res.ok) return [];
    const body = (await res.json()) as { history?: HistoryPoint[] };
    return body.history ?? [];
  } catch {
    return [];
  }
}

export interface Sparkline {
  metric: string;
  svg: string;
  points: number;
}

const W = 120;
const H = 24;

// REQ-SITE-SPARK: build-time trend sparklines from the warehouse
// history API (see docs/estate-metrics/11-site-ingestion.md).

/** Inline SVG polyline for one numeric series; unitless, no axis chrome. */
export function sparkline(points: { value: number }[]): string {
  const vals = points.map((p) => p.value);
  if (vals.length < 2) return "";
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const step = W / (vals.length - 1);
  const coords = vals
    .map((v, i) => {
      const x = (i * step).toFixed(1);
      const y = (H - 2 - ((v - min) / span) * (H - 4)).toFixed(1);
      return `${x},${y}`;
    })
    .join(" ");
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="trend"><polyline points="${coords}" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>`;
}

/** Group history rows into one sparkline per numeric metric. */
export function historySparklines(history: HistoryPoint[]): Sparkline[] {
  const byMetric = new Map<string, { value: number }[]>();
  for (const h of history) {
    if (h.value === null || h.value === undefined) continue;
    const list = byMetric.get(h.metric) ?? [];
    list.push({ value: h.value });
    byMetric.set(h.metric, list);
  }
  const out: Sparkline[] = [];
  for (const [metric, pts] of byMetric) {
    const svg = sparkline(pts);
    if (svg) out.push({ metric, svg, points: pts.length });
  }
  return out.sort((a, b) => a.metric.localeCompare(b.metric));
}

export async function fetchMetricHistory(
  repo: string,
  metric: string,
): Promise<HistoryPoint[]> {
  try {
    const res = await fetch(
      `${API}/repos/${encodeURIComponent(repo)}/history?metric=${encodeURIComponent(metric)}`,
    );
    if (!res.ok) return [];
    const body = (await res.json()) as {
      history?: { value_num: number | null; value_text: string | null; commit_sha: string; collected_at: string }[];
    };
    // The with-metric variant returns value_num/value_text; normalize to
    // the numeric value the sparkline needs.
    return (body.history ?? [])
      .filter((h) => h.value_num !== null)
      .map((h) => ({
        metric,
        value: h.value_num as number,
        commit_sha: h.commit_sha,
        collected_at: h.collected_at,
      }));
  } catch {
    return [];
  }
}
