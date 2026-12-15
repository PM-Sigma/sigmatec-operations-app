// test-readings-fetch-modes.mjs - the pure decisions behind readings-fetch modes (helpers.js) + logic.js glue.
//   node test-readings-fetch-modes.mjs
import assert from 'node:assert';
import {
  israelNow, israelYesterday, addDaysIso, cronAlertDue, keepMonthEnd, badRunDate, cronWindowOpen, retentionCutoff, valuesCutoff, dedupeDecision,
  fileNames, storagePaths, emsSyncDecision, errText, ERR_TEXT, allSourcesDone, runStatus, cronDecision, readingsPush, snPageError, backfillRun,
} from './supabase/functions/readings-fetch/helpers.js';
import { buildRun, applyEmsValidation } from './supabase/functions/readings-fetch/logic.js';
import { canUseReadings } from './supabase/functions/_shared/readingsRoster.js';

let n = 0;
const t = (name, f) => { f(); n++; };
const at = (iso) => new Date(iso);

t('israelNow: IDT (UTC+3) and IST (UTC+2)', () => {
  assert.deepStrictEqual(israelNow(at('2026-09-29T04:00:00Z')), { date: '2026-09-29', hh: 7, mm: 0, minutes: 420 });
  assert.deepStrictEqual(israelNow(at('2026-12-15T05:30:00Z')), { date: '2026-12-15', hh: 7, mm: 30, minutes: 450 });
  assert.strictEqual(israelNow(at('2026-09-29T21:30:00Z')).date, '2026-09-30');
  assert.strictEqual(israelNow(at('2026-09-29T21:00:00Z')).hh, 0);
});
t('israelYesterday / addDaysIso across month and year', () => {
  assert.strictEqual(israelYesterday(at('2026-10-01T05:00:00Z')), '2026-09-30');
  assert.strictEqual(israelYesterday(at('2027-01-01T05:00:00Z')), '2026-12-31');
  assert.strictEqual(addDaysIso('2026-03-01', -1), '2026-02-28');
});
t('badRunDate: format, real date, strictly before today (Israel)', () => {
  const now = at('2026-09-29T10:00:00Z');
  assert.strictEqual(badRunDate('2026-09-28', now), null);
  assert.strictEqual(badRunDate('2020-01-01', now), null);
  assert.ok(badRunDate('2026-09-29', now));
  assert.ok(badRunDate('2026-09-30', now));
  assert.ok(badRunDate('2026-02-30', now));
  assert.ok(badRunDate('28/09/2026', now));
  assert.ok(badRunDate(undefined, now));
  // 22:00Z on the 28th is already 01:00 on the 29th in Israel
  assert.ok(badRunDate('2026-09-29', at('2026-09-28T22:00:00Z')));
  assert.strictEqual(badRunDate('2026-09-28', at('2026-09-28T22:00:00Z')), null);
});
t('cronWindowOpen: 07:00 <= t < 08:45 Israel, both offsets', () => {
  assert.strictEqual(cronWindowOpen(at('2026-09-29T03:59:00Z')), false);
  assert.strictEqual(cronWindowOpen(at('2026-09-29T04:00:00Z')), true);
  assert.strictEqual(cronWindowOpen(at('2026-09-29T05:44:00Z')), true);
  assert.strictEqual(cronWindowOpen(at('2026-09-29T05:45:00Z')), false);
  assert.strictEqual(cronWindowOpen(at('2026-12-15T04:59:00Z')), false);
  assert.strictEqual(cronWindowOpen(at('2026-12-15T05:00:00Z')), true);
  assert.strictEqual(cronWindowOpen(at('2026-12-15T06:44:00Z')), true);
  assert.strictEqual(cronWindowOpen(at('2026-12-15T06:45:00Z')), false);
});
t('retention cut-offs by reading_date', () => {
  const now = at('2026-09-29T05:00:00Z');
  assert.strictEqual(retentionCutoff(now, 35), '2026-08-25');
  assert.strictEqual(retentionCutoff(now), '2026-08-25');
  assert.strictEqual(valuesCutoff(now), addDaysIso('2026-09-29', -400));
});
t('dedupeDecision: young running run is returned, older than 10 min is stale', () => {
  const now = Date.parse('2026-09-29T05:00:00Z');
  const young = { id: 'a', started_at: '2026-09-29T04:55:00Z' };
  const old = { id: 'b', started_at: '2026-09-29T04:40:00Z' };
  assert.deepStrictEqual(dedupeDecision([young], now), { existing: young, stale: [] });
  assert.deepStrictEqual(dedupeDecision([old], now), { existing: null, stale: ['b'] });
  assert.deepStrictEqual(dedupeDecision([old, young], now), { existing: young, stale: ['b'] });
  assert.deepStrictEqual(dedupeDecision([], now), { existing: null, stale: [] });
  assert.deepStrictEqual(dedupeDecision([{ id: 'c', started_at: '2026-09-29T04:50:00Z' }], now).stale, []);
});
t('file names: Hebrew for download, ASCII storage keys', () => {
  assert.deepStrictEqual(fileNames('2026-09-28', 'חולדה'), {
    readings: '2026-09-28 — חולדה קריאות להעלאה.xlsx', exceptions: '2026-09-28 — חולדה חריגות.xlsx',
  });
  const p = storagePaths('site-1', '2026-09-28', 'run-9');
  assert.deepStrictEqual(p, { readings: 'site-1/2026-09-28/run-9/readings.xlsx', exceptions: 'site-1/2026-09-28/run-9/exceptions.xlsx' });
  assert.ok(/^[\x20-\x7e]+$/.test(p.readings + p.exceptions));
});
t('emsSyncDecision: >= 90% of serials have lastReadingDate >= run date', () => {
  const serials = Array.from({ length: 10 }, (_, i) => 'S' + i);
  const last = (k) => Object.fromEntries(serials.map((s, i) => [s, i < k ? '2026-09-28T00:00:00.000Z' : '2026-09-20']));
  assert.strictEqual(emsSyncDecision(serials, last(9), '2026-09-28'), true);
  assert.strictEqual(emsSyncDecision(serials, last(8), '2026-09-28'), false);
  assert.strictEqual(emsSyncDecision(serials, last(10), '2026-09-28'), true);
  assert.strictEqual(emsSyncDecision(serials, { ...last(10), S0: null }, '2026-09-28'), true);
  assert.strictEqual(emsSyncDecision(serials, {}, '2026-09-28'), false);
  assert.strictEqual(emsSyncDecision([], last(10), '2026-09-28'), false);
  assert.strictEqual(emsSyncDecision(serials, last(10), '2026-09-27'), true);
});
t('error codes map to the Hebrew UI messages', () => {
  assert.strictEqual(errText('AUTH'), 'שם משתמש או סיסמה שגויים באתר');
  assert.strictEqual(errText('DOWN'), 'האתר לא זמין');
  assert.strictEqual(errText('CHANGED'), 'מבנה האתר השתנה');
  assert.strictEqual(errText('QUOTA'), 'נגמרה מכסת שירות הדפדפן (Browserless)');
  assert.strictEqual(errText('STALE'), 'האתר לא החזיר נתונים עדכניים');
  assert.strictEqual(errText('???'), ERR_TEXT.DOWN);
});
t('allSourcesDone / runStatus', () => {
  const names = ['A', 'B'];
  assert.strictEqual(allSourcesDone({ A: { state: 'ok' }, B: { state: 'running' } }, names), false);
  assert.strictEqual(allSourcesDone({ A: { state: 'ok' } }, names), false);
  assert.strictEqual(allSourcesDone({ A: { state: 'ok' }, B: { state: 'failed' } }, names), true);
  assert.strictEqual(allSourcesDone({}, []), false);
  assert.strictEqual(runStatus({ A: { state: 'ok' }, B: { state: 'ok' } }, names), 'ok');
  assert.strictEqual(runStatus({ A: { state: 'ok' }, B: { state: 'failed' } }, names), 'partial');
  assert.strictEqual(runStatus({ A: { state: 'failed' }, B: { state: 'failed' } }, names), 'failed');
});
t('cronDecision: run / retry (attempt < 4, >= 30 min) / none', () => {
  const now = Date.parse('2026-09-29T05:00:00Z');
  const run = (o) => ({ trigger: 'cron', status: 'partial', attempt: 1, started_at: '2026-09-29T04:00:00Z', ...o });
  assert.deepStrictEqual(cronDecision([], now), { action: 'run' });
  assert.strictEqual(cronDecision([run({})], now).action, 'retry');
  assert.strictEqual(cronDecision([run({ status: 'failed', attempt: 3 })], now).action, 'retry');
  assert.strictEqual(cronDecision([run({ attempt: 4 })], now).action, 'none');
  assert.strictEqual(cronDecision([run({ started_at: '2026-09-29T04:31:00Z' })], now).action, 'none');
  assert.strictEqual(cronDecision([run({ started_at: '2026-09-29T04:30:00Z' })], now).action, 'retry');
  assert.strictEqual(cronDecision([run({ status: 'ok' })], now).action, 'none');
  assert.strictEqual(cronDecision([run({ status: 'running' })], now).action, 'none');
  const manual = (status) => ({ trigger: 'manual', status, attempt: 1, started_at: '2026-09-29T03:00:00Z' });
  assert.strictEqual(cronDecision([manual('ok')], now).action, 'none');
  assert.strictEqual(cronDecision([manual('partial')], now).action, 'none');
  assert.strictEqual(cronDecision([run({ status: 'failed' }), { ...manual('ok'), started_at: '2026-09-29T04:10:00Z' }], now).action, 'none');
  assert.strictEqual(cronDecision([run({ started_at: '2026-09-29T03:00:00Z' }), run({ started_at: '2026-09-29T04:40:00Z', attempt: 2 })], now).action, 'none');
});
t('snPageError: a Miltel server outage is DOWN, not "site changed"', () => {
  const broker = '<HTML><HEAD><TITLE>Magic partitioning error</TITLE></HEAD><BODY>Magic eDeveloper Partitioning Message Error: "Broker not responding" (-105)</BODY></HTML>'; // real page, 15.12.26
  assert.strictEqual(snPageError(broker), 'DOWN');
  assert.strictEqual(snPageError('<b>Invalid User ID</b>'), 'AUTH');
  assert.strictEqual(snPageError('<html>something new</html>'), 'CHANGED');
  assert.strictEqual(snPageError(undefined), 'CHANGED');
});
t('backfillRun: old incomplete days are retried once a day, only when the source is healthy', () => {
  const now = at('2026-12-16T05:40:00Z'), y = '2026-12-15';
  const r = (id, reading_date, status, o) => ({ id, reading_date, status, trigger: 'cron', started_at: addDaysIso(reading_date, 1) + 'T06:20:00Z', ...o });
  const okY = r('y', y, 'ok', { started_at: '2026-12-16T05:20:00Z' });
  const d14 = r('a', '2026-12-14', 'partial'), d27 = r('b', '2026-11-27', 'failed');
  assert.strictEqual(backfillRun([okY, d27, d14], y, now).id, 'a');                                                   // newest first
  assert.strictEqual(backfillRun([okY, d27, { ...d14, started_at: '2026-12-16T05:30:00Z' }], y, now).id, 'b');          // tried today -> next one
  assert.strictEqual(backfillRun([r('y', y, 'partial'), d14], y, now), null);                                         // site still down
  assert.strictEqual(backfillRun([d14], y, now), null);                                                               // yesterday not pulled yet
  assert.strictEqual(backfillRun([okY, d14, r('c', '2026-12-13', 'running')], y, now), null);                         // one at a time
  assert.strictEqual(backfillRun([okY, d14, r('m', '2026-12-14', 'ok', { trigger: 'manual' })], y, now), null);       // completed by hand
  assert.strictEqual(backfillRun([okY, r('m', '2026-12-14', 'partial', { trigger: 'manual' })], y, now), null);       // manual runs are the user's
});
t('readingsPush: manual to starter, cron to all only on partial/failed', () => {
  const base = { kibbutz: 'חולדה', reading_date: '2026-09-28', started_by: 'עידן', progress: { SpeedNet: { state: 'ok' }, DataSense: { state: 'ok' } }, n_ok: 250 };
  const okManual = readingsPush({ ...base, trigger: 'manual', status: 'ok' });
  assert.strictEqual(okManual.to, 'starter');
  assert.strictEqual(okManual.title, 'הקבצים של חולדה ל-28/09 מוכנים');
  assert.strictEqual(readingsPush({ ...base, trigger: 'cron', status: 'ok' }), null);
  const failProg = { SpeedNet: { state: 'failed', error: { code: 'AUTH', message: 'שם משתמש או סיסמה שגויים באתר' } }, DataSense: { state: 'ok' } };
  const partCron = readingsPush({ ...base, trigger: 'cron', status: 'partial', progress: failProg });
  assert.strictEqual(partCron.to, 'all');
  assert.ok(partCron.title.includes('חלקית') && partCron.body.includes('SpeedNet') && partCron.body.includes('שם משתמש או סיסמה שגויים'));
  const failManual = readingsPush({ ...base, trigger: 'manual', status: 'failed', progress: failProg });
  assert.strictEqual(failManual.to, 'starter');
  assert.ok(failManual.title.includes('נכשלה'));
  assert.strictEqual(canUseReadings({ name: 'עידן' }), true);
});
t('logic glue: a failed source adds no per-meter rows; EMS validation drops a rejected row', () => {
  const mk = (m, ft) => ({ meter: m, when: '28-09-26 00:30', expect: ['f1', 'f2', 'f3'], ft, f1: 1, f2: 1, f3: ft - 2 });
  const run = buildRun({
    day: '2026-09-28',
    sources: [{ name: 'SpeedNet', ok: true, rows: [mk('1', 10), mk('2', 20)] }, { name: 'DataSense', ok: false, error: { message: 'האתר לא זמין' }, rows: [] }],
  });
  assert.strictEqual(run.upload.length, 2);
  assert.strictEqual(run.exceptions.length, 0);
  const res = applyEmsValidation(run, [
    { rowIndex: 0, valid: true, errors: [], warnings: [] },
    { rowIndex: 1, valid: false, errors: ['UPLOAD_READINGS.ERRORS.FT_DECREASED'], warnings: [] },
  ]);
  assert.strictEqual(res.upload.length, 1);
  assert.ok(res.exceptions.some((r) => r[2] === '2' && /ירידה מול הקריאה האחרונה ב-EMS/.test(r[6])));
});
t('cronAlertDue: a scheduled failure alerts only from D+2 (a whole day of retries)', () => {
  const now = at('2026-11-02T08:00:00Z');                      // Israel 2.11
  assert.strictEqual(cronAlertDue('2026-11-01', now), false);  // yesterday: still being retried
  assert.strictEqual(cronAlertDue('2026-10-31', now), true);   // D+2: alert
});
console.log(`OK test-readings-fetch-modes.mjs - ${n} groups`);

// month-end runs survive the 35-day cleanup (6.12)
{
  const now = new Date('2026-12-06T08:00:00Z');
  assert.strictEqual(keepMonthEnd('2026-10-31', '2026-11-01T09:40:00Z', now), true, '31.10 pulled 1.11 is kept');
  assert.strictEqual(keepMonthEnd('2026-02-28', '2026-03-01T09:40:00Z', now), true, 'Feb end');
  assert.strictEqual(keepMonthEnd('2026-10-30', '2026-10-31T09:40:00Z', now), false, 'not a month-end');
  assert.strictEqual(keepMonthEnd('2025-09-30', '2025-10-01T09:00:00Z', now), false, 'older than 400 days');
  console.log('  ok keepMonthEnd');
}
