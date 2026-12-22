// Pure route handlers for the directory API. No runtime imports: takes a
// URL, returns an envelope-shaped Response. Testable in bun without a
// Workers runtime; src/worker.ts is the thin Cloudflare shell.

import { type SiteRecord, sites } from "@est/directory-data";
import { type ApiResponse, envelopeError, envelopePaginated } from "@est/envelope";
import { type ErrorCodeName, errcode } from "@est/errcode";
import { isValidTraceparent } from "@est/fetchkit/trace";
import { indexDocs, type SearchDoc } from "@est/search";

export interface RouteResult {
  response: ApiResponse<unknown>;
  status: number;
}

const ALLOWED_ORIGINS = new Set([
  "https://web-estate-directory.pages.dev",
  "http://localhost:4321",
]);

export function corsHeaders(origin: string | null): Record<string, string> {
  const base: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    base["Access-Control-Allow-Origin"] = origin;
    base.Vary = "Origin";
  }
  return base;
}

function envelopeResponse(
  result: RouteResult,
  origin: string | null,
  traceparent?: string | null,
): Response {
  const headers: Record<string, string> = {
    "content-type": "application/json; charset=utf-8",
    ...corsHeaders(origin),
  };
  // W3C response propagation: echo a valid incoming traceparent so the
  // caller can correlate the server leg of the trace.
  if (traceparent && isValidTraceparent(traceparent)) {
    headers.traceparent = traceparent;
  }
  return new Response(JSON.stringify(result.response), {
    status: result.status,
    headers,
  });
}

function ok<T>(envelope: ApiResponse<T>): RouteResult {
  return { response: envelope as ApiResponse<unknown>, status: 200 };
}

function fail(name: ErrorCodeName, message: string, details?: unknown): RouteResult {
  return {
    response: envelopeError(name, message, details),
    status: errcode(name).status,
  };
}

/** The search corpus, derived once from the shared dataset. */
const corpus: SearchDoc[] = sites.map((s) => ({
  id: s.slug,
  title: s.name ?? s.slug,
  tags: s.tags,
  description: s.description ?? "",
}));
let searchIndex: ReturnType<typeof indexDocs> | null = null;
function getIndex() {
  searchIndex ??= indexDocs(corpus);
  return searchIndex;
}

const bySlug = new Map(sites.map((s) => [s.slug, s]));

function summary(s: SiteRecord) {
  return { slug: s.slug, name: s.name, domain: s.domain, category: s.category?.replace(/\/$/, "") };
}

export interface EstateDb {
  /** Minimal D1-like surface: prepared statements with bind + all. */
  prepare(query: string): { bind(...values: unknown[]): { all(): Promise<{ results: unknown[] }> } };
}

export function handleApiRequest(url: URL, estateDb?: EstateDb): RouteResult {
  const path = url.pathname.replace(/\/+$/, "");

  if (path === "/api/sites") {
    const pageRaw = Number(url.searchParams.get("page") ?? "1");
    const perPageRaw = Number(url.searchParams.get("per_page") ?? "50");
    if (!Number.isInteger(pageRaw) || pageRaw < 1)
      return fail("BadRequest", "page must be a positive integer");
    if (!Number.isInteger(perPageRaw) || perPageRaw < 1 || perPageRaw > 100) {
      return fail("BadRequest", "per_page must be an integer in 1..100");
    }
    const sorted = [...sites].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    const totalPages = Math.max(1, Math.ceil(sorted.length / perPageRaw));
    const page = Math.min(pageRaw, totalPages);
    const slice = sorted.slice((page - 1) * perPageRaw, page * perPageRaw).map(summary);
    return ok(
      envelopePaginated(slice, {
        page,
        per_page: perPageRaw,
        total: sorted.length,
        total_pages: totalPages,
      }),
    );
  }

  const siteMatch = /^\/api\/sites\/([^/]+)$/.exec(path);
  if (siteMatch) {
    const slug = decodeURIComponent(siteMatch[1] ?? "");
    const site = bySlug.get(slug);
    if (!site) return fail("NotFound", `no such site: ${slug}`);
    return ok({
      success: true,
      data: {
        ...summary(site),
        description: site.description,
        url: site.url,
        tags: site.tags,
        price: site.price,
        featured_in: site.featured_in,
        related: site.related,
      },
    });
  }

  if (path === "/api/search") {
    const q = url.searchParams.get("q");
    if (q === null || q.trim() === "") return fail("BadRequest", "q is required");
    const limitRaw = Number(url.searchParams.get("limit") ?? "20");
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
      return fail("BadRequest", "limit must be an integer in 1..100");
    }
    const hits = getIndex().search(q, limitRaw);
    const data = hits.map((h) => {
      const s = bySlug.get(h.id);
      return { id: h.id, score: h.score, name: s?.name ?? h.id, domain: s?.domain };
    });
    return ok({ success: true, data });
  }

  if (path === "/api/health") {
    return ok({ success: true, data: { sites: sites.length } });
  }

  return fail("NotFound", `no route: ${path}`);
}

/**
 * Entry for tests and the worker shell: route + CORS in one call.
 * Envelope in, envelope out; every failure is an envelope error with the
 * errcode's HTTP status.
 */
interface SpanDoc {
  traceId: string;
  spanId: string;
  name: string;
}

function isSpanDoc(v: unknown): v is SpanDoc {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.traceId === "string" &&
    /^[0-9a-f]{32}$/.test(s.traceId) &&
    typeof s.spanId === "string" &&
    /^[0-9a-f]{16}$/.test(s.spanId) &&
    typeof s.name === "string" &&
    s.name.length > 0
  );
}

export async function respond(req: Request, estateDb?: EstateDb): Promise<Response> {
  const origin = req.headers.get("origin");
  const incomingTrace = req.headers.get("traceparent");
  const url = new URL(req.url);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  // Traces: POST /api/traces with {spans: [{traceId, spanId, name, ...}]}.
  if (req.method === "POST" && url.pathname.replace(/\/+$/, "") === "/api/traces") {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return envelopeResponse(fail("BadRequest", "body is not JSON"), origin);
    }
    const spans = (body as { spans?: unknown }).spans;
    if (!Array.isArray(spans) || spans.length === 0) {
      return envelopeResponse(fail("BadRequest", "spans array is required"), origin);
    }
    for (const s of spans) {
      if (!isSpanDoc(s)) {
        return envelopeResponse(fail("BadRequest", "invalid span document"), origin);
      }
    }
    return envelopeResponse(ok({ success: true, data: { accepted: spans.length } }), origin);
  }

  if (req.method !== "GET") {
    return envelopeResponse(fail("BadRequest", "method not allowed; GET only"), origin);
  }
  if (url.pathname.replace(/\/+$/, "") === "/api/estate/history") {
    if (!estateDb) {
      return envelopeResponse(fail("Unavailable", "estate warehouse not configured"), origin, incomingTrace);
    }
    const repo = url.searchParams.get("repo");
    const metric = url.searchParams.get("metric");
    if (!repo) {
      return envelopeResponse(fail("BadRequest", "repo is required"), origin, incomingTrace);
    }
    const metricQuery = metric
      ? "select m.value_num as value, s.commit_sha as commit_sha, s.collected_at as collected_at from metrics m join snapshots s on s.id = m.snapshot_id join repos r on r.id = s.repo_id where r.name = ?1 and m.name = ?2 order by s.collected_at"
      : "select s.commit_sha as commit_sha, s.collected_at as collected_at, (select count(*) from metrics m where m.snapshot_id = s.id) as metrics from snapshots s join repos r on r.id = s.repo_id where r.name = ?1 order by s.collected_at";
    try {
      const { results } = await estateDb.prepare(metricQuery).bind(...(metric ? [repo, metric] : [repo])).all();
      return envelopeResponse(ok({ repo, metric, history: results }), origin, incomingTrace);
    } catch (e) {
      return envelopeResponse(fail("Internal", `warehouse query failed: ${String(e).slice(0, 160)}`), origin, incomingTrace);
    }
  }
  const result = handleApiRequest(url, estateDb);
  return envelopeResponse(result, origin, incomingTrace);
}
