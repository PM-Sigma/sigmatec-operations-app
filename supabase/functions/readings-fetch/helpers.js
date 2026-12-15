// readings-fetch/helpers.js - PURE, dependency-free decisions for index.ts (Node tests + Deno import the same file).
// Everything time-related is Asia/Jerusalem: Deno runs in UTC.

export const STUCK_MS = 10 * 60 * 1000;
export const CRON_FROM_MIN = 7 * 60;          // 07:00 Israel
export const CRON_TO_MIN = 8 * 60 + 45;       // 08:45 Israel (exclusive)
export const CRON_MAX_ATTEMPT = 4;
export const CRON_RETRY_GAP_MS = 30 * 60 * 1000;
export const VALUES_RETENTION_DAYS = 400;
export const EMS_SYNC_RATIO = 0.9;

/** {date:'YYYY-MM-DD', hh, mm, minutes} of `now` in Asia/Jerusalem. */
export function israelNow(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).reduce((a, x) => (a[x.type] = x.value, a), {});
  const hh = +p.hour, mm = +p.minute;
  return { date: `${p.year}-${p.month}-${p.day}`, hh, mm, minutes: hh * 60 + mm };
}

export function addDaysIso(iso, n) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
}
export const israelYesterday = (now = new Date()) => addDaysIso(israelNow(now).date, -1);

/** A failed SCHEDULED CityMind pull alerts only after the date was retried for a whole day (עידן 2.11): the day is
 *  pulled on D+1 and again on D+2 — only a failure on D+2 or later (still no ok run) may alert, once per date. */
export const cronAlertDue = (date, now = new Date()) => date <= addDaysIso(israelNow(now).date, -2);

/** A run date must be a real YYYY-MM-DD strictly before today (Israel). Returns null if fine, else a Hebrew error. */
export function badRunDate(date, now = new Date()) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || addDaysIso(date, 0) !== date) return 'תאריך לא תקין';
  if (date >= israelNow(now).date) return 'אפשר למשוך רק תאריך שעבר (עד אתמול)';
  return null;
}

/** How far past 07:00 Israel a site's first daily run starts: 0–25 min, fixed per (site, date), different every day
 *  (עידן 12.10: "not the same minute every day"). pg_cron pings every 5 min, so the run starts within 5 min of it. */
export const CRON_SPREAD_MIN = 25;
export function cronStartOffset(date, siteId) {
  let h = 2166136261;                         // FNV-1a over "<siteId>|<date>"
  for (const c of String(siteId) + '|' + String(date)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h % (CRON_SPREAD_MIN + 1);
}
/** A site's FIRST run of the day is due once Israel time passes 07:00 + its offset (retries keep their 30-min gap). */
export function cronFirstRunDue(now, date, siteId) {
  return israelNow(now).minutes >= CRON_FROM_MIN + cronStartOffset(date, siteId);
}

/** The cron acts only 07:00 <= Israel time < 08:45. */
export function cronWindowOpen(now = new Date()) {
  const m = israelNow(now).minutes;
  return m >= CRON_FROM_MIN && m < CRON_TO_MIN;
}

/** Runs older than these dates (by reading_date) are deleted. */
export const MONTH_END_KEEP_DAYS = 400;
/** A run of the LAST day of a month is kept MONTH_END_KEEP_DAYS from its pull (monthly closing reads month-ends). */
export const keepMonthEnd = (date, startedAt, now = new Date()) =>
  addDaysIso(String(date).slice(0, 10), 1).endsWith('-01') && Date.parse(startedAt) > now.getTime() - MONTH_END_KEEP_DAYS * 86400000;
export const retentionCutoff = (now = new Date(), days = 35) => addDaysIso(israelNow(now).date, -days);
export const valuesCutoff = (now = new Date()) => retentionCutoff(now, VALUES_RETENTION_DAYS);

/** `running` rows of one (site,date): {existing: youngest non-stuck run | null, stale: [ids of stuck ones]}. */
export function dedupeDecision(runningRuns, nowMs = Date.now()) {
  let existing = null; const stale = [];
  for (const r of runningRuns || []) {
    const age = nowMs - Date.parse(r.started_at);
    if (age > STUCK_MS) stale.push(r.id);
    else if (!existing || Date.parse(r.started_at) > Date.parse(existing.started_at)) existing = r;
  }
  return { existing, stale };
}

/** Hebrew file names for download + ASCII storage keys (Hebrew keys are avoided on purpose). */
export function fileNames(date, kibbutz) {
  return {
    readings: `${date} — ${kibbutz} קריאות להעלאה.xlsx`,
    exceptions: `${date} — ${kibbutz} חריגות.xlsx`,
  };
}
export function storagePaths(siteId, date, runId) {
  const base = `${siteId}/${date}/${runId}`;
  return { readings: `${base}/readings.xlsx`, exceptions: `${base}/exceptions.xlsx` };
}

/** >= 90% of the run's uploaded serials have an EMS last-reading date >= the run's date. */
export function emsSyncDecision(serials, lastDates, runDate, ratio = EMS_SYNC_RATIO) {
  if (!serials || !serials.length) return false;
  let n = 0;
  for (const s of serials) { const d = lastDates[s]; if (d && String(d).slice(0, 10) >= runDate) n++; }
  return n / serials.length >= ratio;
}

export const ERR_TEXT = {
  AUTH: 'שם משתמש או סיסמה שגויים באתר',
  DOWN: 'האתר לא זמין',
  CHANGED: 'מבנה האתר השתנה',
  QUOTA: 'נגמרה מכסת שירות הדפדפן (Browserless)',
  STALE: 'האתר לא החזיר נתונים עדכניים',
};
export const errText = (code) => ERR_TEXT[code] || ERR_TEXT.DOWN;

/** All sources finished (mirrors the SQL RPC readings_source_done). */
export const allSourcesDone = (progress, names) =>
  names.length > 0 && names.every((n) => progress && progress[n] && (progress[n].state === 'ok' || progress[n].state === 'failed'));

/** ok | partial | failed from the per-source progress. */
export function runStatus(progress, names) {
  const ok = names.filter((n) => progress[n] && progress[n].state === 'ok').length;
  return ok === names.length ? 'ok' : ok === 0 ? 'failed' : 'partial';
}

/**
 * What the cron does for ONE site. runsForDate = all runs of yesterday (any trigger).
 * -> {action:'run'} | {action:'retry', run} | {action:'none'}
 */
export function cronDecision(runsForDate, nowMs = Date.now()) {
  if (!runsForDate || !runsForDate.length) return { action: 'run' };
  const cronRuns = runsForDate.filter((r) => r.trigger === 'cron')
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  const last = cronRuns[0];
  if (last && (last.status === 'partial' || last.status === 'failed') && (last.attempt || 1) < CRON_MAX_ATTEMPT &&
      nowMs - Date.parse(last.started_at) >= CRON_RETRY_GAP_MS &&
      !runsForDate.some((r) => r.status === 'ok' || r.status === 'running')) return { action: 'retry', run: last };
  return { action: 'none' };
}

/**
 * Why SpeedNet did not return the page we asked for. Its Magic server answers HTTP 200 with a
 * "Magic eDeveloper ... Broker not responding (-105)" page when it is down (seen 15.12.26).
 */
export const snPageError = (html) => /Invalid User ID/.test(html || '') ? 'AUTH'
  : /Magic (eDeveloper )?partitioning|Broker not responding/i.test(html || '') ? 'DOWN' : 'CHANGED';

/**
 * An older day the morning retries never completed (the site was down all morning), or null.
 * runs = the site's recent runs. Only once yesterday is ok (= the sites are up), one at a time,
 * once a day per date, newest first. restart() re-pulls just the sources that failed.
 */
export const BACKFILL_DAYS = 30;
export function backfillRun(runs, yesterday, now = new Date()) {
  if (!runs.some((r) => r.reading_date === yesterday && r.status === 'ok') || runs.some((r) => r.status === 'running')) return null;
  const done = new Set(runs.filter((r) => r.status === 'ok').map((r) => r.reading_date));
  const today = israelNow(now).date;
  return runs.filter((r) => r.trigger === 'cron' && !done.has(r.reading_date) && israelNow(new Date(r.started_at)).date < today)
    .sort((a, b) => b.reading_date.localeCompare(a.reading_date))[0] || null;
}

const dm = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);

/**
 * The push for a finished run. run = {trigger,status,kibbutz,reading_date,started_by,progress,n_ok}.
 * -> null (send nothing) | {to:'starter'|'all', title, body}
 */
export function readingsPush(run) {
  const ok = run.status === 'ok';
  if (run.trigger === 'cron' && ok) return null;
  const d = dm(run.reading_date);
  const failed = Object.entries(run.progress || {}).filter(([, v]) => v && v.state !== 'ok')
    .map(([k, v]) => k + (v.error && v.error.message ? ': ' + v.error.message : ''));
  let title, body;
  if (ok) { title = `הקבצים של ${run.kibbutz} ל-${d} מוכנים`; body = `${run.n_ok ?? 0} קריאות מוכנות להעלאה`; }
  else if (run.status === 'partial') { title = `משיכת הקריאות של ${run.kibbutz} ל-${d} הושלמה חלקית`; body = failed.join(' · ') || 'חלק מהמקורות נכשלו'; }
  else { title = `משיכת הקריאות של ${run.kibbutz} ל-${d} נכשלה`; body = failed.join(' · ') || 'כל המקורות נכשלו'; }
  return { to: run.trigger === 'cron' ? 'all' : 'starter', title, body };
}
