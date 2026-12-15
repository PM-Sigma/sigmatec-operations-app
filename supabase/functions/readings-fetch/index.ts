// deno-lint-ignore-file no-explicit-any
// Supabase Edge Function: readings-fetch - daily meter-readings pull (SpeedNet + DataSense) -> 2 xlsx files.
// Spec: docs/superpowers/specs/2026-09-29-readings-pull-design.md   Tables: db/readings_pull.sql
//
// Supabase FREE plan: every invocation must end < 150 s, so a run fans out:
//   run -> (one self-call per source: mode 'source', acked at once, the work continues in waitUntil)
//       -> the LAST source to finish (atomic RPC readings_source_done) builds the files inline.
//
// MODES (body.mode)                                  AUTH
//   run          {kibbutz|site_id, date}              user or cron   -> {run_id}
//   source       {run_id, source_id}                  cron key only  (internal fan-out)
//   build        {run_id}                             cron key only  (internal; re-build a finished run)
//   emsCheck     {run_id, ems_token}                  user (JWT)     -> validates the upload rows against EMS, rebuilds files
//   sign         {run_id, kind:'readings'|'exceptions'} user or cron -> {url}
//   retrySource  {run_id, source_id}                  user or cron
//   markUploaded {run_id, uploaded}                   user
//   emsSync      {kibbutz|site_id, ems_token}         user (JWT)     -> marks runs whose readings are already in EMS
//   seen         {run_id}                             user
//   cron         {}                                   cron key only  (pg_cron, db/cron_readings_7am.sql)
//   probe        {date?, raw?}                        user or cron   (Phase 0 feasibility check)
//   dispatch     {kibbutz, date}                      user (JWT)     -> {run_id, existing} — manual CityMind pull: a 'running' row
//                + GitHub workflow_dispatch (secret GH_TOKEN needs Actions:write on GH_ACTIONS_REPO); the runner's ingest fills that row
//   ingest       {kibbutz, date, rows | failed+error_code, dry_run?}  X-Ingest-Key ONLY (READINGS_INGEST_KEY) — the
//                GitHub Actions CityMind runner (עין המפרץ). Accepts INGEST_SITES only; size/shape-limited (citymind.mjs).
// AUTH: X-Cron-Key == CRON_SECRET, or a bridge JWT (iss 'ems-bridge') carrying a staff `name` claim and not a viewer pass (canUseReadings).
// Secrets: <secret_prefix>_USER/_PASS per source, BROWSERLESS_TOKEN, CRON_SECRET, JWT_SECRET/EMS_BRIDGE_SECRET,
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, EMS_API_BASE. NEVER log or store credentials or the ems_token.
import { verify } from "https://deno.land/x/djwt@v3.0.2/mod.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
// ponytail: npm build (0.18.5) — the Supabase bundler refuses cdn.sheetjs.com; bump if a newer npm release ships
import * as XLSX from "npm:xlsx@0.18.5";
import { appOrigin, cors, fetchT, json, timingSafeEqual } from "../_shared/http.ts";
import { canUseReadings } from "../_shared/readingsRoster.js";
import { datasense, type DsQuery, type Reading, ReadingsError, speednet, speednetViaBrowser } from "./adapters.ts";
import { applyEmsValidation, buildRun } from "./logic.js";
import {
  buildWater, decodeRaw, idMap, INGEST_ERROR_TEXT, INGEST_MAX_BYTES, ingestMatrix, keyMatches, parseCityMind, rawPath, CityMindError,
  SOURCE as CITYMIND, validateIngest, waterEmsCheck, withMeterInfo, WATER as WATER_CODE,
} from "./citymind.mjs";
import {
  DEFAULT_ACTIONS_REPO, dispatchRequest, ingestPlan, mapDispatchError, planDispatch, staleText,
} from "./dispatch.mjs";
import {
  addDaysIso, BACKFILL_DAYS, backfillRun, badRunDate, cronAlertDue, cronDecision, cronFirstRunDue, cronWindowOpen, dedupeDecision, emsSyncDecision,
  errText, fileNames, israelNow, israelYesterday, keepMonthEnd, retentionCutoff, runStatus, STUCK_MS, storagePaths, valuesCutoff,
} from "./helpers.js";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: false } });
const EMS_BASE = () => Deno.env.get("EMS_API_BASE") || "https://api.sigmatec-ems.com";
const env = (n: string) => Deno.env.get(n) || "";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A site fed by the GitHub CityMind runner (עין המפרץ): no on-demand pull, no pg_cron run, files only after the EMS check. */
const isCityMind = (site: any) => (site?.rules || {}).source === "citymind";
const energyCode = (site: any) => Number((site?.rules || {}).energy_type_code) || 1;
const listOf = (j: any): any[] => Array.isArray(j) ? j : Array.isArray(j?.data) ? j.data : Array.isArray(j?.items) ? j.items : [];

type Err = { code: string; message: string };
const errOf = (e: unknown): Err => {
  const code = e instanceof ReadingsError ? e.code : "DOWN";
  return { code, message: errText(code) };
};
class Fail extends Error {
  constructor(public status: number, public payload: Record<string, unknown>) { super("fail"); }
}

const fireHeaders = () => ({
  "Content-Type": "application/json", apikey: SB_KEY, Authorization: "Bearer " + SB_KEY, "x-cron-key": env("CRON_SECRET"),
});

/** Fire-and-forget: POST to this same function; the callee acks at once and works in its own waitUntil. */
function fireSource(run_id: string, source_id: string) {
  const p = fetch(`${SB_URL}/functions/v1/readings-fetch`, {
    method: "POST", headers: fireHeaders(), body: JSON.stringify({ mode: "source", run_id, source_id }),
  }).then((r) => r.body?.cancel()).catch(() => {});
  EdgeRuntime.waitUntil(p);
}

async function notifyDone(run_id: string) {
  try {
    const r = await fetchT(`${SB_URL}/functions/v1/push-send`, {
      method: "POST", headers: fireHeaders(), body: JSON.stringify({ mode: "readingsDone", run_id }),
    }, 20000);
    await r.body?.cancel();
  } catch { /* a missing push must never fail a run */ }
}

// ───────────────────────── sites / sources ─────────────────────────
async function getSite(body: any) {
  let q = sb.from("reading_sites").select("*");
  if (body.site_id && UUID.test(String(body.site_id))) q = q.eq("id", body.site_id);
  else if (body.kibbutz) q = q.eq("kibbutz", String(body.kibbutz));
  else throw new Fail(400, { error: "kibbutz or site_id required" });
  const { data } = await q.maybeSingle();
  if (!data) throw new Fail(404, { error: "site not found" });
  return data as any;
}
const getSources = async (siteId: string) =>
  ((await sb.from("reading_sources").select("*").eq("site_id", siteId).order("sort")).data || []) as any[];

async function getRun(id: unknown, cols = "*") {
  if (!UUID.test(String(id))) throw new Fail(400, { error: "bad run_id" });
  const { data } = await sb.from("reading_runs").select(cols).eq("id", id).maybeSingle();
  if (!data) throw new Fail(404, { error: "run not found" });
  return data as any;
}

// ───────────────────────── run / retry ─────────────────────────
async function startRun(site: any, date: string, trigger: "cron" | "manual", by: string | null) {
  const { data: running } = await sb.from("reading_runs").select("id,started_at")
    .eq("site_id", site.id).eq("reading_date", date).eq("status", "running");
  const dd = dedupeDecision(running || []);
  for (const id of dd.stale) {
    await sb.from("reading_runs").update({ status: "failed", error: "הריצה נתקעה", finished_at: new Date().toISOString() }).eq("id", id);
    EdgeRuntime.waitUntil(notifyDone(id));
  }
  if (dd.existing) return { run_id: dd.existing.id as string, existing: true };
  const sources = await getSources(site.id);
  const progress = Object.fromEntries(sources.map((s) => [s.name, { state: "pending" }]));
  const ins = await sb.from("reading_runs").insert({
    site_id: site.id, reading_date: date, trigger, started_by: by, progress,
    ...(sources.length ? {} : { status: "failed", error: "אין מקורות מוגדרים לאתר", finished_at: new Date().toISOString() }),
  }).select("id").single();
  if (ins.error) {
    if (ins.error.code === "23505") { // lost a race with another starter -> return theirs
      const { data: again } = await sb.from("reading_runs").select("id").eq("site_id", site.id).eq("reading_date", date).eq("status", "running").maybeSingle();
      if (again) return { run_id: again.id as string, existing: true };
    }
    throw new Fail(500, { error: "could not start run" });
  }
  const run_id = ins.data.id as string;
  for (const s of sources) fireSource(run_id, s.id);
  return { run_id, existing: false };
}

/** Re-run some sources of a finished run. sourceIds=null -> every source that is not ok. */
async function restart(run_id: string, sourceIds: string[] | null, bumpAttempt: boolean) {
  const run = await getRun(run_id);
  if (run.status === "running") throw new Fail(409, { error: "RUNNING", message: "הריצה עדיין פעילה" });
  const sources = await getSources(run.site_id);
  const pick = sources.filter((s) => sourceIds ? sourceIds.includes(s.id) : run.progress?.[s.name]?.state !== "ok");
  if (!pick.length) return { run_id, started: 0 };
  const progress = { ...(run.progress || {}) };
  for (const s of pick) progress[s.name] = { state: "pending" };
  const raw = { ...(run.raw || {}) };
  delete raw._claim;
  const { error } = await sb.from("reading_runs").update({
    status: "running", progress, raw, finished_at: null, error: null, started_at: new Date().toISOString(),
    attempt: (run.attempt || 1) + (bumpAttempt ? 1 : 0),
  }).eq("id", run_id).neq("status", "running");
  if (error) throw new Fail(409, { error: "RUNNING", message: "כבר רצה משיכה לאותו תאריך" });
  for (const s of pick) fireSource(run_id, s.id);
  return { run_id, started: pick.length };
}

// ───────────────────────── one source ─────────────────────────
async function pullSource(src: any, date: string): Promise<Reading[]> {
  const user = env(src.secret_prefix + "_USER"), pass = env(src.secret_prefix + "_PASS"), token = env("BROWSERLESS_TOKEN");
  if (!user || !pass) throw new ReadingsError("AUTH", "credentials not configured");
  const params = src.params || {};
  const t0 = Date.now();
  for (let i = 0;; i++) {
    try {
      if (src.type === "speednet") {
        if (!params.via_browser) return await speednet(user, pass, String(params.site_id), date);
        if (!token) throw new ReadingsError("DOWN", "no browserless token");
        const proxy = typeof params.proxy === "string" && /^(&\w+=[\w.-]+)*$/.test(params.proxy) ? params.proxy : undefined;
        return await speednetViaBrowser(user, pass, String(params.site_id), date, token, proxy);
      }
      if (!token) throw new ReadingsError("DOWN", "no browserless token");
      return (await datasense(user, pass, params.queries as DsQuery[], date, token)).flat();
    } catch (e) {
      // Browserless free plan may allow one concurrent session: the second source waits and retries on 429.
      if (e instanceof ReadingsError && e.code === "QUOTA" && /429/.test(e.message) && i < 2 && Date.now() - t0 < 50000) {
        await sleep(15000);
        continue;
      }
      throw e;
    }
  }
}

async function runSource(run_id: string, source_id: string) {
  const run = await getRun(run_id, "id,site_id,reading_date,status");
  if (run.status !== "running") return;
  const sources = await getSources(run.site_id);
  const src = sources.find((s) => s.id === source_id);
  if (!src) return;
  const names = sources.map((s) => s.name);
  await sb.rpc("readings_source_done", { p_run: run_id, p_source: src.name, p_progress: { state: "running" }, p_rows: null, p_names: names });
  let claimed = false;
  try {
    const rows = await pullSource(src, run.reading_date);
    const r = await sb.rpc("readings_source_done", { p_run: run_id, p_source: src.name, p_progress: { state: "ok", count: rows.length }, p_rows: rows, p_names: names });
    claimed = r.data === true;
  } catch (e) {
    const er = errOf(e);
    console.error("source failed", src.name, er.code);
    const r = await sb.rpc("readings_source_done", { p_run: run_id, p_source: src.name, p_progress: { state: "failed", error: er }, p_rows: null, p_names: names });
    claimed = r.data === true;
  }
  if (claimed) await buildFor(run_id);
}

// ───────────────────────── build ─────────────────────────
async function pageAll(make: (from: number, to: number) => PromiseLike<{ data: any[] | null }>) {
  const out: any[] = [];
  for (let from = 0;; from += 1000) {
    const { data } = await make(from, from + 999);
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}

async function loadHistory(siteId: string, date: string) {
  const rows = await pageAll((a, b) =>
    sb.from("reading_values").select("serial,reading_date,ft,f1,f2,f3")
      .eq("site_id", siteId).gte("reading_date", addDaysIso(date, -40)).lt("reading_date", date)
      .order("reading_date").order("serial").range(a, b)
  );
  const byDate = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const v = byDate.get(r.reading_date) || {};
    v[r.serial] = { ft: r.ft, f1: r.f1, f2: r.f2, f3: r.f3 };
    byDate.set(r.reading_date, v);
  }
  return [...byDate].map(([d, values]) => ({ date: d, values }));
}

const UPLOAD_HEAD = ["serialNumber", "energyTypeCode", "entryMode", "readingDate", "ft", "f1", "f2", "f3", "rt", "r1", "r2", "r3"];
const SEQ_HEAD = ["מקור", "מס' זיהוי", "מס' משדר", "תאריך וזמן", "קריאה"];
const ALL_HEAD = ["מקור", "מונה באתר", "AMR", "מספר סידורי", "זמן קריאה", 'סה"כ (ft)', "פסגה (f1)", "גבע (f2)", "שפל (f3)", "סטטוס"];
const EXC_HEAD = ["מקור", "מונה באתר", "מספר סידורי", "זמן קריאה", 'סה"כ (ft)', "סוג", "סיבה"];
const EXC_HEAD_INFO = [...EXC_HEAD.slice(0, 3), "כתובת", "לקוח משויך", ...EXC_HEAD.slice(3)];
const SUM_HEAD = ["סוג", "סיבה", "כמות"];

function mkSheet(head: string[], rows: unknown[][]) {
  const aoa = [head, ...rows.map((r) => r.map((v) => (v === undefined ? null : v)))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = head.map((h) => ({ wch: h === "סיבה" ? 60 : 16 }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(aoa.length - 1, 0), c: head.length - 1 } }) };
  return ws;
}
// RTL is a workbook-level view in SheetJS CE (applies to every sheet): on for the all-Hebrew exceptions file, off for
// the upload file (whose first sheet is machine-read by EMS).
function toBytes(sheets: [string, any][], rtl: boolean): Uint8Array {
  const wb: any = XLSX.utils.book_new();
  if (rtl) wb.Workbook = { Views: sheets.map(() => ({ RTL: true })) };
  for (const [name, ws] of sheets) XLSX.utils.book_append_sheet(wb, ws, name);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }));
}
/** serialNumber / readingDate stay TEXT cells (strings); numbers stay numbers; null -> empty cell. */
const uploadRows = (upload: any[][]) => upload.map((r) => r.map((v, i) => (i === 0 || i === 3 ? String(v) : v)));

/** Build both xlsx from a buildRun/applyEmsValidation result, store them, and update the run row's result columns. */
async function publishFiles(run: any, site: any, built: any, extra: Record<string, unknown>, builtPatch: Record<string, unknown> = {}) {
  const paths = storagePaths(site.id, run.reading_date, run.id);
  // `raw` (with _built = what emsCheck / emsSync need later) is not readable by clients
  const { data: cur } = await sb.from("reading_runs").select("raw").eq("id", run.id).single();
  const seq = built.seq || (builtPatch as any).seq || cur?.raw?._built?.seq;   // CityMind: every reading of the day
  const f1 = toBytes([["Upload Readings", mkSheet(UPLOAD_HEAD, uploadRows(built.upload))], ["קריאות", mkSheet(ALL_HEAD, built.all)],
    ...(seq ? [["כל הקריאות ביום", mkSheet(SEQ_HEAD, seq)]] as [string, any][] : [])], false);
  // CityMind after the EMS check: + כתובת / לקוח משויך (xlsx only — the stored exceptions keep their shape)
  const exc = built.meterInfo ? mkSheet(EXC_HEAD_INFO, withMeterInfo(built.exceptions, built.meterInfo)) : mkSheet(EXC_HEAD, built.exceptions);
  const f2 = toBytes([["חריגות", exc], ["סיכום", mkSheet(SUM_HEAD, built.summary)]], true);
  for (const [p, b] of [[paths.readings, f1], [paths.exceptions, f2]] as [string, Uint8Array][]) {
    const { error } = await sb.storage.from("readings").upload(p, b, { contentType: XLSX_MIME, upsert: true });
    if (error) throw new Error("storage upload failed");
  }
  const raw = { ...(cur?.raw || {}) } as Record<string, any>;
  raw._built = { ...(raw._built || {}), ...builtPatch, finalSerials: built.upload.map((r: any[]) => String(r[0])) };
  await sb.from("reading_runs").update({
    raw, n_ok: built.counts.ok, n_blocked: built.counts.blocked, n_warn: built.counts.warn,
    summary: built.summary, exceptions: built.exceptions, readings_file: paths.readings, exceptions_file: paths.exceptions, ...extra,
  }).eq("id", run.id);
}

/** reading_values snapshot of the uploaded rows: a re-run of D overwrites D (delete + insert). */
async function saveValues(site: any, run: any, built: any) {
  await sb.from("reading_values").delete().eq("site_id", site.id).eq("reading_date", run.reading_date);
  const rows = built.upload.map((r: any[], i: number) => ({
    site_id: site.id, serial: String(r[0]), reading_date: run.reading_date,
    ft: r[4], f1: r[5], f2: r[6], f3: r[7], taken_at: built.uploadMeta?.[i]?.[2] || null, run_id: run.id,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    await sb.from("reading_values").upsert(rows.slice(i, i + 500), { onConflict: "site_id,serial,reading_date" });
  }
}

async function buildFor(run_id: string) {
  let quiet = false;
  try {
    const run = await getRun(run_id);
    quiet = run.trigger === "cron" && run.reading_date < israelYesterday();   // a backfill: staff were told on the day itself
    const site = (await sb.from("reading_sites").select("*").eq("id", run.site_id).single()).data as any;
    const sources = await getSources(site.id);
    const names = sources.map((s) => s.name);
    const progress = run.progress || {};
    const input = sources.map((s) => ({
      name: s.name, ok: progress[s.name]?.state === "ok", rows: run.raw?.[s.name] || [], error: progress[s.name]?.error,
    }));
    const built = buildRun({
      day: run.reading_date, sources: input, rules: site.rules || {},
      history: (await loadHistory(site.id, run.reading_date)) as any,
    });
    await publishFiles(run, site, built, {
      status: runStatus(progress, names), finished_at: new Date().toISOString(), error: null,
      ems_checked: false, ems_checked_by: null, ems_checked_at: null,
    }, { upload: built.upload, uploadMeta: built.uploadMeta, all: built.all, exceptions: built.exceptions });
    await saveValues(site, run, built);
  } catch (e) {
    console.error("build failed", (e as Error)?.message);
    await sb.from("reading_runs").update({ status: "failed", error: "שגיאה בבניית הקבצים", finished_at: new Date().toISOString() }).eq("id", run_id);
  }
  if (!quiet) await notifyDone(run_id);
}

// ───────────────────────── EMS ─────────────────────────
const emsRow = (r: any[]) => {
  const o: Record<string, unknown> = {};
  UPLOAD_HEAD.forEach((k, i) => {
    if (r[i] !== null && r[i] !== undefined) o[k] = k === "serialNumber" || k === "readingDate" ? String(r[i]) : r[i];
  });
  return o;
};
const unwrap = (j: any) => (j && !Array.isArray(j) && j.data !== undefined ? j.data : j);
const EMS_AUTH = { error: "EMS_AUTH", message: "אין הרשאת EMS לבדיקה" };
const EMS_DOWN = { error: "EMS_DOWN", message: "EMS לא זמין כרגע" };

async function emsCheck(run_id: string, token: string, who: string) {
  if (!token) return EMS_AUTH;
  const run = await getRun(run_id);
  if (run.status === "running") throw new Fail(409, { error: "RUNNING", message: "הריצה עדיין פעילה" });
  const base = run.raw?._built;
  if (!base?.upload) throw new Fail(409, { error: "NOT_BUILT", message: "אין קבצים לבדיקה" });
  const site = (await sb.from("reading_sites").select("*").eq("id", run.site_id).single()).data as any;
  const auth = { Authorization: "Bearer " + token };
  if (isCityMind(site)) {
    // עין המפרץ: scope-aware (12.10 — the caller's EMS currentSite decides what validate and the meters list see)
    let down: any = null;
    const ems = {
      me: async () => unwrapOne(await getJson(`${EMS_BASE()}/v1/users/me`, auth)),
      validate: async (rows: any[]) => {
        const r = await fetchT(EMS_BASE() + "/v1/upload-readings/validate", {
          method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ rows }),
        }, 60000);
        if (r.status === 401 || r.status === 403) { await r.body?.cancel(); down = EMS_AUTH; throw new Error("auth"); }
        if (!r.ok) { await r.body?.cancel(); down = EMS_DOWN; throw new Error("down"); }
        const res = unwrap(await r.json());
        if (!Array.isArray(res)) { down = EMS_DOWN; throw new Error("shape"); }
        return res;
      },
      siteMeters: () => siteWaterMeters(site, auth),
      meterClients: (serial: string) => meterClients(site, serial, auth),
      hasReadings: (serial: string) => hasEmsReadings(site, serial, auth),
      lastReading: (serial: string) => emsLastReading(site, serial, auth),
    };
    let built: any;
    try { built = await waterEmsCheck({ base, site, day: run.reading_date, emsRow }, ems); }
    catch { return down || EMS_DOWN; }
    await publishFiles(run, site, built, { ems_checked: true, ems_checked_by: who, ems_checked_at: new Date().toISOString() });
    await saveValues(site, run, built);
    return { ok: true, n_ok: built.counts.ok, n_blocked: built.counts.blocked, n_warn: built.counts.warn, scope_ok: built.scope.trusted };
  }
  const pre = { upload: base.upload, uploadMeta: base.uploadMeta, all: base.all, exceptions: base.exceptions };
  let results: any;
  try {
    const r = await fetchT(EMS_BASE() + "/v1/upload-readings/validate", {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ rows: pre.upload.map(emsRow) }),
    }, 60000);
    if (r.status === 401 || r.status === 403) { await r.body?.cancel(); return EMS_AUTH; }
    if (!r.ok) { await r.body?.cancel(); return EMS_DOWN; }
    results = unwrap(await r.json());
  } catch { return EMS_DOWN; }
  if (!Array.isArray(results)) return EMS_DOWN;
  const built = applyEmsValidation(pre, results, { kibbutz: site.kibbutz });
  await publishFiles(run, site, built, { ems_checked: true, ems_checked_by: who, ems_checked_at: new Date().toISOString() });
  await saveValues(site, run, built);
  return { ok: true, n_ok: built.counts.ok, n_blocked: built.counts.blocked, n_warn: built.counts.warn };
}

async function emsSync(site: any, token: string) {
  if (!token) return EMS_AUTH;
  if (!site.ems_site_id) return { marked: [] };
  const m = await fetchT(`${EMS_BASE()}/v1/upload-readings/meters?siteId=${encodeURIComponent(site.ems_site_id)}&energyTypeCode=${energyCode(site)}`,
    { headers: { Authorization: "Bearer " + token } }, 30000).catch(() => null);
  if (!m) return EMS_DOWN;
  if (m.status === 401 || m.status === 403) { await m.body?.cancel(); return EMS_AUTH; }
  if (!m.ok) { await m.body?.cancel(); return EMS_DOWN; }
  const arr = unwrap(await m.json());
  if (!Array.isArray(arr)) return EMS_DOWN;
  const last: Record<string, string | null> = {};
  for (const x of arr) last[String(x.serialNumber)] = x.lastReadingDate || null;
  const { data: runs } = await sb.from("reading_runs").select("id,reading_date,serials:raw->_built->finalSerials")
    .eq("site_id", site.id).in("status", ["ok", "partial"]).eq("uploaded", false)
    .gte("reading_date", addDaysIso(israelNow().date, -35));
  const marked: string[] = [];
  for (const r of (runs || []) as any[]) {
    if (!Array.isArray(r.serials) || !emsSyncDecision(r.serials, last, r.reading_date)) continue;
    await sb.from("reading_runs").update({ uploaded: true, uploaded_source: "auto", uploaded_by: "EMS", uploaded_at: new Date().toISOString() }).eq("id", r.id);
    marked.push(r.reading_date);
  }
  return { marked };
}

/** EMS client associations of a meter: GET /v1/meters?search=<serial>&siteId=… (rows carry clientMeters). */
async function meterClients(site: any, serial: string, auth: Record<string, string>) {
  const q = `search=${encodeURIComponent(serial)}&take=10&page=1` + (site.ems_site_id ? `&siteId=${encodeURIComponent(site.ems_site_id)}` : "");
  const r = await fetchT(`${EMS_BASE()}/v1/meters?${q}`, { headers: auth }, 30000);
  if (!r.ok) { await r.body?.cancel(); throw new Error("EMS " + r.status); }
  const m = listOf(await r.json()).find((x: any) => String(x?.serialNumber) === serial);
  if (!m) return null;
  return (m.clientMeters || []).map((c: any) => ({ clientId: c?.client?.id ?? c?.clientId ?? null, start: c?.startDate ?? null, end: c?.endDate ?? null }));
}

async function getJson(url: string, auth: Record<string, string>) {
  const r = await fetchT(url, { headers: auth }, 30000);
  if (!r.ok) { await r.body?.cancel(); throw new Error("EMS " + r.status); }
  return await r.json();
}
const unwrapOne = (j: any) => (j && j.data && !Array.isArray(j.data) ? j.data : j);

/** The site's WATER meters with communicationType + role (GET /v1/meters, explicit siteId, paged). */
async function siteWaterMeters(site: any, auth: Record<string, string>) {
  const out: any[] = [];
  for (let p = 1; p <= 20; p++) {
    const rows = listOf(await getJson(`${EMS_BASE()}/v1/meters?siteId=${encodeURIComponent(site.ems_site_id)}&energyTypeCodes=${WATER_CODE}&take=200&page=${p}`, auth));
    out.push(...rows);
    if (rows.length < 200) break;
  }
  return out;
}

/** {ft, date} of the meter's last EMS reading (GET /v1/upload-readings/meters → lastFt / lastReadingDate), or null. */
async function emsLastReading(site: any, serial: string, auth: Record<string, string>) {
  const list = listOf(await getJson(`${EMS_BASE()}/v1/upload-readings/meters?search=${encodeURIComponent(serial)}&energyTypeCode=${energyCode(site)}` +
    (site.ems_site_id ? `&siteId=${encodeURIComponent(site.ems_site_id)}` : ""), auth));
  const m = list.find((x: any) => String(x?.serialNumber) === serial);
  return m && typeof m.lastFt === "number" ? { ft: m.lastFt, date: m.lastReadingDate } : null;
}

async function hasEmsReadings(site: any, serial: string, auth: Record<string, string>) {
  const list = listOf(await getJson(`${EMS_BASE()}/v1/upload-readings/meters?search=${encodeURIComponent(serial)}&energyTypeCode=${energyCode(site)}` +
    (site.ems_site_id ? `&siteId=${encodeURIComponent(site.ems_site_id)}` : ""), auth));
  return list.some((x: any) => String(x?.serialNumber) === serial && !!x?.lastReadingDate);
}

// ───────────────────────── CityMind ingest (GitHub runner → here) ─────────────────────────
// Stage A = the raw export, stored byte for byte (rawPath) BEFORE anything is parsed. Stage B = parse + checks + files
// (stageB), re-runnable from the stored raw (`rebuild`) without logging in to CityMind again.
const failText = (code: string) => ({ code, message: INGEST_ERROR_TEXT[code as keyof typeof INGEST_ERROR_TEXT] || INGEST_ERROR_TEXT.CHANGED });

async function ingest(q: any) {
  const site = await getSite({ kibbutz: q.kibbutz });
  if (!isCityMind(site) || site.active === false) throw new Fail(403, { error: "site not configured for ingest" });
  // once per day: a day that already has an ok (or running) run is not overwritten by a second schedule fire
  const { data: have } = await sb.from("reading_runs").select("id,status,trigger,progress").eq("site_id", site.id).eq("reading_date", q.date).in("status", ["ok", "running"]);
  const plan = ingestPlan(have || [], CITYMIND);
  if (plan.action === "existing" && !q.dry_run) return { existing: true, run_id: plan.run_id };
  const fillId: string | null = plan.action === "fill" && !q.dry_run ? plan.run_id : null;   // a manual `dispatch` row: fill it, never a 2nd run
  let rows = q.rows, raw: { bytes: Uint8Array; text: string } | null = null, parseFail: string | null = null;
  if (q.csv_b64) {
    try { raw = decodeRaw(q.csv_b64); } catch { throw new Fail(400, { error: "bad csv" }); }
    try { rows = parseCityMind(raw.text, q.date); } catch (e) { parseFail = e instanceof CityMindError ? e.code : "CHANGED"; }
  }
  const failCode = q.failed ? q.error_code : parseFail;
  if (failCode) {
    if (q.dry_run) return { dry_run: true, failed: true, error: failCode };
    const error = failText(failCode);
    // a manual pull always reports back; a scheduled one only once the date failed for a whole day (once per date)
    let alert = !!fillId;
    if (!alert && cronAlertDue(q.date)) {
      const { data: sent } = await sb.from("reading_runs").select("id").eq("site_id", site.id).eq("reading_date", q.date).eq("progress->>alerted", "true").limit(1);
      alert = !sent?.length;
    }
    const failRow = { status: "failed", progress: { [CITYMIND]: { state: "failed", error }, ...(alert && !fillId ? { alerted: true } : {}) }, error: error.message, finished_at: new Date().toISOString() };
    const ins = fillId
      ? await sb.from("reading_runs").update(failRow).eq("id", fillId).select("id").single()
      : await sb.from("reading_runs").insert({ site_id: site.id, reading_date: q.date, trigger: "cron", started_by: "GitHub", ...failRow }).select("id").single();
    if (ins.error) throw new Fail(500, { error: "could not save run" });
    if (raw) await storeRaw(site, ins.data, q.date, raw.bytes);   // a CHANGED export is kept: it is what to look at
    if (alert) await notifyDone(ins.data.id);
    return { run_id: ins.data.id, status: "failed", error: failCode };
  }
  if (q.dry_run) {
    const built = await cmBuild(site, q.date, rows);
    return { dry_run: true, rows: rows.length, ...built.counts, replacements: built.replacements.length };
  }
  const okRow = { progress: { [CITYMIND]: { state: "ok", count: rows.length } }, raw: { [CITYMIND]: rows } };
  const ins = fillId
    ? await sb.from("reading_runs").update(okRow).eq("id", fillId).select("id,site_id,reading_date").single()
    : await sb.from("reading_runs").insert({ site_id: site.id, reading_date: q.date, trigger: "cron", started_by: "GitHub", ...okRow }).select("id,site_id,reading_date").single();
  if (ins.error) {
    if (ins.error.code === "23505") return { existing: true };
    throw new Fail(500, { error: "could not save run" });
  }
  const run = ins.data as any;
  if (raw) await storeRaw(site, run, q.date, raw.bytes);
  const built = await stageB(site, run, rows);
  await notifyDone(run.id);
  return { run_id: run.id, rows: rows.length, ...(built ? built.counts : { failed: true }) };
}

/** USER mode `dispatch`: a 'running' row now (the UI tracks it at once) + the GitHub workflow_dispatch; ingest fills the row. */
async function dispatch(body: any, name: string) {
  const site = await getSite({ kibbutz: body.kibbutz });
  const date = body.date;
  const { data: runs } = typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? await sb.from("reading_runs").select("id,status,trigger,progress,started_at").eq("site_id", site.id).eq("reading_date", date).in("status", ["ok", "running"])
    : { data: [] };
  await sweepStale(runs || []);                                  // a dead manual row must not block a retry
  const plan = planDispatch({ site, date, runs: runs || [] });
  if (plan.action === "reject") throw new Fail(plan.status!, { error: plan.error, message: plan.message });
  if (plan.action === "existing") return { run_id: plan.run_id, existing: true };
  const token = env("GH_ACTIONS_TOKEN") || env("GH_TOKEN");   // a dedicated Actions:write token on the ops repo wins; GH_TOKEN serves the tasks repo
  if (!token) throw new Fail(500, { error: "GH_NOT_SET", message: "חיבור GitHub לא מוגדר — לפנות לעידן" });
  const ins = await sb.from("reading_runs").insert({
    site_id: site.id, reading_date: date, trigger: "manual", started_by: name, progress: { [CITYMIND]: { state: "pending" } },
  }).select("id").single();
  if (ins.error) {
    if (ins.error.code === "23505") {                            // lost a race with another tap → theirs
      const { data: again } = await sb.from("reading_runs").select("id").eq("site_id", site.id).eq("reading_date", date).eq("status", "running").maybeSingle();
      if (again) return { run_id: again.id as string, existing: true };
    }
    throw new Fail(500, { error: "could not start run" });
  }
  const run_id = ins.data.id as string;
  let status = 0;
  try {
    const req = dispatchRequest(env("GH_ACTIONS_REPO") || DEFAULT_ACTIONS_REPO, site.kibbutz, date);
    const r = await fetchT(req.url, {
      method: "POST",
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json", "User-Agent": "sigmatec-readings" },
      body: JSON.stringify(req.body),
    }, 20000);
    status = r.status;
    await r.body?.cancel();
  } catch { status = 0; }                                         // a network error is never logged (it can echo the URL)
  if (status !== 204) {
    const m = mapDispatchError(status);
    console.error("dispatch github status", status);
    await sb.from("reading_runs").update({
      status: "failed", error: m.message, progress: { [CITYMIND]: { state: "failed", error: { code: "DISPATCH", message: m.message } } }, finished_at: new Date().toISOString(),
    }).eq("id", run_id);
    throw new Fail(m.status, { error: m.error, message: m.message });
  }
  return { run_id, existing: false };
}

/** Fail the running rows that outlived their window (manual CityMind: 25 min; others: STUCK_MS). */
async function sweepStale(rows: any[]) {
  for (const r of rows) {
    const msg = staleText(r);
    if (!msg) continue;
    await sb.from("reading_runs").update({ status: "failed", error: msg, finished_at: new Date().toISOString() }).eq("id", r.id).eq("status", "running");
    r.status = "failed";
    await notifyDone(r.id);
  }
}

async function storeRaw(site: any, run: any, date: string, bytes: Uint8Array) {
  const path = rawPath(site.id, date);
  const { error } = await sb.storage.from("readings").upload(path, bytes, { contentType: "text/csv; charset=windows-1255", upsert: true });
  if (error) { console.error("raw store failed"); return; }
  await sb.from("reading_runs").update({ raw_file: path }).eq("id", run.id);
}

async function cmBuild(site: any, date: string, rows: any[]) {
  const history = await loadHistory(site.id, date);
  const prev = await sb.from("reading_runs").select("rows:raw->" + CITYMIND).eq("site_id", site.id).lt("reading_date", date)
    .eq("status", "ok").order("reading_date", { ascending: false }).limit(1).maybeSingle();
  return buildWater({ day: date, rows, history: history as any, rules: site.rules || {}, prevIds: idMap((prev.data as any)?.rows) });
}

/** Stage B: rows → checks → files + reading_values. Resets the EMS check (a rebuild must be checked again). */
async function stageB(site: any, run: any, rows: any[]) {
  try {
    const built = await cmBuild(site, run.reading_date, rows);
    await publishFiles(run, site, built, {
      status: "ok", finished_at: new Date().toISOString(), error: null, ems_checked: false, ems_checked_by: null, ems_checked_at: null,
    }, { upload: built.upload, uploadMeta: built.uploadMeta, all: built.all, exceptions: built.exceptions, replacements: built.replacements, seq: built.seq });
    await saveValues(site, run, built);
    return built;
  } catch (e) {
    console.error("ingest build failed", (e as Error)?.message);
    await sb.from("reading_runs").update({ status: "failed", error: "שגיאה בבניית הקבצים", finished_at: new Date().toISOString() }).eq("id", run.id);
    return null;
  }
}

/** `rebuild`: stage B again from the stored raw export — no CityMind login. */
async function rebuild(run_id: string) {
  const run = await getRun(run_id, "id,site_id,reading_date,raw_file,status");
  if (run.status === "running") throw new Fail(409, { error: "RUNNING", message: "הריצה עדיין פעילה" });
  const site = (await sb.from("reading_sites").select("*").eq("id", run.site_id).single()).data as any;
  if (!isCityMind(site) || !run.raw_file) throw new Fail(409, { error: "NO_RAW", message: "אין קובץ גולמי לריצה הזו" });
  const { data, error } = await sb.storage.from("readings").download(run.raw_file);
  if (error || !data) throw new Fail(500, { error: "NO_RAW", message: "הקובץ הגולמי לא נמצא" });
  let rows: any[];
  try { rows = parseCityMind(new TextDecoder("windows-1255").decode(new Uint8Array(await data.arrayBuffer())), run.reading_date); }
  catch (e) {
    const err = failText(e instanceof CityMindError ? e.code : "CHANGED");
    await sb.from("reading_runs").update({ status: "failed", error: err.message, progress: { [CITYMIND]: { state: "failed", error: err } } }).eq("id", run.id);
    return { status: "failed", error: err.code };
  }
  await sb.from("reading_runs").update({ raw: { [CITYMIND]: rows }, progress: { [CITYMIND]: { state: "ok", count: rows.length } } }).eq("id", run.id);
  const built = await stageB(site, run, rows);
  return built ? { rows: rows.length, ...built.counts } : { status: "failed" };
}

// ───────────────────────── cron maintenance ─────────────────────────
async function maintenance(now: Date) {
  const cut = new Date(now.getTime() - STUCK_MS).toISOString();
  const { data: stuck } = await sb.from("reading_runs").select("id,status,started_at,progress").eq("status", "running").lt("started_at", cut);
  let stuckN = 0;
  for (const r of stuck || []) {
    const msg = staleText(r, now.getTime());            // a manual CityMind row waits for a GitHub runner: 25 min, not 10
    if (!msg) continue;
    stuckN++;
    await sb.from("reading_runs").update({ status: "failed", error: msg, finished_at: now.toISOString() }).eq("id", r.id).eq("status", "running");
    await notifyDone(r.id);
  }
  const { data: sites } = await sb.from("reading_sites").select("id,retention_days");
  let deleted = 0;
  for (const s of sites || []) {
    // by when the run was PULLED (started_at), so a manual pull of an old date is kept like any other (עידן 19.11)
    const keepFrom = new Date(now.getTime() - (s.retention_days || 35) * 86400000).toISOString();
    const { data: rows } = await sb.from("reading_runs").select("id,reading_date,started_at,readings_file,exceptions_file,raw_file")
      .eq("site_id", s.id).lt("started_at", keepFrom);
    // month-end days are what the monthly closing needs: kept MONTH_END_KEEP_DAYS from the pull (עידן 6.12)
    const old = (rows || []).filter((r: any) => !keepMonthEnd(r.reading_date, r.started_at, now));
    if (!old.length) continue;
    const files = old.flatMap((r: any) => [r.readings_file, r.exceptions_file, r.raw_file]).filter(Boolean);
    if (files.length) await sb.storage.from("readings").remove(files);
    await sb.from("reading_runs").delete().in("id", old.map((r: any) => r.id));
    deleted += old.length;
  }
  await sb.from("reading_values").delete().lt("reading_date", valuesCutoff(now));
  return { stuck: stuckN, deleted };
}

async function cron() {
  const now = new Date();
  const maint = await maintenance(now);
  if (!cronWindowOpen(now)) return { ok: true, skipped: "outside 07:00-08:45 Israel", ...maint };
  const y = israelYesterday(now);
  const { data: sites } = await sb.from("reading_sites").select("*").eq("active", true);
  const acted: Record<string, string> = {};
  for (const site of sites || []) {
    if (isCityMind(site)) continue;   // fed by the GitHub runner (ingest), never pulled from here
    const { data: runs } = await sb.from("reading_runs").select("id,trigger,status,attempt,started_at").eq("site_id", site.id).eq("reading_date", y);
    let d = cronDecision(runs || []);
    // the first run of the day starts at a different minute every day (07:00 + 0–25 min, fixed per site+date)
    if (d.action === "run" && !cronFirstRunDue(now, y, site.id)) d = { action: "none" } as any;
    try {
      if (d.action === "run") await startRun(site, y, "cron", null);
      else if (d.action === "retry") await restart(d.run.id, null, true);
      else {
        const { data: recent } = await sb.from("reading_runs").select("id,reading_date,trigger,status,started_at")
          .eq("site_id", site.id).gte("reading_date", addDaysIso(y, -BACKFILL_DAYS));
        const b = backfillRun(recent || [], y, now);
        if (b) { await restart(b.id, null, true); d = { action: "backfill " + b.reading_date } as any; }
      }
    } catch (e) { console.error("cron action failed", site.kibbutz, (e as any)?.payload?.error || (e as Error).message); }
    acted[site.kibbutz] = d.action;
  }
  return { ok: true, date: y, acted, ...maint };
}

// ───────────────────────── Phase 0 probe (counts only, no credentials) ─────────────────────────
async function probe(body: any, J: (b: unknown, s?: number) => Response) {
  const date = String(body.date || "2026-09-28");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return J({ error: "bad date" }, 400);
  const site = (await sb.from("reading_sites").select("*").eq("kibbutz", "חולדה").maybeSingle()).data as any;
  const sources = site ? await getSources(site.id) : [];
  const out: Record<string, any> = { date, sources: {} };
  await Promise.all(sources.map(async (s) => {
    const t = Date.now();
    try {
      const rows = await pullSource(s, date);
      out.sources[s.name] = { count: rows.length, ms: Date.now() - t, ...(body.raw === true ? { rows } : {}) };
    } catch (e) { out.sources[s.name] = { error: errOf(e), ms: Date.now() - t }; }
  }));
  return J(out);
}

// ───────────────────────── HTTP ─────────────────────────
Deno.serve(async (req) => {
  const reqOrigin = req.headers.get("origin") || "";
  const APP = appOrigin();
  const ORIGIN = (reqOrigin === APP || /^https:\/\/([a-z0-9-]+\.)?githack\.com$/.test(reqOrigin) || /^http:\/\/localhost(:\d+)?$/.test(reqOrigin)) ? reqOrigin : APP;
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: { ...cors(ORIGIN), "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-cron-key" } });
  }
  if (req.method !== "POST") return json({ error: "POST only" }, 405, ORIGIN);
  const J = (b: unknown, s = 200) => json(b, s, ORIGIN);

  // ---- ingest: its own key, nothing else ----
  const ingestKey = req.headers.get("x-ingest-key");
  if (ingestKey !== null) {
    const ingestSecret = Deno.env.get("READINGS_INGEST_KEY") || "";
    if (!keyMatches(ingestKey, ingestSecret)) return J({ error: "unauthorized" }, 401);
    if (Number(req.headers.get("content-length") || 0) > INGEST_MAX_BYTES) return J({ error: "payload too large" }, 413);
    const text = await req.text();
    const bytes = new TextEncoder().encode(text).length;
    let raw: any = null;
    try { raw = JSON.parse(text); } catch { /* */ }
    if (raw?.mode === "ingestSites") {
      // the GitHub matrix: which kibbutzim to pull and the NAMES of their secrets (never a value)
      const { data } = await sb.from("reading_sites").select("kibbutz,active,rules").eq("active", true);
      return J({ sites: ingestMatrix(data || []) });
    }
    if (raw?.mode !== "ingest") return J({ error: "forbidden" }, 403);
    const v: any = validateIngest(raw, bytes);
    if (!v.ok) return J({ error: v.error, ...(v.index !== undefined ? { index: v.index, field: v.field, reason: v.reason } : {}) }, v.status);
    const bad = badRunDate(v.req.date);
    if (bad) return J({ error: "BAD_DATE" }, 400);
    try { return J(await ingest(v.req)); } catch (e) {
      if (e instanceof Fail) return J(e.payload, e.status);
      console.error("ingest", (e as Error)?.message);
      return J({ error: "SERVER" }, 500);
    }
  }

  // ---- auth ----
  const secret = Deno.env.get("CRON_SECRET");
  const cronKey = req.headers.get("x-cron-key");
  const byCron = !!cronKey && !!secret && timingSafeEqual(cronKey, secret);
  let name: string | null = null;
  if (!byCron) {
    const jwtSecret = Deno.env.get("JWT_SECRET") || Deno.env.get("EMS_BRIDGE_SECRET") || "";
    const bearer = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (!jwtSecret || !bearer) return J({ error: "unauthorized" }, 401);
    try {
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(jwtSecret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
      const p = await verify(bearer, key) as Record<string, unknown>;
      if (p.iss !== "ems-bridge") return J({ error: "unauthorized" }, 401);
      if (!canUseReadings(p)) return J({ error: "forbidden" }, 403);
      name = String(p.name).trim();
    } catch { return J({ error: "unauthorized" }, 401); }
  }

  let body: any = {};
  try { body = await req.json(); } catch { /* */ }
  const mode = String(body.mode || "");
  const cronOnly = () => { if (!byCron) throw new Fail(403, { error: "forbidden" }); };
  const userOnly = () => { if (!name) throw new Fail(403, { error: "forbidden" }); };

  try {
    switch (mode) {
      case "run": {
        const bad = badRunDate(body.date);
        if (bad) return J({ error: "BAD_DATE", message: bad }, 400);
        const site = await getSite(body);
        if (isCityMind(site)) return J({ error: "NO_MANUAL", message: "האתר הזה נמשך אוטומטית כל בוקר — אין משיכה ידנית" }, 400);
        const r = await startRun(site, body.date, byCron ? "cron" : "manual", name);
        return J({ run_id: r.run_id, existing: r.existing });
      }
      case "dispatch": {
        userOnly();
        return J(await dispatch(body, name!));
      }
      case "source": {
        cronOnly();
        if (!UUID.test(String(body.run_id)) || !UUID.test(String(body.source_id))) return J({ error: "bad ids" }, 400);
        EdgeRuntime.waitUntil(runSource(body.run_id, body.source_id).catch((e) => console.error("runSource", (e as Error)?.message)));
        return J({ accepted: true }, 202);
      }
      case "build": {
        cronOnly();
        await getRun(body.run_id, "id");
        EdgeRuntime.waitUntil(buildFor(body.run_id));
        return J({ accepted: true }, 202);
      }
      case "emsCheck": {
        userOnly();
        return J(await emsCheck(body.run_id, String(body.ems_token || ""), name!));
      }
      case "rebuild": {
        userOnly();
        return J(await rebuild(body.run_id));
      }
      case "sign": {
        const run = await getRun(body.run_id, "id,site_id,reading_date,readings_file,exceptions_file,raw_file,ems_checked");
        const kind = (["exceptions", "readings", "raw"].includes(body.kind) ? body.kind : null) as "exceptions" | "readings" | "raw" | null;
        if (!kind) return J({ error: "bad kind" }, 400);
        if (kind === "raw") {
          // stage A, as downloaded from CityMind — viewable on its own (no EMS check: it is the input, not the upload file)
          if (!run.raw_file) return J({ error: "NO_FILE", message: "אין קובץ גולמי לריצה הזו" }, 404);
          const site = (await sb.from("reading_sites").select("kibbutz").eq("id", run.site_id).single()).data as any;
          const { data, error } = await sb.storage.from("readings").createSignedUrl(run.raw_file, 3600, { download: `${run.reading_date} — ${site.kibbutz} CityMind גולמי.csv` });
          if (error || !data) return J({ error: "SIGN_FAILED", message: "לא ניתן להוריד את הקובץ" }, 500);
          return J({ url: data.signedUrl });
        }
        const path = kind === "readings" ? run.readings_file : run.exceptions_file;
        if (!path) return J({ error: "NO_FILE", message: "אין קובץ לריצה הזו" }, 404);
        const site = (await sb.from("reading_sites").select("kibbutz,rules").eq("id", run.site_id).single()).data as any;
        // עין המפרץ: the files are downloadable only after the run was checked against the system
        if (isCityMind(site) && !run.ems_checked) return J({ error: "NOT_CHECKED", message: "הקבצים זמינים להורדה רק אחרי בדיקה מול EMS" }, 409);
        const { data, error } = await sb.storage.from("readings").createSignedUrl(path, 3600, { download: fileNames(run.reading_date, site.kibbutz)[kind] });
        if (error || !data) return J({ error: "SIGN_FAILED", message: "לא ניתן להוריד את הקובץ" }, 500);
        return J({ url: data.signedUrl });
      }
      case "retrySource": {
        if (!UUID.test(String(body.source_id))) return J({ error: "bad source_id" }, 400);
        return J(await restart(body.run_id, [body.source_id], false));
      }
      case "markUploaded": {
        userOnly();
        await getRun(body.run_id, "id");
        const up = body.uploaded === true;
        await sb.from("reading_runs").update(up
          ? { uploaded: true, uploaded_by: name, uploaded_at: new Date().toISOString(), uploaded_source: "manual" }
          : { uploaded: false, uploaded_by: null, uploaded_at: null, uploaded_source: null }).eq("id", body.run_id);
        return J({ ok: true });
      }
      case "emsSync": {
        userOnly();
        return J(await emsSync(await getSite(body), String(body.ems_token || "")));
      }
      case "seen": {
        userOnly();
        const run = await getRun(body.run_id, "id,seen_by");
        const seen: string[] = run.seen_by || [];
        if (!seen.includes(name!)) await sb.from("reading_runs").update({ seen_by: [...seen, name] }).eq("id", run.id);
        return J({ ok: true });
      }
      case "cron": {
        cronOnly();
        return J(await cron());
      }
      case "probe":
        return await probe(body, J);
      default:
        return J({ error: "unknown mode" }, 400);
    }
  } catch (e) {
    if (e instanceof Fail) return J(e.payload, e.status);
    console.error("readings-fetch", mode, (e as Error)?.message);
    return J({ error: "SERVER", message: "שגיאה בשרת" }, 500);
  }
});
