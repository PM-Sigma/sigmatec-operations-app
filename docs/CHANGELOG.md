# Changelog

All notable changes to the **Sigmatec Operations App**. Format follows
[Keep a Changelog](https://keepachangelog.com/). Newest first.

> **Per-update protocol:** every change adds an entry here (what + why), updates the relevant
> doc file + [backlog.md](backlog.md) state. Full session detail is captured automatically by
> claude-mem (search with the `mem-search` skill).

## 2026-12-16 - Readings: automatic pulls PAUSED (עידן's request; manual pulls stay on)
- pg_cron `readings-7am` (jobid 8) set inactive; repo variable `CITYMIND_ENABLED` = false (gates only the schedule, workflow_dispatch still runs).
- Also paused with the cron: completing missed days (backfill) and the cleanup of old runs.
- Resume: `select cron.alter_job(8, active := true)` + `gh variable set CITYMIND_ENABLED --body true`

## 2026-12-16 - Readings: 100,000 rollover + false spike blocks (edge fn readings-fetch)
- **Rollover:** SpeedNet keeps the leading digit when a 5-digit register passes 99,999 (חולדה 1502807 since 24.11, 1999210 since 30.11), so every
  later reading was blocked as a drop. `unroll` (logic.js) puts 100,000 back and recomputes the peak (T - f2 - f3); row uploads with a warning.
  Any other drop (meter replaced, small drop) still blocks.
- **Spike:** a silent transmitter repeats its last reading, then catches up in one day. The rise is now spread from the last real move.
  `max_daily_kwh` is unchanged.
- Ships together with the 15.12 outage fix below. חולדה runs 24.11-13.12 rebuilt from their saved raw data (none was uploaded or EMS-checked).
  Backup: `reading_values_bak_2026_12_16`. Rollback: redeploy readings-fetch from b05fb1561, restore the backup.

## 2026-12-15 - Readings (חולדה): SpeedNet outage named correctly + missed days completed (deployed 16.12)
- **Found:** the 3 accounts (SpeedNet 195 meters, DataSense 51, DataSense 2 4) pulled fine 29.11-13.12. On 15.12 SpeedNet's own server answered
  every login with "Magic eDeveloper ... Broker not responding (-105)" (HTTP 200); the app called it CHANGED "מבנה האתר השתנה".
- **Fix 1:** `snPageError` (helpers.js) - that page is DOWN "האתר לא זמין", in both the login and the export step.
- **Fix 2:** `backfillRun` - the cron only ever retried yesterday inside 07:00-08:45, so a day the site was down all morning stayed incomplete
  (20.11, 26.11, 27.11, 14.12). Now, once yesterday's run is ok, it completes older incomplete cron days (30 days back), one at a time,
  one try a day per date, only the failed sources, with no push.
- Tests: test-readings-fetch-modes (2 new), all test-readings-*, deno check. Not run against the live sites (SpeedNet down).
- Deploy: readings-fetch only (no app build, no SQL). Rollback: redeploy readings-fetch from the previous commit.

## 2026-12-06 - Readings: an existing old pull opens instead of "nothing happens"; month-end runs kept (2.201, edge fn readings-fetch)
- עידן: pulling כנרת 31.10 said "success" and showed nothing. The 31.10 run already existed (scheduled, pulled 1.11) but the page
  hid scheduled runs older than the 35-day window, and `dispatch` answered `existing`.
- Fix: the old-dates section lists old runs of ANY trigger (renamed "משיכות לתאריכים קודמים"); a "משוך" that finds an existing run
  toasts "היום הזה כבר נמשך" and opens that run at the top.
- Cleanup keeps month-end runs (last day of a month) 400 days from the pull (`keepMonthEnd`, helpers.js) — the 31.10 run was due
  to be deleted on 7.12. Other runs: 35 days from the pull, as before.
- Rollback: revert + redeploy readings-fetch.

## 2026-11-29 - קריאות IP on the new Modbus collector, EMS type codes (branch feat/modbus-ems)
- **Why:** the reader behind EMS `/read-meter` is now ModbusClientEms (26.11): `MeterType` is the EMS meter_types.code, and EMS
  (prod 26.11, ac470dee0) stopped translating to legacy codes. Our field-ops function still sent the LEGACY code in the manual
  override, so a manual read with a type other than the carrier's got `[]` or, worse, the wrong register map (legacy 41 = EM418,
  EMS 41 = EM437-X).
- **Function `field-ops`:** `meterModbusType` override = the EMS code as-is; `LEGACY_MODBUS_TYPE` removed; typeCode accepted =
  EMS's 17 + QNG33 (74) + Fineco EM115 (489); EMS's new "not supported by the MODBUS reader" 400 maps to `no-type-map`.
- **Page:** type picker adds QNG33 (פיילוט) and Fineco EM115 (manual/free read only; QNG16 left out — needs a circuit the
  on-demand reader never gets). Corrections keyed by EMS code; Fineco PF 0 → "—" only for EM418/EM115 (EM437-X/EM737 PF is
  now a real float); QNG33 currents marked unverified like QNG1. Texts: "לא נתמך בקורא המודבוס".
- **Tests:** modbusScale golden G8/G8b/G9/G16/G17 + code-list mirror contract; handler.test (EMS codes, 74/489 accepted, 73 refused,
  new 400 text); FieldOps.test picker + free read with 74.
- **Deploy:** `npx supabase functions deploy field-ops` (no secrets change) together with the app release. Until then manual reads
  with a non-carrier type are wrong on prod. **Rollback:** `git revert` + redeploy `field-ops` from the previous commit (only
  correct if EMS/ModbusClientEms are rolled back to legacy codes too).

## 2026-11-25 - EMS sync in the cloud: contacts + new sites (branch feat/emssync)
- **Why:** the contacts sync needed the office PC, and sites the owner opens in EMS (e.g. "צמח מפעלים") never reached the app.
- **What:** `.github/workflows/ems-sync.yml` runs daily (02:30 + 03:30 UTC = 05:30 Israel; both fires are harmless, the scripts are idempotent) and on `workflow_dispatch` (input `dry_run`, default true; scheduled runs are live). Step 1 `scripts/ems-contacts-sync.mjs` (unchanged logic, 2 helpers now exported), step 2 NEW `scripts/ems-sites-sync.mjs`: every ACTIVE EMS site whose id is in no `kibbutzim.ems_site_ids` (archived cards count as known) becomes a card `section='new'`, `kind='kibbutz'`, `ems_site_ids=[id]`, `created_by='EMS sync'`, region empty (owner sets it). A site whose name equals/contains/is contained in an existing card name (punctuation ignored) is printed as a possible link, never created or auto-linked. Existing cards are never edited or deleted; > 15 creations in one run is refused. `--dry-run` writes nothing except the report row (below).
- **Public-repo rule:** in CI (`CI` env) both scripts print COUNTS only; names never reach the log. Details go to ONE `settings` row, key `ems_sync_report`, value `{at, dryRun, contacts:{counts}, sites:{emsSites, knownIds, created:[names], possibleLinks:[{site, card}]}}` (each job merges its own key). It is written in dry-run AND live; **that single upsert is the only write a dry run makes**. Local runs still print names. Read it with `select value from settings where key='ems_sync_report'`.
- **Auth:** no service key. Same EMS sign-in -> `ems-auth` -> authenticated pass as `ems-cache-refresh` (RLS lets `authenticated` insert `kibbutzim`, `site_contacts`). The EMS account must be an admin (`GET /v1/sites` is unscoped only for admins), without 2FA and without a `currentSite` (contacts job refuses otherwise).
- **Secrets / variable (set by the owner):** `EMS_SYNC_EMAIL`, `EMS_SYNC_PASSWORD`; variable `EMS_SYNC_ENABLED=true` switches the schedule on (off until then).
- **First run:** Actions -> "EMS sync - contacts + new sites" -> Run workflow (dry_run stays ticked); read the two JSON lines in the log; then set `EMS_SYNC_ENABLED`.
- **Rollback:** delete/disable the workflow (or unset `EMS_SYNC_ENABLED`); cards it created are `created_by='EMS sync'` (archive them in the app). No DB change.
- **Tests:** `test-sites-sync.mjs` (plan, fixture `qa/fixtures/ems-sites.json`, workflow shape), `test-contacts-sync.mjs` still green.

## 2026-11-23 - Visit summary: 7 defects from the read-only audit (branch fix/r1-visits)
- **Why:** an audit found lost drafts, silent stock failures and a day log that could not file equipment.
- **1 Lost drafts:** every kibbutz draft now gets its own id (`draftIdFor`, Field.tsx openOn) instead of the page-global `visitDraftId()`; filing A can no longer discard B.
- **2 Stock:** `saveVisitFromData` awaits the movements; on failure it returns `המלאי לא עודכן — נסה שוב` (toast has a retry action), rolls the in-memory snapshot back so the retry sees the same delta. Movement ids are `<visit>|<product>|<n>` (upsert, idempotent).
- **3 Ghost drafts:** `persist()` bails once the visit is being filed; the draft is discarded after the awaits. Existing ghost rows in the DB are untouched.
- **4 Returned items:** an edit sends the full returns list; `writeVisit` upserts `<visit>|<i>` rows (note -> `reason`), deletes surplus/legacy still-open rows, never resets or deletes a row already worked on. The edit form now loads each return's note.
- **5 Day log:** cards with equipment are no longer saved headless (that path could never pass the cert gate); they get `פתח בסיכום ביקור`, which opens the ONE visit sheet pre-filled (`voice` opener option); the card turns saved when the sheet files it.
- **6 Tiles:** the visit form's tiles come from the active catalog (zero/negative stock included); while `STOCK_LIMITS` is off no stock count and no "אין כרגע מלאי זמין".
- **7 Toasts:** one save = one summary toast (attendance headline + heads-ups + EMS results as lines).
- **Rollback:** revert the commit; no DB change. Tests: test-visit-summary-chain (S1-S3), test-visit-writevisit (R1-R2), visitDraft.test.ts (draftIdFor A->B), daylog.test.ts (hasEquipment).

## 2026-11-23 - Attendance / notifications / security fix round 2 (branch fix/r1-att2, on top of round 1)
- **Why:** owner decisions after round 1: last month must keep reminding, the screen went stale, field staff had no "today" block, the evening
  push fired before summaries were done, a user with no push device was never chased, and the push endpoint had unauthenticated modes.
- **Last month keeps reminding:** push `priorMissingDates` (field.ts) scans 1st of last month -> yesterday; the screen list (`missingWithPrior`,
  current-month view; also the manager "חסר לצוות" counts) uses the same window, tapping a last-month day jumps to that month.
  Agreement test extended (field.test.ts). Check-ins/holidays/attendance are read for both months in push-send.
- **Screen refresh:** `sigmaEmit('data-refreshed')` at the end of the 15s poll (10-activity.js); the attendance island refetches rows + check-ins on it;
  `today` is derived per render (no longer frozen at mount).
- **"היום" for everyone:** field staff get office/home/vacation/other chips (never שטח) + a "סיכום ביקור" button (`sigma.openVisitQuick`);
  a check-in today without a row shows amber "שטח, ממתין לסיכום". (Phone layout; desktop keeps the day panel.)
- **Evening push default 20:00** (was 19:00). Logs, last 60 days, same-day summaries by אביאם/ניתאי: 7 rows; last summary of the day p50 18.0-18.5, p80 18.8-18.9,
  p90 19.0-19.2 (Israel time); 4 of 7 were saved in the 19:xx hour, so 19:00 fired before them. Only 7 same-day samples (most are filed next day or later) - re-check later.
  Nobody has a stored `eod_hour` (עידן = null), so everyone moves; the picker still allows 17-20.
- **No push device -> nag:** `initPush` now asks `push_subscriptions` for the person; no row on an iPhone not on the home screen / a browser without
  push -> a prompt EVERY open (dismissible for the session). Installed iOS PWAs now go through the normal enable flow. Managers see
  "אין מכשיר רשום" next to the person in the team strip.
- **Holidays survive the poll:** stored on `window._holidays` (not `SHEET_DATA`, which the 15s poll replaces); `attHolidays()` reads it, so PDF/Excel exports keep marking them (test-push-auth.mjs).
- **Usage report:** `PAGE_LABEL` = live pages only (kibbutz, fieldops, readings, reports, inventory, calendar, emsstats, dev, pushlog, hours); ems/mytasks/staff/attendance gone, so they are never "unused".
- **Hours page:** מתניה sees only his rows (RLS) and the page says "השעות שלי" (`seesOnlyOwnHours`); false "sees all" claims removed.
- **Small:** hub header ➕ on `fieldops` opens the visit summary; landing "דוחות" -> `{page:'reports'}`; stale comments (burns, bridge, consts, init-attendance, MoreSheet, sw.js header, architecture.md PWA/Apps Script).
- **Docs:** CLAUDE.md + INDEX.md no longer describe a `dev` workflow (origin/dev is ~550 commits behind; following it could revert production). INDEX "Current state" collapsed into one block; backlog hub no longer "planned".
- **Security (push-send):** `approveOrder` and the order-event mode now require a signed-in person (the 180-min pass, verified with JWT_SECRET) - the actor is the verified name, `approveOrder` checks
  `canApproveOrder` (עמיחי any; אביאם <=10 items), order events must match the order state and fire once per `event:orderId` (push_log); `attendanceCron` requires the cron key or an EMS login
  (pg_cron already sends the key). The notification "אישור" button now opens the app (`?pushact=approve`), the service worker no longer POSTs with the public key. Inventory alert/digest return `skipped:'stock not enforced'` unless `settings.stock_enforced` is true (missing = false).
- **Needs MAIN:** deploy edge function `push-send` (new files orderAuth.js, field.ts, usageNarrative.ts). **No SQL file in this round** (`stock_enforced` row comes from the certs/inventory change). The sent-from-client `pushNotify` still works only while the 180-min pass is valid.
- **Rollback:** revert the commit + redeploy the previous push-send.
- **Not done (other agents' files):** UTC-"today" in js/src/09-visits.js:~284, app/src/islands/InventoryCert.tsx, InventoryCerts.tsx, lib/inventoryApi.ts.
/^>>>>>>> fix/r1-certs/d
## 2026-11-23 - Delivery certificates fixed, EMS contacts sync, inventory "just works" switch
- **Why:** certificate "שליחה" opened an empty panel; the send panel lost WhatsApp/add-contact; the signature drifted on phones;
  nothing recorded that a cert was sent; contacts were a one-off seed; and the owner's stock/items are not accurate yet, so the
  red low-stock banner and blocks must go until the stock count.
- **Certs (InventoryCert.tsx / InventoryCerts.tsx / certSend.ts):** viewer "שליחה" fetches the full row by id (kibbutz, number);
  the send panel renders `wa.me` links per contact (`waLink`, 0xx -> 972), always offers "הוספת איש קשר", shows Hebrew roles
  (מנהל אתר / מנהל תפעול); signature pad maps pointer by `canvas.width / rect.width` (`canvasPoint`, not devicePixelRatio);
  cancel asks ConfirmSheet; `sent_at` + `sent_to` stamped on mail/WhatsApp tap (`markCertSent`, best-effort) and shown as
  "נשלחה ✓ date" / "לא נשלחה" (hidden until the column exists); "חודש נוכחי" chip is selected on open (was "הכל" on a month query);
  React cancel/reissue clear the legacy `_certIssuedFor` cache.
- **EMS contacts:** `scripts/ems-contacts-sync.mjs` (office PC, same .env + ems-auth path as ems-cache-refresh): active EMS users with
  role site_manager / operations_manager -> kibbutz via `kibbutzim.ems_site_ids` -> `site_contacts` (`source='ems'`); vanished ones
  get `active=false`; manual rows are never touched. Refuses to run if the EMS account has a `currentSite` (GET /users is scoped),
  and refuses deactivations if the crawl found under half of the stored rows. Pure `contactSyncPlan` + fixture: `test-contacts-sync.mjs`.
- **Inventory switch:** settings row `stock_enforced` (false). Off: `lowStockReport` empty (React + legacy banner/company-task line,
  legacy now delegates to `SigmaInv`), "מלאי נמוך" tile / "נמוך" tags / red negatives hidden, min-qty editor hidden, off-catalog
  order line = warning instead of block. Client reads it via `sigma.stockEnforced()` (settings snapshot). DB trigger function
  `inventory_alert_on_movement` returns early when off (also in `inventory_pool_v2.sql`, so re-running it cannot re-arm alerts).
- **Not applied (needs MAIN), in this order:** `db/delivery_certs_sent.sql`; `db/site_contacts_sync.sql` (backup table + de-dup + unique
  key); `db/inventory_stock_enforced.sql`; then the contacts sync `node scripts/ems-contacts-sync.mjs --dry-run`, then without the flag.
  push-send must also read `stock_enforced` (inventoryAlert / inventoryDigest -> `skipped`) - not edited here.
- **Rollback:** revert the commit; SQL rollbacks are in each file's header (drop columns / unique index / delete the settings row).
## 2026-11-24 - HOTFIX: the visit button did nothing (field island failed to load) (2.196)
- Symptom (עידן + אביאם, phone): tapping ביקור animated but opened nothing. `sigma-field` stopped mounting after 2.195.
- Cause: two Vite chunks differed only by case (`meetingNotes` lib vs `MeetingNotes` component). On Windows they are one file, so
  the committed ui/ kept old names/bytes (`sigma-MeetingNotes.js`, `sigma-meetingNotes2.js`) while the build referenced the swapped
  case; GitHub Pages (case-sensitive) served the wrong module and `sigma-Field.js` failed on missing exports.
- Fix: `chunkFileNames` lowercases every chunk name (Rollup then dedupes `…2.js` identically on every OS); ui/ re-indexed in git with
  the real names. New `test-ui-imports.mjs` checks every ui/ import case-sensitively against the tracked files (781 imports).
- Rollback: revert this commit.

## 2026-11-23 - Attendance alerts: 4 fixes (אביאם/ניתאי "missing day" noise)
- **Why:** the missing-day alerts felt buggy: a legacy popup with no holiday check, a morning push that stacked a growing list
  every day incl. Fri/Sat/holidays, field days counted as missing, and every manual save adding a second row for the day.
- **1. Legacy popup "חסר תיעוד!" deleted** (02-init-attendance.js `personMissingDays`/`maybeShowAttendanceReminder`, the call in
  10-activity.js, the modal in index.html). The React attendance screen + push are the only alerts now.
- **2. Morning push** (push-send `attendanceCron`): not on Fri/Sat or a company holiday (`attendanceCronRuns` got `dow`; a holiday now
  silences the morning half too); stable tag `att-morning-<person>-<YYYY-MM>` (a new one replaces the old); sent only when the
  missing list changed since the last one sent (last list kept in `push_log.order_id`; Sundays always remind); body is
  "N ימים חסרים · first 3 dates". Pure rules in `app/src/lib/field.ts` (+ byte-identical Edge copy).
- **3. Field check-in day = "שטח, ממתין לסיכום"**: a non-dismissed `field_checkins` row means the day is not missing (push morning +
  evening, and the screen). New amber `pending` cell state; `missingDays/monthGrid/missingByPerson` take the check-in days.
  `priorMissingDates` (push) is pinned equal to `missingDays` (screen) in field.test.ts.
- **4. A manual save replaces the day's row**: deterministic id `att_m_<ymd>_<person>` (upsert), older manual rows of that
  person+day are deleted after the save; visit_auto/calendar rows are never touched (`attManualPlan`, test-att-manual-plan.mjs).
- **Not applied (needs MAIN):** deploy edge function `push-send` (it carries field.ts); `db/attendance_dedupe_2026_11.sql` removes the
  old duplicate days (backup table + rollback inside) after עידן approves. No new column/table is needed.
- **Rollback:** revert the commit + redeploy the previous push-send. Dedupe: restore from `attendance_dedupe_backup_2026_11`.

## 2026-11-23 - Home: meeting notes off the kibbutz card · ExportButton 48px (2.194)
- עידן 19.11: the meeting history leaves the HOME kibbutz card (it stays in the kibbutz page StatusTab). `MeetingNotes` card
  component + meeting-notes.spec deleted. Shipped together with the פעולות שטח hub (entry below), approved by עידן 23.11.
- Shared PDF/Excel `ExportButton` h-11 → h-12 (48px floor); the hub's overlap scan has no exceptions left.
- Rollback: revert this merge.

## 2026-11-22 - פעולות שטח = ONE field hub, ported onto main (branch feat/field-hub-land)
Why: עידן 29.9 — the field world on one page. 19.11 confirmed the must-haves: Modbus readings (קריאות IP, incl. the free-read button) and the attendance diary (יומן נוכחות).
- `fieldops` is one page: היום שלי strip (FieldHub/FieldHubToday) + נוכחות (attendance island embedded) + קריאות IP (FieldOps.tsx embedded, main's free-read kept) + צריבות; sticky section jump control.
- `showPage()` redirects `attendance` -> `fieldops#attendance` and `burns` -> `fieldops#burns`; new section gate `canShowPage('modbus')` (= the old fieldops rule); `canShowPage('fieldops')` = any section visible.
- Nav: field leads get a "שטח" tab; the viewer keeps his נוכחות tab (now opens the hub). Landing "attendance" maps to fieldops. Kibbutz status tab burns row + burns site-filter chip.
- צריבות stays OFF (BURNS_PROJECT_ACTIVE=false): the hub's burns section and the kibbutz burns row never show; specs still pin the flag ON.
- Main wins where both changed: reports tab for the viewer, desktop nav, Excel export label, line endings (CRLF files kept CRLF). Generated files rebuilt, not merged.
- Rollback: revert the merge commit; no DB / edge-function change.

## 2026-11-19 - צריבות switched OFF (2.192)
Why: עידן — "not needed at all for now".
- `window.BURNS_PROJECT_ACTIVE = false` (js/src/00-consts.js) — the project's own kill switch: no landing strip, no burns page
  (canShowPage refuses everyone), no briefing rows / leave-checklist items / meeting status tile. Code + `meter_burns` data kept.
- Specs keep testing the dormant project with the flag pinned ON (`boot` in qa/playwright/tests/_helpers.ts); `burnsOff: true`
  runs the shipped value (new burns.spec test); test-can-show-page asserts the shipped value is false.
- Browser suite on the touched specs: same 20 pre-existing failures as main (kibbutz / kibbutz-detail / fieldops-site), no new ones.
- Bring it back: set the flag to true and rebuild.

## 2026-11-19 - Readings: pull back up to a year + month-end quick picks (2.191, edge fn readings-fetch)
Why: עידן's bug (feedback 11.11 + 19.11) "TOO_OLD — אפשר למשוך עד 35 ימים אחורה"; month closing needs month-end days.
- Manual CityMind pull reaches 365 days back (`dispatch.mjs` MAX_BACK_DAYS); the date input has min = a year back.
- Quick picks under the date: אתמול + the last 3 month-ends ("סוף 31/10" …).
- Maintenance now deletes runs by `started_at` (when pulled), not `reading_date` — an old pull is kept 35 days like any other.
- Root cause of the 503 on old days: the report is "FROM day", so an old day's export holds every reading since (5–6 MB) and
  the function hit its 160 s limit. The runner now cuts an export over ~1 MB to the header + that day's lines (`keepDay`,
  used only if it parses to the same rows); normal daily exports still go byte for byte. Dry runs: 1.10 / 30.09 ok, 31.08 / 15.09 503 before.
- Rollback: redeploy readings-fetch from the previous commit + revert this commit (runner + app).

## 2026-11-11 - CityMind: meter reset detection (meter replaced, transmitter kept) (edge fn readings-fetch)
Why: עידן — in Arad they replace the meter and keep the transmitter, so the reading restarts low (עין המפרץ 70B3D5A9F1325A74:
EMS 2136.464 on 31.08 → 128.148).
- A drop below half of the last reading AND ≥ near_zero_m3 (5) lower = "איפוס מונה — הוחלף מונה והמשדר נשאר (ארד)", vs our history
  and vs EMS (the EMS check now fetches EMS's last reading only for FT_DECREASED rows). Tiny drifts (0.283→0.282, 586.495→586.494)
  stay a plain "ירידה". The old "ירידה לסביבת 0" label is gone.
- Still BLOCKED (not uploaded): EMS refuses a decrease and rejects the WHOLE upload file if one row is invalid (HAS_INVALID_ROWS).
  The reading goes in once the replacement is recorded in EMS.
- Scan 11.11 (all 2,785 Arad meters, latest CityMind vs EMS last reading): one live reset — 70B3D5A9F1325A74. Earlier in our own
  history: אור הנר 641001 (1964.8 → 5.9, 26.10; now "not set up" in EMS).
- Rollback: redeploy readings-fetch from the previous commit.

## 2026-11-11 - CityMind: עין השופט added (live)
- Existing inactive reading_sites row (from 12.10) switched on (`db/citymind_ein_hashofet.sql`, backup `reading_sites_bak_2026_11_11`).
- Secrets EINHASHOFET_CITYMIND_USER/PASS set by עידן. PROBE: 619 meters, daily 1. Dry + live run 10.11: 619 rows, 0 blocked/warn.
- EMS: עין השופט has no water meters yet → the EMS check marks rows "not set up" until they are added.
- No code change. Rollback: `update reading_sites set active=false where kibbutz='עין השופט'`.

## 2026-11-05 - CityMind exceptions file: כתובת + לקוח משויך (edge fn readings-fetch)
- The "חריגות" sheet (CityMind sites only, after the EMS check) gets two columns after מספר סידורי: the EMS meter address and the
  linked clients (" / "). Source: the same GET /v1/meters list the check already reads (one fetch). EMS returns only CURRENT links,
  so a client whose link already ended is not shown. Not set up in EMS / off-scope check → empty.
- Upload file, "סיכום" sheet and the stored `exceptions` rows unchanged (columns added only when writing the xlsx).
- Why: עידן built this by hand for עין המפרץ October (to Viki Filman). Rollback: redeploy readings-fetch from the previous commit.

## 2026-11-04 - CityMind: אפיק added (live)
Why: עידן — אפיק (Arad municipality) water readings, same pipeline as כנרת.
- `db/citymind_afik.sql` applied on prod (backup `reading_sites_bak_2026_11_04`): reading_sites row, EMS site bf8fcda4…, secrets AFIK_CITYMIND_USER/PASS, daily_readings 1.
- PROBE: 254 meters; "קריאות יומיות" 1 and 5 both = 1 reading/meter/day (0 = all, 13–28). Dry run + live run 3.11: 254 rows, 0 blocked/warn.
- First pulls failed AUTH; re-setting the secrets with `gh secret set --body` (instead of piping Read-Host) fixed it — the pipe most likely added a stray newline.
- EMS: אפיק has no water meters yet → the in-app EMS check will mark the rows "not set up" until meters are added.
- No code change: the readings tab + manual-run block come from the row. Rollback: `update reading_sites set active=false where kibbutz='אפיק'`.

## 2026-11-02 - CityMind: retry for a day, alert only after (live)
Why: עידן — a CityMind password change (אור הנר + עין המפרץ, AUTH since 1.11) flooded him with a push per failed attempt + a GitHub mail per failed job.
- Workflow: 2 more varied crons (18:10, 20:25 UTC → 7 fires/day); a scheduled fire pulls yesterday AND the day before.
- readings-fetch ingest: a scheduled failure pushes only once the date is ≥ 2 days old (a whole day of retries) and once per date (`progress.alerted`). Manual pulls still always report back.
- Runner exits 0 when the failure was recorded (no GitHub mail per retry); 1 only if the function could not be told.
- Rollback: `git revert` + `npx supabase functions deploy readings-fetch` from the previous commit.

## 2026-11-01 - Modbus: free read + manual entry over all sites (live, 2.186)
Why: עידן — read any IP/ID/type without linking to an EMS meter; manual entry was limited to his EMS site (עין המפרץ).
- "קריאה חופשית (בלי EMS)" button (planFreeRead) — raw values, no multipliers; still routed via EMS (only path to ModbusClient).
- The first manual lookup searches all EMS sites (switches the user's EMS site to all).

## [unreleased] 2026-10-26 - feat/citymind-manual-run (branch, not live): manual CityMind pull
Why: עידן — the CityMind (Arad) tabs on the readings page get the same manual run as חולדה (date → משוך → progress → files).
- readings-fetch: new user mode `dispatch` {kibbutz, date} (validate, existing run -> returned, else a `running` manual row + GitHub `workflow_dispatch` of citymind-arad.yml with GH_TOKEN; 401/403/404/422 -> Hebrew errors, no token in logs). Pure decisions in `dispatch.mjs`.
- `ingest` fills that running row instead of creating a second run; a dispatch row times out after 25 min ("המשיכה לא הסתיימה — נסה שוב"); the 10-min stuck sweep spares it.
- Workflow: manual dispatches get their own concurrency group (kibbutz+date).
- App: `ManualRun` for CityMind tabs (steps נשלח · מושך מ-CityMind · בודק · מוכן), history "משוך" on gap days. Tests: test-readings-citymind-dispatch.mjs, readingsLogic.test.ts, Playwright readings-citymind.
- Deploy needed: readings-fetch; `GH_TOKEN` needs Actions: write on the ops repo. Spec `docs/superpowers/specs/2026-10-26-citymind-manual-run-design.md`.

## [unreleased] 2026-10-12 - feat/arad-multi-kibbutz (branch, not live): CityMind for every Arad kibbutz
Why: עידן — the עין המפרץ automation must serve אור הנר, עין השופט and the next ones without new code, keep the raw export apart from the conversion, and take 5 readings a day.
- A kibbutz = one `reading_sites` row (`rules.source='citymind'`, `rules.secrets` = secret NAMES, `rules.daily_readings`) + two GitHub secrets. `INGEST_SITES` removed; readings-fetch `ingestSites` gives the workflow its matrix.
- `.github/workflows/citymind-arad.yml` (was citymind-ein-hamifratz.yml): one job per kibbutz, fail-fast off, own random minute, `secrets[matrix.*]`; dispatch `kibbutz` / `probe`.
- Stage A: the runner sends the export's exact bytes; stored at `<site>/<date>/raw-citymind.csv` → `reading_runs.raw_file`. Stage B: parse + checks in the function; `rebuild` mode re-runs it from the raw file.
- Several readings a day: last one uploaded; all kept (sheet "כל הקריאות ביום"); intraday drop blocks.
- App: "קובץ גולמי" + "בנה מחדש מהגולמי" per CityMind history row. Tests: test-citymind-arad.mjs (13, incl. golden 11.10 496→495/1 local-only, failure isolation, log scan). Spec `docs/superpowers/specs/2026-10-12-arad-multi-kibbutz-design.md`.

## [2.155] 2026-10-11 - 11.10 ship (merge 276a1549): desktop attendance, viewer nav, visit <-> EMS task, day details
Why: עידן approved the 11.10 batch; field staff and the reports viewer needed the attendance page to work on desktop and to explain itself.
- **Desktop attendance + report pages** (>=1024 only): two-column attendance (one day editor in a sticky side panel, shortages under the calendar); hours / burns / EMS stats fitted to desktop.
- **Viewer (reports user):** attendance + certificates reachable again from the tabs / phone bar / more sheet; cert PDF print for the viewer; page title + active tab follow the page after a nav tap; cert preview scales to phone width. No permission change.
- **Visit summary <-> EMS task:** EMS link block in the visit sheet, a pre-save warning when the kibbutz has open tasks and none is linked, and a status picker applied after save (never blocks the visit).
- **Attendance from visits:** אביאם/ניתאי get field days only from a saved visit summary; they report non-field days for past days only. Visit-sheet buttons: "סגירה ללא שמירה" (draft) vs "שמור דוח ביקור" (real save).
- **Attendance day details:** tapping a date shows what happened, as text - each visit (kibbutz, duration, reason, linked EMS task + status, summary, open items/products), or the day type + note + source, or "אין דיווח ליום זה" (+ unsaved draft notice). Phone: in the day sheet above edit controls; desktop: side panel. Pure builder `app/src/lib/attDayDetails.ts` + goldens; Playwright 360/412 light+dark + 1440. Viewer reads it read-only (RLS already allows SELECT on visits / visit_drafts). Clock time not shown (visit dates are noon-anchored).
- **Tests:** `useMeetingTimeline` fixtures dated relative to now (they had aged out of the 30-day window).

(2.159: the page title / active tab now follow the page after a tap - showPage dispatches `hashchange` since the view-transition delayed the click re-read; the cert preview is scaled to the sheet width on phones, print untouched.)

## [2.158] 2026-10-11 - viewer (reports user) can reach attendance + certificates again
The redesign left the viewer with only a קיבוצים tab: his read-only נוכחות and מלאי/תעודות pages (still allowed by canShowPage) had no entry point. Now: desktop tabs קיבוצים · נוכחות · מלאי · יומן; phone bar קיבוצים · דוחות · נוכחות · מלאי · עוד; the ⋯ sheet lists the pages canShowPage allows (יומן, נוכחות, שעות). Cert viewer sheet: הדפסה / PDF for the viewer too (prints the certificate itself, not the page behind it); row menu positioned (`end-0`). No permission change. Tests: `viewer-reports.spec.ts` (attendance person/month/PDF/Excel, hub exports, cert registry filter/open/print; desktop + phone), viewer-shell + role-matrix updated.

## [2.153] 2026-10-11 — visit reports overwriting each other + staff landing as their email
- **Bug 1 (data loss):** after a chapters-sheet save the pre-minted visit id (`window._visitDraftId`) was never released, so the
  NEXT new visit reused it and `saveVisitFromData` filed it as an *edit* of the previous one. ניתאי 7.10: 5 reports in a row
  (דפנה 23.9, כפר גלעדי, שלוחות, גניגר, מעוז חיים) collapsed into ONE row (`v_1791390220215_yhblgo`, last = מעוז חיים); the
  4 summaries are gone, attendance for their dates was never written, and stock moved by wrong "deltas" between kibbutzim.
  Fix: `saveVisitFromData` drops the draft id once it is filed. Test: test-visit-summary-chain.mjs (+1 check; "today" frozen
  there — its 21–22.9 fixtures locked for real on 10.10 and failed 23 checks).
- **Bug 2:** staff without the EMS admin role can't read `/users`, so the client login fell back to the raw email
  (ניתאי saved visits as `technician@sigmatec-energy.com`). `EMS_EMAIL_ALIASES` now maps every staff email (mirrors `staff_identities`).
- **UI (עידן):** the visit sheet's draft button said "שמור וסגור" + toast "נשמר", so staff believed the report was filed.
  Now **"סגירה ללא שמירה"** (toast: "הדוח לא נשמר — נשאר כטיוטה") and the real save is **"שמור דוח ביקור"** (wider, primary).
- Same overwrite also hit אביאם 4.10: גבעת חיים מאוחד → חולדה 22.9 (cert 1034 survives) → גבים (kept). 23.9 set to field
  (גבעת חיים מאוחד), his wfh mis-tap removed. Stock corrections for both chains still pending עידן's OK (see backlog).
- Data (prod, by hand): ניתאי attendance 6.9 + 23.9 (field, דפנה — his word, the reports never saved); visit 8.10 גניגר
  re-attributed to ניתאי; אביאם's duplicate 20.9 row removed. Visit 17.9 תל קציר stays under the email (September is locked).

## [bugbot] 2026-10-08 - 🤖 bug bot (branch feat/bugbot, not on main)
- Home-server bot (`scripts/bugbot/`): takes new bugs from `feedback`, investigates + fixes with Claude Code headless, merges SMALL code-only fixes itself (our gates + diff rules), otherwise pushes a branch and asks; pushes status to עידן only. Inbox shows status chip, note, branch link; push opens `#feedback-inbox?id=`. Pending MAIN: apply `db/feedback_bot.sql` (backup+rollback inside), deploy `push-send` (new `bugbot` mode). Spec: `docs/superpowers/specs/2026-10-08-bugbot-design.md`. Install: `scripts/bugbot/INSTALL.md`. Tests: test-bugbot.mjs, vitest, Playwright 360 light+dark, test-all green.

## [readings-pull v1.3] 2026-09-29 — final rules from עידן (branch feat/readings-pull, not on main)
- `readings-fetch/logic.js` is now a line-by-line port of the updated `miltel_daily.py`: blocks = no total (with "הגיעו רק" list), not set up in EMS,
  negative, drop vs the last saved reading (<= 40 days, ft/f1/f2/f3), > 500 kWh/day, spike (only after 30 days of history); warnings = משב"ים sum
  (both variants collapse into ONE summary reason), stale timestamp (was a blocker), frozen. Removed: per-meter "didn't show up" / "site down"
  exceptions (a source failure is a run error only), duplicate-serial rule, EMS-only info rows.
- EMS check: meters absent from `GET /meters` (or validate METER_NOT_FOUND/NOT_IN_SITE) -> block "המונה לא מוקם ב-EMS תחת <kibbutz>".
- "תעריפים" -> "משב"ים" in all texts. New `db/readings_rules_v13.sql` (NOT APPLIED, with backup + rollback); fresh-apply default in `db/readings_pull.sql` matches.
- Tests: logic (16), fetch-modes, golden (35 checks vs the regenerated reference xlsx: 31.8 251/253, 28.9 250/253).
- Production steps for MAIN: apply `db/readings_rules_v13.sql`; redeploy `readings-fetch` (logic.js + index.ts changed).

## [Q7-C] 2026-09-29 — QA round 7: user preferences, install sheet, team status, pill buttons
- "הגדרות" -> "העדפות משתמש" everywhere (header aria, gear sheet, user chip, dialog, registry). Preferences lose the
  install row and "רעיון או באג" (both live in the gear menu). The ניהול block of ⋯ עוד is עידן's alone.
- Gear sheet first screen: "מה נשאר לי לסגור" for everyone; עידן also gets "מצב הצוות" (per staff: app installed? notifications on?).
  Notifications come from `push_subscriptions`; "installed" needs `db/staff_devices.sql` (WRITTEN, NOT APPLIED) — until applied the
  list says "לא פעיל עדיין". Devices report themselves from the lazy Settings island (`lib/devicePresence.ts`), silently.
- "התקנת אפליקציה" in the gear sheet opens a small sheet: install + allow notifications on this device, each with a done state.
- Gallery (`/?gallery=1`) opens for עידן only (`lib/galleryGate.ts`; mock mode stays open for the Playwright sign-off).
- BubbleButton: slimmer (visual 32/36/44), 48px hit area from an invisible ::after, calmer weight, deeper tonal/neutral fills via
  `--btn-*` tokens. The shadcn Button base is pill too.
- 7.5 finding: "תיאור משימות בכרטיס" (`card_desc`) IS read — by EmsTasks in the kibbutz Status tab, phone width only (clamps to 2 lines
  + "עוד"). The home card is compact and shows no description. Kept.

## [docs] 2026-09-29 — wave 3: ops graph audit, modules map, round-5 decisions table
Docs only. `docs/ops-graph/.graphify_detect.json` (the file list `rebuild.py` parses) had frozen at 388 code files and
still named 23 deleted ones, so ~100 live files (Inventory*, FieldOps, DevBoard sheets, presenter/*, `field-ops`, `backup-export`,
`github/gate.js`, ...) were not nodes. Refreshed to the tracked code (649 files; `ui/` build output excluded): 6,747 nodes / 17,724 edges.
Nodes of deleted files stay tagged `planned`/`not_on_disk` by design (~250, e.g. `07-orders.js`). `docs/modules.md`: retired
`06-products`/`07-orders`/`08-inventory`/`23-push-log`, added `00-guard`/`06-inventory`/`21-excel-export`/`22-push`, islands table and
edge-function list rewritten. New `docs/superpowers/DECISIONS-round5.md`. INDEX Current state + backlog refreshed.
Remember to add new files to the detect list (README) when a screen or function is added.

## 2.104–2.106 — 29.9 wave 1: home-card visit buttons (single lookup), meeting-note row actions (delete/move/task/EMS task), calendar absences for all staff (sick/other added in prod; attendance only for אביאם/ניתאי).

## [docs] 2026-09-29 — checkpoint for everything since 24.9 (rounds 5 + QA6, live for all staff)
Public repo: no secrets, no real IPs, no row data. Detail per item: `docs/superpowers/r5-MEMORY.md` and
`docs/reports/2026-09-27-work-log-and-issues.md`.

- **Round 5 screens merged to `main`:** A, D, K, C, G, X, M, S, I, V, R (design system + rewrite of the legacy pages).
  I (inventory) was hand-merged on 27.9 as a proper 3-way (CR-normalised `git merge-file`) after an agent's hand-merge
  dropped `loginModal`/`authGate`/`toast` from `index.html`. V retired the legacy visit form; R kept the Gaps
  behaviour as before (design-only, per עידן).
- **Voice fix (record -> Whisper):** on every device with MediaRecorder the default path records and posts to Whisper;
  live Web Speech is only the fallback. Cause: the Android ladder chose live recognition and joined cumulative finals
  (prefix pile), so the record path never ran.
- **Security X, production changes (audited, backed up, rollback ready):** `staff_identities`, `ems-auth`, viewer
  read-only RLS + person-scoped policies, `push-send` and `github` gates. Attendance backfill re-run 26.9.
- **Inventory:** delete functions re-granted to signed-in users; the server guard requires `name = עידן` (no name is
  blocked); lock override.
- **Field-ops Modbus page (`fieldops`):** built, security-audited (SSRF denylist, CORS pinned to the app origin, error
  mapping, doc-range fixtures) and deployed 27.9; unauthenticated calls return 401. Manual entry may read any IP through
  the EMS parameter override (עידן's knowing decision). Not yet tested on a real meter.
- **QA6 fixes (עידן 27.9):** work-month calendar layout + visit reports on the calendar, attendance dot removed from the
  full month; marketing tag no longer covers the close button, big visit button in the visits tab, "דוח מצב" title;
  readable Hebrew error messages with "report as bug", mark-all-read for alerts, whole task card clickable.
- **Two reverts on 27.9:** the home cards broke on real data. `36fac282` (visit buttons in every home card, one query per
  card) and `2c09a0da` (SectionBlock bleed) were both reverted (`2a9c7849`, `21fe1734`); עידן confirmed it works.
  Lesson: mock fixtures of a few rows did not catch it, so home/cards/list changes now need a real-size fixture.
- **Unfreeze 27.9:** `UPGRADE_FREEZE=false` (`385a6d8b`) — the app is open to all staff.
- **Conflict-marker fix 27.9:** `VERSION` and `sw.js` reached production with `<<<<<<<` markers; `sw.js` was a syntax
  error, so phones could not update the service worker (`acf9d00d`).
- **New guard:** `test-release-guards.mjs` (in `npm test`) fails on conflict-marker lines in tracked non-.md files, on
  `node --check sw.js` failure, or a malformed `VERSION`.
- **Cleanup:** the dead null-guarded `#visitFab` code in `js/src/02-init-attendance.js` is removed.
- **Process:** `docs/superpowers/WORKING-METHOD.md` (binding from 29.9) and a "Working method" section in `CLAUDE.md`.

## [feat/readings-pull] 2026-09-29 — Phase 1 built, awaiting MAIN (SQL + deploy + merge)
Page "משיכת קריאות משירותי מנייה חיצוניים" under ⋯ עוד (all staff, not the viewer — עידן 29.9): pick kibbutz + date (default/max = yesterday), background run with progress on every screen, finish toast + push, last run + reasons summary, "בדוק מול EMS לפני הורדה" (EMS `validate`, read-only), two downloads (signed URLs), uploaded mark (manual + Sunday auto via EMS last readings), 35-day history. Server: `readings-fetch` modes run/source/build/emsCheck/sign/retrySource/markUploaded/emsSync/seen/cron; `push-send` `readingsDone`; `db/readings_pull.sql` + `db/cron_readings_7am.sql` (NOT applied). Why: moves the daily חולדה readings file from a local script into the app. Tests: logic/modes/roster units, local-only golden vs the reference files (31.8 cell-by-cell; 27.9/28.9 after EMS drop check), Playwright 88/88 (360/412/desktop, light+dark), test-all green. Also fixed the `%20` checkout-path bug in test-rls-policies.mjs and test-html-guard.mjs.

## [feat/readings-pull] 2026-09-29 — Phase 0: `readings-fetch` probe (not merged)
Edge Function `readings-fetch` (mode `probe`, roster עידן/עמיחי/מתניה or cron key) deployed to Supabase and verified: 28.9 → SpeedNet 197, DataSense 51 + 5 (also 31.8, 27.9). Why: feasibility gate for the external-readings feature (spec `docs/superpowers/specs/2026-09-29-readings-pull-design.md`). Finding: Sucuri blocks Supabase and Browserless datacenter IPs, so SpeedNet also runs through Browserless with an Israeli residential proxy. Samples match the reference script exactly (1503007, 7010384).

## [docs] 2026-09-23 — 🗺️ OPS GRAPH: queryable knowledge graph of the whole app (`docs/ops-graph/`)
Docs/tooling only — no app code, no version bump. A graphify knowledge graph over 446 files at 2.23
(`js/src`, `app/src`, `supabase/functions`, `db/`, tests, specs, docs): **4,714 nodes / 12,523 edges /
157 communities**, queryable with `python docs/ops-graph/ops_graph.py`. Why: "which module writes this
table / what guards this role / which spec explains this" no longer needs a codebase-wide read.

How it was built: 24 Sonnet agents extracted semantics with shared node ids (`file:`, `fn:<name>@<path>`,
`table:`, `policy:`, `ext:`), mandatory line citations and a ban on flattening two-hop calls; a
deterministic AST pass parsed 378 code files; `fix_graph.py` folds the two layers together and mines
cross-layer edges from source (130 client→table, 20 client→edge-function, 210 test→module, 1,138
docs→code, 147 inline-`onclick` calls). An Opus audit found edges accurate but 90 of 112 auto-generated
gap items false and the React app missing entirely; its 12 rule fixes were applied and `app/src` was
extracted. The final broken list was verified by hand against the repo and, for security, against the live DB; it is stored locally, not in this public repo.

Findings (not fixed here — they need decisions): RLS / access-control issues (details kept out of the public repo), 24 modules with no test, schema drift (live tables with no `db/` migration), and stale docs (legacy-lockdown note, `17-staff.js`, `test-mytasks-filter.mjs`). Refresh after merges: `python docs/ops-graph/rebuild.py` (~35s).

## [2.29] 2026-09-23 — round 5 Phase 1: cleanup, inventory breakpoint, backups

- **Google Sheet data path retired:** writes go only through the Supabase router (`WRITE_ROUTER_URL` is an internal key,
  not an endpoint); `?sb=0` no longer falls back to a live Sheet in production (it still boots fixtures on localhost).
  Removed `appsscript/*.gs`, `db/import_from_appsscript.mjs`, `maintenance.html`. The Apps Script EMS proxy stays
  (reports, order parsing, transcription).
- **SIM:** no auto-add to orders, no SIM low-stock alert; the 2 SIM items are archived (data).
- **Inventory breakpoint (data):** 159 movements archived to `archive.movements_pre_breakpoint`, replaced by 81
  opening-balance rows; stock per item per location verified identical inside the transaction. Equipment of visits
  dated before the breakpoint becomes read-only (Package V).
- **Drafts:** the 3 visit drafts deleted; client draft key bumped to v3. Push log older than 30 days deleted (127 rows).
- **Backups:** nightly Supabase snapshot (14 days) + nightly local JSON export via the key-guarded `backup-export`
  function to `C:\Users\idann\Backups\Sigmatec Operations\` (14 days).
- **Graph:** retiring-node tags (`retiring_nodes.json`, `RETIREMENT_MAP.md`); two `ops_graph.py` bugs fixed; the tables
  tasks/settings/ems_cache/ems_queue are live and not retiring.
- **Rule (עידן):** never modify another repo (ModbusClient, sigmatec-ems, …) unless asked.

## [2.28] 2026-09-23 — round 5 Phase 0: upgrade freeze

- Only עידן and עמיחי get in; every other user and the view-only PIN see "המערכת בשדרוג · נעדכן כשהיא חוזרת." with a
  single "התנתק". Customer certificate links and mock mode stay open. One switch: `UPGRADE_FREEZE` in `00-consts.js`.
  Tests: `test-upgrade-freeze.mjs`, `upgrade-freeze.spec.ts`. Spec: `2026-09-23-round-5-design.md`.

## [2.25] 2026-09-23 — OPS GRAPH audit: visit-summary chain, holidays, calendar green/red, QA coverage

- **Visit summary does the whole chain on both save paths** (`2026-09-23-visit-summary-chain-design.md`): the chapters sheet
  never commented on the FIRST picked EMS task; re-saving double-deducted stock, duplicated the visit and the returns; new
  contacts were not saved; open items never reached the next briefing (loader dropped `open_items`). All fixed through one
  pipeline (`saveVisitFromData`), idempotent on edit. Attendance is derived from visits by design (`withVisitDays`).
  `test-visit-summary-chain.mjs` (25 checks).
- **Holidays / eves / חול המועד vanished** in attendance and the calendar: read before the session pass and the empty result was
  memoized for the session. Now waits for the pass and never caches an empty pre-pass read.
- **Calendar green** for days with a filed report, next to the red missing days (self only).
- **QA coverage audit** of all 143 notes from 22.9: `docs/reports/2026-09-23-qa-coverage-audit.md` (123 ✅, 4 🟡, 0 ❌, 10 ↪).
  Inventory tab order fixed. New tests for page gating, caps, my-tasks badge, kibbutz sheet, header actions. Stale docs fixed.
  Schema records for two tables that existed only live.
- **Access hardening prepared, not applied:** `db/rls_viewer_readonly.sql` (waits for עידן).

## [2.22] 2026-09-22 night — round 4: המשימות שלי, kibbutz edit without the EMS chain, card regressions, visit date

- **המשימות שלי (X):** the floating 🔒 strip is gone from every page. A full sheet (✅ `ListTodo`, not a lock) lists the
  person's open EMS tasks AND internal tasks grouped by kibbutz (חברה first). Entry points: the ✅ button next to the bell
  in the header (badge = open count), the ⋯ עוד row, `sigma-open-my-tasks`. Internal tasks also appear in the calendar
  (רשימה rows and the month/week grid on their due day). Personal area: one more call to `openMyTasks()` when it exists.
- **Kibbutz edit (Y):** the EMS lookup chain is removed; the sheet saves the row as typed and shows the EMS link read-only
  (✓ מקושר / ⚠️ לא מקושר). An unlinked site is an ERROR: bell group "אתרים לא מקושרים ל-EMS" for עידן/עמיחי, health note, the
  red chip on the card. Energy types are a real multi-select.
- **Card regressions (Z):** the last-visit ✏️/🚚 and the visit history hid behind a 31-day window in `renderLastVisit` while
  round 2's card line advertised the visit at any age. Window removed; the מצב הקיבוץ tab carries ✏️/🚚 too. Card audited
  against the 17.9 card spec: everything else present; 🚚/🗓 card actions were removed by round-1 rulings, not lost.
- **Visit date (Z):** the arrival sheet asks the date (default today) above the kibbutz list; it flows into the draft and
  `visits.date`.
- **Data (Fable):** אור הנר גז + אור הנר חשמל → one אור הנר (חשמל · גז · מים, code 915); עין המפרץ + מים.

## [2.21] 2026-09-22 late — עידן's evening re-test: icon, strip, EMS site list, visit form in one scroll, speech fixes

- **Icon (2.20):** back to the Σ artwork — עידן's own Gemini image (Σ in a green gear with the module glyphs),
  `icons/sigma-gear-source.jpg` → 192/512 via `scripts/make-icons.py`; the framed "תפעול" icon and the maskable
  variant are gone.
- **"המשימות הפנימיות שלי" strip (2.20):** it floated over every page's scroll. Collapsed by default (one line),
  and `body.has-my-tasks` reserves the room under the page so the last card is never covered.
- **Kibbutz list = EMS (2.20, data):** every `kibbutzim` row now carries its EMS site id from the production
  `sites` table (58 sites; Test Site/Wilson excluded), and the five EMS sub-sites are sub-site rows under their
  kibbutz (שדה אליהו - חקלאות, גשר השלום - מעוז חיים, שלוחות ספק חיצוני, שער הגולן מחוץ למחלק, מכללת ספיר - פנימי).
  The code's `KIBBUTZ_SITE_MAP` is now only the offline fallback. PG memory `sites-lookup.md` completed.
- **Visit summary in one scroll (ruling):** the chapters sheet no longer steps; all chapters are stacked under
  their headings, 🎙 on top, שלח at the bottom scrolls to the first missing field. Stepper/next/back removed. V.
- **Live transcript duplicated on Android** ("אני אני הייתי אני הייתי היום…"): Android Chrome re-delivers the whole
  utterance every event; the transcript is now rebuilt from all results and REPLACES the session's text, in both
  the 🎙 panel and the feedback box. W.
- **Whisper vocabulary:** the record→transcribe path sends a `prompt` (the visit's kibbutz first, all kibbutz
  names, then the product words: לנדיס, מונה, תלת-פאזי, משנה זרם, בקר…) to both Whisper backends; `transcribe`
  redeployed. W.
- Dialog/select z-index above sheets; boot ceiling 303 kB (2.18 follow-ups).

## [2.18] 2026-09-22 night — phone QA round 3 (packages N–S) + the four audit gaps (T, U)

Planned by Fable (`docs/superpowers/specs/2026-09-22-phone-qa-round-3-design.md`), built by eight Opus/Sonnet agents
in worktrees off 2.14, merged, rebuilt and tested here. Test-plan rows: `docs/reports/2026-09-22-round-2-test-plan.md`
→ "סבב 3".

- **N · the two accidental archives (דפנה 08:46, גבת 16:06) — root cause.** The ✏️ פרטי קיבוץ sheet used shadcn's
  `z-50` while the legacy kibbutz modal is `z-index:1000`: the sheet opened *under* the card ("the pencil does
  nothing"), and when the card closed, the sheet's last control, 🗄 ארכב, sat under the finger; the confirm button
  rendered in the same spot. Sheets are now `z-[1200]`; archiving requires typing the kibbutz name; ✏️ renders for
  עידן before the Home island mounts. Also: the kibbutz name is the card's title; the quick-visit list adds EMS
  sites with no card; `kibbutzSiteIds()` now reads the row's `ems_site_ids` (a kibbutz linked through the sheet
  could never open an EMS task); the post-login awaits are time-boxed at 10 s so the gate cannot hang.
- **O · shell:** header chip shows the first name; the color legend is gone from the kibbutz page; Ctrl+K lost the
  "פעולות" group; "המשימות הפנימיות שלי" is a collapsible strip above the bottom bar on every module. Follow-up:
  ✉️ הודעה לעובד moved to the ⋯ עוד sheet (it had lived only in the removed group).
- **P · inventory:** certificates tab repainted on every 15 s poll (now only on changed data, proven by a
  MutationObserver test); date range on one line; search styled like the app; orders edit status was stuck because
  customer orders had **zero** selectable statuses (`supplied` missing from the select); "אחראי על האספקה" →
  "מי יאשר ויספק את ההזמנה" + ✅ אשר ואספק inside the edit form under the row's rule.
- **Q · alerts never cleared:** the `alert_mark_seen` RPC could never run (no `seen_at` column, `uuid = text`
  variable). Fixed in `db/alert_mark_seen_fix.sql` (applied), the client no longer swallows the error, and a
  Playwright case marks read → reload → still hidden.
- **R · docs:** `docs/usage/יומן-גוגל.md` — what the Google Calendar (INFORMATION) link does today and the exact gap
  list for two-way vacations.
- **S · 🎙 סיכום ביקור מהקלטה not visible to עידן:** the raised 📍 called only `maybeOpen()`, gated on
  `FIELD_PEOPLE` (אביאם/ניתאי), so everyone else fell to the legacy form. `openManual()` opens the chapters sheet
  for every writer; the legacy form has a hand-off button between "ביקור אחרון" and "מי ביקר".
- **T · morning-notes gaps:** ✏️ פרטי קיבוץ gains קוד לקוח (`kibbutzim.customer_code`, seeded from the old map by
  `db/kibbutzim_code.sql`, applied), תתי-אתרים with ➕, and one קטגוריה group; the EMS section inside the card shows
  the full description with priority/type bubbles bottom-left; the chapters sheet's ציוד שסופק is the same 3-column
  tile grid as the legacy form.
- **U · app icon:** the Σ mark framed in brand green with a "תפעול" pill (192/512 + maskable), generator in
  `scripts/make-icons.py`.
- Boot-bundle ceiling 302 → 303 kB (+287 B measured). push-send redeployed (Q's alerts mirror).

## [2.14] 2026-09-22 night — round-2 follow-ups: red missing days, timer server push, home sort, humanizer complete, site gate

- **Calendar:** past work days with no attendance report are marked red (`missingInView` over F's `missingDaysFor`;
  same query key as נוכחות so filing a day repaints the grid; legend line). J.
- **2 h timer push, server side:** ▶ opens a `work_sessions` row (`ended_at null`), ■ updates it, 🗑 deletes it,
  pauses/retimes keep `paused_ms`/`paused_at`/`started_at` in step; push-send mode `timerStale` (cron
  `push-timer-5min`, every 5 min, quiet hours, once per row via `reminded_at`) pushes "עדכן את השעון של X" with a
  deep link that opens the card's timer sheet. Applied: `db/work_sessions_timer.sql`, `db/cron_timer_5min.sql`
  (cloned from the visit job's command), push-send v22 deployed. L.
- **Home order (עידן's ruling):** the top section holds kibbutzim with an open visit draft OR a running/paused
  work timer ("✍️ טיוטות ושעון פעיל"); EMS-task drafts are not a thing. M.
- **Humanizer complete:** the remaining 170 dashed UI strings across app/src and js/src rewritten (period before an
  instruction, comma for continuation, colon before detail, · in status titles) with their test pins; kept on purpose:
  the 14 motivational push bodies in `field.ts` (tone decision), date ranges, alias keys, comments. Report updated. K.
- **Meeting review:** an EMS task is never opened without a site — the save waits for the lookup and stays off when
  none is found ("לא נמצא אתר ב-EMS לקיבוץ הזה. קשרו את הקיבוץ לאתר לפני פתיחת המשימה"). עידן 22.9.
- Plan for the Whisper meeting scribe + presenter follow-ups: `docs/superpowers/specs/2026-09-23-meeting-scribe-design.md`
  (surfaced to עידן 23.9 10:00 by a scheduled task).

## [2.12] 2026-09-22 — phone QA round 2: nine packages, planned by Fable, built by Opus/Sonnet agents

**Why:** עידן's second batch of phone notes (22.9 15:15) plus the data ruling on which kibbutzim are "new".
Catalog + packages: `docs/superpowers/specs/2026-09-22-phone-qa-round-2-design.md`. Item-by-item test plan:
`docs/reports/2026-09-22-round-2-test-plan.md`.

**Data (applied in Supabase).** `section='new'` only for דגניה ב · עין דור · ניר עציון; דפנה unarchived and active.
Migrations applied: `internal_tasks_fields`, `meter_burns_ems_task`, `work_sessions_log`, `visits_reason`,
`company_holidays_eves`.

**A shell.** Two-line title, Σ in the corner, no overlap at 360 px; ➕ קיבוץ off the phone header (⋯ only); bottom bar
= קיבוצים · יומן · 📍 · מלאי · עוד, and for אביאם/ניתאי נוכחות · יומן · 📍 · קיבוצים · עוד with מלאי leading ⋯
(`navTabsFor`); "✍️ טיוטות פתוחות" section on top of the home (`draftsAtTop`); נוכחות icon `UserCheck`.

**B Back.** A history sentinel so Back from the cards asks "לצאת מהאפליקציה?" [חזרה לדף הבית] [יציאה]; Back on a
dirty dialog asks שמור טיוטה / לצאת בלי לשמור / להמשיך; tap-outside never navigates (`backAction`,
`test-back-button.mjs`).

**C visit summary + certificate** (the chapters sheet first, legacy mirrored). Placeholder 1.5; מלאי מקור gone;
required = מי ביקר · משך ותאריך · מה עשיתי · איש קשר (in-place marks); `productSearch.ts` with aliases and misspellings,
E360 → CT/PP/SP follow-up, SIMs hidden; returned equipment collapsed with ➕ and clean rows; EMS link never preselected,
multi-select of open EMS + shared internal tasks (אביאם↔ניתאי), comment to every selected task, internal → done,
otherwise a required סיבת הביקור → `visits.reason`; saving with products lands on the certificate screen: הפק (no print)
→ שלח במייל לאיש קשר / הורד PDF, reachable again later, edits → שמור עדכונים; 🚚 back at the bottom; 🎙 experimental
recording/paste that fills the form through the day-log chain (`daylogChain.ts`, corrections recorded).

**D feedback.** Draft survives close/reload (root cause: teardown on first mount); live speech no longer duplicates
(`parseRecognitionEvent`), one 🎤 דיבור לטקסט button, level meter gone; RTL Switch thumb fixed app-wide; copy fixed.

**E inventory certificates.** Tab after מלאי בקיבוצים; chip-matrix quick filters with "הכל" default; 📄 סיכום תקופתי +
📗 Excel on the current filter; ✉️ sends through `certSendOpen`.

**F attendance.** Missing days as tappable pills; `withVisitDays` derives a יום שטח from every visit summary and
follows a date edit; labelled Excel/PDF; ערבי חג (`holiday_eve`, 8 dates) required with a 4-second default-save
countdown (🏠 מהבית) and cancel; אביאם and ניתאי read each other's month.

**G calendar + briefing.** No grid +; work week default with "חודש מלא"/"שבוע עבודה" toggle; tiny edge week numbers;
past days show their visit summaries read-only; future days take a kibbutz into the route and the briefing lists ALL
its open tasks (due dates ignored); "הסתר משימות EMS" removed; picker חודש · שבוע · רשימה separated; 🔥 collapsed
category; briefing on tap of a routed future day; today's briefing on first entry + a row above attendance.

**H meeting screens.** Phone-fit, ✕ closes, EMS + internal tasks as text, region chips, edge-to-edge footer, big
arrows with prev/next names, manual stopwatch, "מאז הישיבה הקודמת" (internal tasks; EMS tasks lack open timestamps).

**I docs.** `docs/usage/` — five how-to guides with screenshots for the brag skill.

**Open:** red missing days on the calendar grid (F exports `missingDaysFor`, G's cell not yet wired); an in-progress
EMS-task-creation sort key has no state to read; server push for the 2 h timer while the phone is closed.

## [2.08] 2026-09-22 — the phone QA round: עידן's 50 notes from the Galaxy S24, catalogued and fixed

**Why:** עידן tested the live app from his phone (22.9) and sent ~50 notes across every module.
Spec/catalog with per-item code locations and sibling bugs:
`docs/superpowers/specs/2026-09-22-phone-qa-round-design.md`. Two features (E1 timer rework, E2
hours page) and the data restore (D13) are recorded there and NOT built in this round.

**Navigation (P0).** Every legacy dialog gets a ✕ (`00-guard.js modalEnsureClose`; on a phone the
dialog fills the backdrop, so the backdrop tap that closed it had nothing to land on — 🔥 צריבות'
meter card and generator picker were dead ends). Android Back closes the open dialog/sheet first,
then goes back a page (`showPage` pushes history; `popstate` in the guard). Inner pages (צריבות ·
התראות · פיתוח) carry a → חזרה row; the last page survives a background discard (sessionStorage).
The header slides away on scroll-down and returns on scroll-up. Pull-to-refresh no longer fires
from inside a sheet, a dialog or a scrolled box (`pullAllowedFrom`). Long press on the bottom bar
opens the ⋯ sheet.

**Return from background (A4).** `sw.js`: navigations and `?v=`-stamped shell files paint from the
cache and revalidate behind (network-first on a slow link was the loading screen); cache keys carry
the build stamp so a new index.html is never paired with an old bundle. `19-version-check`: a
hidden tab is never "idle", so it is never reloaded under a returning user — the banner offers it.

**Removed by ruling.** מצב ישיבה (the search-field boost — after 2.00 it only enlarged the search
box; ▶ מצב ישיבה the presenter stays); the ⏳ queue chip; every 🔄 button (EMS sync = 15 min in
the background, pull-to-refresh is the one manual refresh); 🚚 תעודה from the bar and the card (a
certificate is made inside the visit summary); 🗓 ישיבות from the card; ✏️ פרטי קיבוץ from the home
card (inside the kibbutz card now, עידן only); 🌙 from the header (⚙️ הגדרות); the ⋯ sheet lists
only what the bar does not; "עבור למלאי"/"עבור ליומן" header buttons; the 🔥 chip on the home card;
"פרויקט זמני"; "אין סיכום ישיבה עדיין"; two system-talk sentences in the visit form.

**Cards.** EMS rows compact on the home card (title · status · 👤 · 📅; description inside).
🔒 internal tasks: read-only on the card, actions + ➕ inside the card (new `InternalModal` island);
`InternalTaskSheet` with owner (roster) · due date (may stay empty) · priority · kind —
`db/internal_tasks_fields.sql` (NOT applied; the client falls back to the old shape). Two bubbles
under the tasks: ➕ משימת EMS / ➕ משימה פנימית — the only task actions on the card. The last-visit
line: "📍 ביקור אחרון · d.m.yy", or in red "⏰ ביקור אחרון · <due> · ללא סיכום ביקור!" when an open
EMS task's due date passed with no visit after it (`lastVisitLine`, `test-last-visit-line.mjs`).
Modal tabs renamed מצב הקיבוץ / ביקורים. 🔥 צריבות inside the card is collapsed until tapped.

**🔔 התראות.** Grouped (`groupAlerts`): one visit = one line ("↘ סיכום ביקור גבים · 3 פריטים ·
אביאם · 14:02", expandable), the day's low-stock rows = one line; what was read drops off (a toggle
brings it back); the badge counts unread groups. `push-send/alerts.ts` copy synced.

**🔥 צריבות.** Status words: נצרב / נצרב · ממתין לשיבוץ גנרטור (`burned-ct` stays a colour). Kinds in
words: ⚡ תלת-פאזי / 🔁 משנה זרם ×N. A row tap opens its details. A reported problem can open an EMS
fault task carrying meter · kind · address · system · generator (`burnIssueTask` / `B.issueTask`;
`db/meter_burns_ems_task.sql`, NOT applied, client tolerant). Excel: one sheet per kibbutz with
מס' מונה · סוג · כתובת · שם המערכת · גנרטור · סטטוס (`xlSpecToWorkbook` learned `spec.sheets`).

**סיכום ביקור.** One heading "משך ותאריך הביקור" (placeholder הזנה ידנית); products as a 3-column
tile grid by category (tap = qty 1 + −/+/🗑 for ~3 s, then name + count); מוצרים נוספים with the
catalog as suggestions and a ➕ לקטלוג for a new name; איש קשר מלווה REQUIRED, picked from
`site_contacts` chips or typed (a new name is kept for next time); a skipped required block gets a
thin red frame + blink and the page scrolls to the first one instead of an alert().

**Misc.** App name Sigmatec Operations (manifest, title, brand); orders list defaults to open ones;
sideways-scroll fade hint (`.scroll-x`) on every table that scrolls; header is one row on a phone;
the user chip folds to an initial on a phone; filter chips fit one row at 360 px; a crash card
("משהו נשבר · דווח על הבאג") on uncaught errors and crashed islands, prefilling 📣 רעיון / באג with
the error, the page and the last 20 actions (`window.__sigmaTrail`).

**⏱ שעות (round 3 — E1 + E2).** The running clock on a card opens its own sheet: ⏸ pause / ▶
resume (paused stretches are never billed: `elapsedFor`, `endedAtFor`), the start time to correct
by hand, the contact and the tags while it runs (search narrows the live vocabulary; one match is
pre-picked; Enter adds a new one), "שמור והמשך", ■ סגור שעות → the stop sheet prefilled, 🗑 עצור
ומחק. After 2 h of work the clock pauses by itself (`autoStop`, once) and the person is told —
toast + a system notification when allowed, whose tap opens the sheet. NOT built: a server push
for a phone that is closed the whole time (the tick catches up on return). New page **⏱ שעות
מול לקוחות** (`hours`, island `Hours.tsx`, ⋯ row + the viewer's reports hub): every
`work_sessions` row with month/person/kibbutz filters and totals; עידן and עמיחי edit, add
manually and delete; 📄 PDF (print window) / 📗 Excel of what is on screen; every change is
logged by a database trigger — `db/work_sessions_log.sql` (NOT applied; it also grants the two
editors update/insert/delete on other people's rows, without which edits fail RLS).

**Copy (humanizer) + design (impeccable).** 41 UI strings de-dashed / de-system-talked; the rest and
the detector's 117 pre-existing warnings are listed with a plan in
`docs/reports/2026-09-22-copy-sweep.md`.

**Tests.** Legacy runners + vitest green. Playwright phone + desktop light: every spec that pinned
the replaced behaviour was updated; the calendar helper learned that a reload now resumes the last
page. Built on `feat/phone-qa-round` (worktree off `origin/main` 25aa1a5).

## [2.03] 2026-09-20 — Task 35: no data before an EMS pass + a second boot-time TDZ

**Why:** task-33b's live verification (score 21 PASS / 1 FAIL) found that after the legacy-table
RLS lockdown, a logged-out visitor saw a frozen `📅 עודכן: 11.6.2026` and `0` potentials instead
of nothing — the header's hardcoded fallback constant filling in for a snapshot that anon reads
can no longer see. עידן's ruling (§7n): hide the date and the counters entirely until an EMS pass
exists; never show a stale number.

**What:** `js/src/01-data.js` — `renderLastUpdated`/`renderPotentials` now check
`isEmsConnected()` (or `sb=0` sandbox mode) and render a neutral `📅 —` / empty list before a pass
exists, instead of falling back to a hardcoded date constant (removed). Also removed the dead
`.catch(... falling back to Apps Script)` on the Supabase GET path — the legacy tables are
`authenticated`-only now, so an anon read never throws (`200 []`, RLS-filtered), and the stale
"anon is read-only post-lockdown" comment is corrected. While wiring a stubbed-authenticated
Playwright case to prove the "after login" side of the gate, hit a SECOND instance of the
task-33 FAIL-2 TDZ class: `js/src/15-login-gate.js`'s `let _sbMintInflight` is reachable from the
very first `refreshData()` (eval time, `11-search-login.js`) once an EMS token already sits in
localStorage (a returning session) — every one of the ~13 parallel legacy-table reads threw
`Cannot access '_sbMintInflight' before initialization`, silently swallowed as "offline" so the
mint never ran and every read went out anon. Changed to `var` (no TDZ), matching the `00-consts.js`
convention. `qa/playwright/tests/boot-console.spec.ts` extended: the `supabase` case now stubs a
live EMS session (so it actually exercises the authenticated path) and a new pre-login case
asserts no date / no counters. `VERSION` → 2.03. `npm test`, `npx vitest run` (app/), and
`npm run qa -- --label task-35` all green (ZAP skipped, no Docker on this machine).

## [2.02] 2026-09-20 — תיקוני אוויר: boot, אזור בכרטיס, נוכחות חסר-קודם, push-send, תמלול לא זמין

**Why:** 2.01 went live on `main` at 13:43 and עידן started testing it. Task 33's from-scratch
verification (34 PASS / 2 FAIL) plus his own list produced five fixes — two of them defects that
were live and invisible, three of them his rulings about how the app should behave.

**The boot crash nobody could see (Task 33 FAIL-2).** Every cold load on the live site threw
`ReferenceError: Cannot access 'EMS_TOKEN_AT_KEY' before initialization` and fell back to a
three-month-old Apps Script snapshot — with a clean console and a green suite, because a `catch`
swallowed it. `refreshData()` runs at eval time in `js/src/11-search-login.js`; the hoisted
function it reaches lands on a `const` declared one file later, still in the temporal dead zone.
- `js/src/00-consts.js` (new, concatenated first) holds the EMS session constants, the four token
  helpers and nine more consts the same sweep found on live boot paths.
- `test-concat-order.mjs` enforces the contract: it seeds from eval-time code only and walks the
  hoisted-function call graph, because the live crash had no direct textual reference.
- `qa/playwright/tests/boot-console.spec.ts` cold-loads the REAL `js/app.js` in mock mode AND with
  the Supabase router live, in all four projects, and fails on any console error.

**`push-send` was dead at module scope (Task 33 FAIL-1).** The redeploy died on `digestBody`
imported from both `usageNarrative.ts` and `alerts.ts` — aliased to `invDigestBody`. Two gates so
it cannot recur: `deno check` over every edge function in `npm run qa`, and `test-edge-imports.mjs`
in `npm test`.

**עידן 20.9 #1 — the region moves inside the card.** The standalone region-label rows between the
cards are gone; every card carries a muted `.region-chip` beside its energy badge. The grouping,
the sort key and the alphabetical rows are unchanged.

**עידן 20.9 #2 — the attendance page opens with what is MISSING.** A `חסר לך` strip comes before
the calendar (asserted as document order, not as "both exist"), with the count, and each missing
day a chip that opens that day. For עידן / עמיחי / צפייה a second strip, `חסר לצוות`, answers the
same question for the whole team, worst first, and a tap switches the screen to that person —
`missingByPerson` in `app/src/lib/attendance.ts` is `missingDays` per person and nothing else, so
the two strips can never disagree; a person whose rows have not loaded shows `—`, never a zero.
`canSwitch` now includes עמיחי, who could always reach the page but not the person toggle.

**עידן 20.9 — the Whisper server is a service, and the app never explains it.** When `transcribe`
cannot answer (self server unreachable and the Groq fallback silent), both voice islands show one
line — `התמלול לא זמין כרגע — נסה שוב מאוחר יותר` — with a ↻ that re-sends the SAME recording. The
blob is HELD until a transcription succeeds or the person explicitly discards it, a failed refine
poll stops quietly, and typed text is never touched on any of these paths. New shared component
`app/src/components/TranscribeRetry.tsx`; new `qa/playwright/tests/transcribe-unavailable.spec.ts`
(page.route → 502, both islands, 8 tests across the 4 projects).

**The twelve legacy tables.** `db/rls_legacy_lockdown.sql` closes `attendance, ems_cache, ems_queue,
movements, orders, potentials, products, regions, requirements, returns, settings, tasks` to
`authenticated` (ruling עידן 20.9) and `test-rls-policies.mjs` now enumerates them, so the blind
spot that let them pass cannot reopen. **⚠️ NOT applied — a human applies it in the SQL editor.**

## [2.01] 2026-09-19 — מלאי מאוחד + ביקורת QA מלאה (Task 31) + סיכום ביקור בפרקים

**Why:** 2.00 shipped the cards redesign to `dev`; 2.01 finishes the inventory rebuild the 2.00
spec deferred (P6, Tasks 8–10), then runs the whole-app QA audit עידן asked for on top of it
(Task 31, 4 auditors × 12 dimensions) so `main` inherits a swept app rather than an
unreviewed one, and closes with the visit-summary UX ruling (Task 32) and this release-prep
pass. `main` stays PARKED on maintenance mode — see `docs/HANDOFF-עידן.md` for all 27
production steps now needed (was 20 at 2.00; P6 + audit fixes add 7 more).

**P6 — unified inventory (Tasks 8–10):**
- **Task 8:** ONE stock pool (`חברה`) replaces per-person locations — `db/inventory_pool.sql`
  (products + `inventory_alerts` + movements trigger) + `db/stock_recounts.sql` (every recount
  carries its own evidence note) + `db/pool_migration.mjs` (dry-run by default). The free
  transfer/adjust forms and the distribution UI are retired; visits/orders/returns/Excel all
  read the one pool. `StockChange.tsx` routes a stock change to the visit form / order modal
  and only writes directly for a 🔢 recount.
- **Task 9:** product-name consistency sweep across the pool, visit form and Excel exports.
- **Task 10:** low-stock push alerts (modes), `inventory_pool_v2` + `inventory_alert_webhook`
  + a daily digest cron — all parked for עידן (secrets + `--apply` on the migration).

**Task 31 — whole-app QA audit (4 auditors, 12 dimensions) + 3 fix rounds:** 9 Critical + 22
Important + 22 Minor found, all Critical and all but 6 explicitly-deferred Important items
fixed. The 9 Critical: a stray `</div>` in `index.html` that broke every non-kibbutz view on
mobile; the header cluster nested inside `#kibbutz-view` (bell 0×0 elsewhere); newer tables
still `select`-public even after the 2.00 RLS lockdowns, and `push_subscriptions` open to
anon `DELETE`; five dark-mode contrast failures (messages modal, EMS comment bubble, order
chips, the whole צריבות screen, legacy state tints); and three §7p popups (16 input-holding
sheets, 2 of them wiping the draft) that dismissed silently instead of asking. Deferred with
reasons (see `task-31-fix2-report.md`): A7 (bus contract), A10/A11 (decisions), F-17/F-18 (own
sweep), F-19/F-20 (decisions), **F-22 — עידן's decision**, plus 4 jscpd duplication leftovers.
Two latent product bugs found while fixing, not audit findings: `productLabel` treated every
call as a report call without a bundle, and Tailwind's unprefixed `.container` capped the
desktop home at 1280px.

**Task 32 — visit summary in chapters (§7p) + save-without-submit:** `app/src/lib/visitDraft.ts`
(pure, 24 goldens) + `VisitChapters` in `Field.tsx` — 5 chapters (מה עשיתי / מה נשאר לי פתוח /
מוצרים־מלאי / תעודת משלוח / שליחה), every chapter has שמור וסגור (persists, submits nothing)
and המשך, chapter 5 alone has שלח (claims the draft id before the round trip so a double-tap
files one visit). Entry points: briefing's 📍/🚚, the "היום" strip nudge, `Gaps.tsx`, the push
deep link — all reroute through `resumeChapter`. Ruling 19.9 (this release): the **card's** 📍
now opens the same chapters sheet too (was the one deliberate deviation in Task 32's report) —
one visit path everywhere, legacy form kept only as the fallback for a browser where the
chapters island did not mount.

**This release-prep pass:**
- `visit-form.spec.ts` updated for the card's 📍 → chapters ruling: the card-tap test now pins
  chapter 1 of the sheet; the desk-contract tests (split summary, cert gate, draft
  autosave/resume, restart) now drive the legacy form directly through its own fallback call,
  since the card no longer reaches it on the happy path.
- `pending-states.spec.ts` extended with 4 more delay/abort pairs over `docs/click-map.md`'s
  §1 (KibbutzSheet save over Supabase `kibbutzim`, StockChange recount over `stock_recounts` +
  `movements`) — 18 tests / 64 assertions total, up from 14. **Not** the full 41-clickable ×
  role sweep the audit sketched; ~30 clickables (legacy apps-script writes, EMS calls, edge
  functions, the rest of the React mutations) still need the same treatment, filed to backlog.
  Two real gaps surfaced and documented rather than silently patched: `StockChange`'s
  `sc-submit` shows only a spinner while saving (no label, the one button in the app that
  fails the F11 rule), and an immediate (non-timeout) Supabase write failure surfaces the raw
  `TypeError: Failed to fetch` in English — only the 15 s hung-request leg is localized.
- `VERSION` → **2.01** (`node build.mjs`, one run only — the build bumps the minor on every
  invocation, so this file was hand-set to `2.00` first).

**Deploy needed before `main` can go live:** see `docs/HANDOFF-עידן.md` — 27 parked production
steps in dependency order, plus the RLS-lockdown ordering rule (`rls_2_00_lockdown` ships with
the `alert_mark_seen` RPC + `Alerts.tsx`; `rls_corrections_lockdown` only after `parse-daylog` +
`parse-order` redeploy; `rls_certs_checkins_lockdown` only after the app itself is live).

## [2.00] 2026-09-19 — סיגמה 2.00: cards redesign + field flow + calendar + meetings + onboarding + health + Clockify

Major version (`node build.mjs major`, ·NN/1.xx era closes as "major 1"). Ships to `dev` from this
commit; `main` stays on maintenance mode (`e398947`) until עידן completes the parked production
steps below and the controller fast-forwards `dev`→`main` (see `docs/HANDOFF-עידן.md`).

**Why:** the 1.x app grew page-by-page around EMS tasks; 2.00 rebuilds the home screen around the
**קיבוץ card** as the unit of work — meetings, EMS tasks, visits, health and onboarding all attach to
one card — and gives the field team (אביאם/ניתאי) a real arrival→briefing→visit-summary flow instead
of manual note-taking. New surfaces are React islands (`app/src`, Vite+TS+Tailwind+shadcn, built to
`ui/sigma.js|css`); legacy vanilla (`js/src/*.js`→`js/app.js`) stays for everything not rebuilt.

**By part** (full detail in `.superpowers/sdd/2026-09-17-kibbutz-cards-redesign/progress.md` and the
per-task `task-N-report.md` files in the same folder):
- **Cards + kibbutzim table (T1/T1b):** `kibbutzim` table replaces the static card grid; region
  grouping, alphabetical order, energy-gate warnings (`applyCardSiteWarnings`), 🔥 burns chip.
- **Meeting bullets + full EMS tasks on the card (T2/T3):** meeting notes parsed and merged onto
  cards with an alias-aware canonical-name merge key (renamed kibbutzim keep their EMS link).
- **Field arrival/briefing + visit-summary push (T5):** 2-hour post-visit push, delivery-cert gate
  (rules 1–4) kept byte-identical, fast visit path.
- **Feedback box + Hebrew voice (T6/T6b):** `FeedbackInbox` island, Groq Whisper transcription via a
  new `transcribe` edge fn (self→groq chain), GitHub issue creation (`github` fn `createIssue`).
- **Brand/dark-mode refresh + nav retirement (T4/T11/T14):** `--brand-1/-2/-grad` tokens, dark mode
  via `data-theme`, dev-page redesigned (4 columns + rail + tree view), retired pages
  (משימות/EMS/עובדים/stats.html) folded into רשימה (calendar's 3rd view) and the home command-bar.
- **Unified calendar + presenter mode + meeting review (T13/T24/T25):** month/week/list views, route
  order via drag, EMS scheduler, absences, ▶ presenter overlay for live meetings with quick-notes
  that create EMS tasks immediately, post-meeting review editor feeding `import_meeting_notes`.
- **Day-log + internal tasks + onboarding + health v1 (T14/T16/T26/T27/T28):** 📝 יומן היום (Gemini→Groq
  parse chain, nothing server-trusted — kibbutz/product/task all re-validated against the live EMS
  catalog before it can touch stock), internal tasks, onboarding templates + progress strip, health
  v1 draft scorers (thresholds open, decision pending 22.9).
- **Usage analytics + gaps + settings (T15/T17):** 📈 שימוש weekly digest, 📋 הפערים שלי pure gap
  detector, per-person EOD hour + gap-reminder push mode.
- **EmsGateway + integration hardening + RLS (T18a/T18b):** one typed door to EMS
  (`app/src/lib/ems/{types,gateway,adapters/rest}.ts`, 13 ops) replacing all direct calls from
  `app/src`; `docs/integration-map.md` + `test-integration.mjs` (123 contracts) generated by
  `node build.mjs`; three real defects found and fixed (missing `#pushlog-view`, ignored
  `holidays-loaded`, lazy-island open race — the real cause of the daylog flake); two RLS lockdown
  migrations closing anonymous read on `delivery_certs`/`field_checkins` and on the corrections table.
- **🔥 צריבות temporary project (T23):** merged from `feat/meter-burns-rel` (1.71) — this merge also
  brought main's 1.67 (site consolidation, attendance hub, login self-heal) onto this branch for the
  first time; 17 conflicted files, 3 silent git mis-merges found and repaired, reviewer confirmed no
  4th. `BURNS_PROJECT_ACTIVE` flag hides the whole feature if needed.
- **Clockify + dev-presenter (T29/T30):** ▶/■ work-session timer on kibbutz cards, sprint-prep +
  dev-presenter island reusing the existing `github` fn read.
- **SRS (T19):** `docs/SRS-סיגמה-2.0.md`/`.docx`/`.pdf`, 86 functional requirements, 13 diagrams.

**Manual smoke: PENDING (עידן)** — logged-in smoke against production data is blocked on the parked
migrations/deploys/secrets in `docs/HANDOFF-עידן.md`; must be done and recorded here before the
`dev`→`main` fast-forward.

### [2.00 detail] Stale-while-revalidate, משיכה לרענון ורענון מטמון EMS מהמשרד (Task 20)
Decision §7k #10, in three halves.
**Why (עידן 18.9):** a screen that spins before it shows anything trains people to wait; one that shows
yesterday's tasks trains them not to trust it. The answer is both — paint the last known state instantly,
replace it silently, and make "refresh now" a gesture rather than a hope.

1. **The policy** (`app/src/lib/query.ts`): `refetchOnMount:'always'` · `refetchOnWindowFocus` ·
   `networkMode:'offlineFirst'` · `staleTime` 60 s · `gcTime` 24 h. `'always'` is what makes painting a
   stale cache safe; `offlineFirst` exists because `navigator.onLine` is wrong often enough on cellular in
   a קיבוץ that the default `'online'` mode leaves a screen `fetchStatus:'paused'` with no refresh at all.
   All five are pinned **by name** in `app/src/lib/query.test.ts` — a tidy-up that flips one fails the suite.
   New pure helpers `showSkeleton(hasData, cached)` + `persistedHas`/`hasPersistedData(key)`: the persister
   restores one microtask AFTER the first render, so the card home asks the dehydrated blob directly and
   skips the skeleton whenever *either* cache can paint (§7k #10: "skeletons only when there is no cache").
2. **משיכה לרענון** (`app/src/components/PullToRefresh.tsx`, `#sigma-refresh`): phone only, one mount for
   the whole app (the listeners are on `document`; a `window.__sigmaPullToRefresh` claim makes a second
   instance inert so one pull can never refresh twice). It invalidates every query **and** forces
   `sigma.emsSync(true)` — two different caches. Lazy + `whenIdle`, so TanStack stays out of the boot chunk;
   nothing renders until a pull actually begins.
3. **The shared EMS snapshot keeps refreshing.** In-app (`js/src/13-ems.js:emsBackgroundSync`): any page, on
   `visibilitychange`/`focus`/a 5-minute tick, while connected — throttled by a stamp in `localStorage`
   that every tab shares, so three tabs cost one crawl. Outside the app
   (`scripts/ems-cache-refresh.mjs` + `docs/ems-cache-refresh.md`): a half-hourly Windows Task Scheduler job,
   07:00–20:00, for the hours when nobody has the app open. It reproduces the browser's real write path —
   **`emsCacheWrite` is not an Apps Script call**; `js/src/01-data.js` intercepts it and upserts Supabase with
   the EMS-minted bridge pass — so the job signs in, mints through `ems-auth`, then upserts `ems_cache` id=1.

**Credentials: none were provided and none are in this commit.** The job reads a git-ignored `.env`, never
prints a secret, and ships **dry-run verified only** (`--dry-run`, and `--dry-run --fixture` which maps
`qa/fixtures/ems-tasks.json` through the real mapper with no network). The live path — sign-in, crawl,
`ems-auth` mint, upsert — is unexercised until עידן supplies them; if his account has 2FA the job will exit 3
and needs `EMS_TOKEN` or a service account. `test-ems-refresh.mjs` diffs the job's mapper against the REAL
`emsSlimTask` lifted from `js/src/13-ems.js` (values *and* key order), pins `EMS_CACHE_VER` and
`OPEN_STATUSES`, and asserts nothing is hardcoded and `.env` is ignored.

**One regression, found by this task's own gate and fixed here.** Ctrl+K builds its source list
ONCE per open, from `window.KIBBUTZIM` / `localStorage.kibbutzim_v1` — two stores that notify nobody. The
boot-time work this task added was enough, under the 4-project Playwright load, to get a Ctrl+K in before the
card home had published them: the bar then answered "לא נמצא כלום" for a kibbutz visible on the screen behind
it, for as long as it stayed open. Measured, not guessed — **2 of 3** full gate runs failed on the same test,
against **0 of 3** on the same tree with this task stashed. Two fixes, and 3 of 3 clean after:
`islands/Home.tsx` now emits `kibbutzim-published` when it publishes and `islands/CommandBar.tsx` rebuilds
on it while open (keeping what was typed); and the pull-to-refresh chunk moved off `whenIdle` — which fires
in exactly the window the card home flushes its effects — to the first `touchstart`, which is both later and
the only moment a touch-only feature is needed. The underlying fragility was pre-existing; this task made it
reachable, so it is fixed here rather than filed.

**Gates:** 39 legacy runners + 722 vitest (38 files) · Playwright 306/0/10 · Lighthouse perf 90 / a11y 98 /
bp 100 · gitleaks 0 · semgrep 0 blocking · ZAP skipped (no Docker). `qa/reports/2026-09-19-task-20.md`.

### [2.00 detail] 🔥 צריבות נכנסו ל-2.00 כפרויקט זמני (Task 23)
`feat/meter-burns-rel` (1.71) merged into the 2.00 branch, and the meter-burn project placed where
the work actually happens instead of behind a nav tab of its own.
**Why (עידן 18.9 21:40):** "זה כבר מאופיין… פרויקט זמני לאורך כמה חודשים… תחשוב איפה הכי נכון להכניס".
A temporary project that owns a permanent tab is a permanent reminder of itself; one that lives on the
kibbutz card disappears with the work.

**The four surfaces**, all reading one `meter_burns` table through one TanStack key (`['meterBurns']`),
all invalidated by one bus event (`burns-changed`):
1. **Kibbutz card** — a chip `🔥 נותרו X/Y`, rendered **only while X > 0** so a finished kibbutz never
   carries a stale "0/30". It counts as part of that kibbutz's routine open work (עידן 21:50), so it is
   not gated to the field role; `burnOpenWork()` is exported for Task 28's health signals to add.
2. **Card modal** — a "🔥 צריבות" section: that kibbutz's meters (not-done first, CT before PP), ✅ נצרב /
   ⚠ בעיה / ⚡ גנרטור, multi-select for the 10–30 meters a field day covers, re-skinned with the card
   components and tagged פרויקט זמני.
3. **Briefing "לפני שיוצאים"** — the pending meters arrive as checklist rows of kind `burn`, LAST in the
   list; ticking one **marks the meter נצרב** (optimistic, rolls back on a refusal) instead of only crossing
   a line out. They are deliberately excluded from the "מה נשאר לי פתוח" prefill — an unburned meter is a
   row in `meter_burns`, not ten serial numbers pasted into a visit summary.
4. **Landing strip** (`#sigma-burns`, above the cards) — `🔥 צריבות — נותרו N ב-M קיבוצים` for the field
   team and **בוצעו X מתוך Y · NN%** for everyone else (עידן 21:50 — progress on עמיחי's סקירה, not only a
   field surface). Hidden at zero; a tap filters the cards to the kibbutzim that still have work.

The full table + Excel + generators helper stay as **one legacy screen** (`js/src/24-meter-burns.js`),
reached from the strip's "הכול ›", from the section's link and from ⋯ עוד → צריבות מונים (פרויקט זמני).
**No nav tab** — `#navBurns` was dropped in the merge.

**Audience** (back to the spec's, per עידן 18.9): write = אביאם/ניתאי/עידן/עמיחי · the viewer reads
everything and is offered no button · מתניה/אליה and any unknown name see nothing. The rule lives once in
`app/src/lib/burns.ts` and is mirrored in the legacy table between `BURN-AUDIENCE-START/END`;
`test-meter-burns.mjs` fails the build if the two lists drift.

**Removal path:** `window.BURNS_PROJECT_ACTIVE = false` (one line in `js/src/24-meter-burns.js`) hides
the chip, the section, the briefing rows, the strip, the ⋯ row and the page. The data stays for the report.

**Tests:** 37 goldens (`app/src/lib/burns.test.ts` — chip count, hide-at-zero, the role matrix incl. the
viewer regression, the strip wording, the briefing rows, every patch asserted to carry no EMS-owned
column) · 15 render goldens (`app/src/components/home/Burns.test.tsx`) · 3 new checklist goldens in
`field.test.ts` · the viewer matrix (`viewerGate.test.ts`) · 7 Playwright tests × 4 projects
(`qa/playwright/tests/burns.spec.ts`) · the shared-audience + flag contract in `test-meter-burns.mjs`.

**The merge itself** brought main 1.67 (site consolidation, the attendance hub, the login self-heal)
onto the 2.00 branch for the first time. Conflicts were resolved keep-HEAD wherever 2.00 had
deliberately deleted a 1.x surface and keep-theirs/both wherever main added something 2.00 lacks;
generated files were regenerated with `node build.mjs`. Three semantic repairs the merge needed:
`createEmsTaskForKibbutz` had two `if (!isEmsConnected())` openings for one brace (the EMS-site hard
block now runs BEFORE the sign-in surface — signing in cannot help a kibbutz with no site);
`04-attendance-daily.js` had two `attYmd` declarations in one scope; and `reconcileIdentity` wrote
`USER_KEY` without emitting `user-changed`, so the React islands never saw a corrected name.
`test-mytasks-filter.mjs` was deleted (the משימות page it guards was retired in Task 14) and
`test-site-consolidation.mjs` is SKIPped with a reason — it asserts against the 1.x static card DOM,
and its data half is still covered by the five green `test-site-*` runners.

### [2.00 detail] 📈 שימוש: usage analytics + weekly narrative digest (עידן בלבד)
Task 17 of "סיגמה 2.00" (spec §7j Part M; wording rules from `docs/reports/2026-09-18-adoption-strategy.md` §5.4).
**Why:** the 2-week pilot needs numbers to run on, and עידן needs them as SENTENCES — "כדי להבין שמישות ולא לפקח".

**Collection.** New table `usage_events` (`db/usage_events.sql`, applied + verified): person · page key ·
action key · short target · timestamp · per-tab session · `phone`/`desktop`. **PII-light by construction** —
nothing a user typed is stored, with ONE documented exception §7j asks for by name: the failed kibbutz
search term. Client: `app/src/lib/track.ts` buffers and flushes every 10 s / on `pagehide` +
`visibilitychange` as **one bulk insert**, and **drops the buffer silently** when offline or without an
EMS write pass — analytics never blocks the UI and never retries in a loop. Legacy half in
`js/src/00-bridge.js`: `sigmaTrack()` stamps who/where/when into one shared queue the React side drains,
and `showPage` is **wrapped once** so every page view (legacy nav, deep link, React nav) counts exactly
once. Instrumented actions: visit saved · cert issued · order approved (supplier + ספק ישיר) · EMS task
created/scheduled · stock report · feedback sent · notes imported · קיבוץ created · island mounts · and the
two DEAD-END signals adoption §5.2 wants watched daily (search with 0 results, sheet opened and abandoned).

**📈 שימוש page** (`app/src/islands/Usage.tsx`, ⋯ עוד → עידן only, or the `#usage` deep link): KPI strip,
person × page heat table (30 d, shaded with the primary token at four opacities), **actions per day bar
chart — the app's first use of shadcn Charts / Recharts**, top actions (7 d), pages nobody opened, median
seconds to the first primary action, "נראו לאחרונה", and the narrative עידן will be sent on Sunday.
Everything on screen comes from ONE pure `aggregate()` (`app/src/lib/usage.ts`). The island is a lazy
chunk (`ui/sigma-Usage.js`, ~400 kB with Recharts) that nobody else ever downloads.

**Weekly digest.** `usageNarrative()` (`app/src/lib/usageNarrative.ts`) → Hebrew sentences, system health
FIRST (a dead page / a failing search points at the product, not a person), never a ranking, no
failure adverbs. `push-send` mode **`usageDigest`** (deployed v10): gated on **Sunday 08:00 Israel** via
`israelNow()`, idempotent on the `usage-<yyyy>-w<ww>` tag in `push_log`, recipient FIXED server-side to
עידן, body = first 3 sentences + "עוד ב-📈 שימוש", action opens `#usage`; `force:true` is the smoke path.
The function carries a byte-identical COPY of the narrative module (Deno cannot import from `app/src`)
and `test-usage-track.mjs` fails if the two ever drift.

**Security.** `usage_events` is **write-only for the client**: INSERT for `authenticated`, and SELECT /
UPDATE / DELETE have no policy AND are revoked. Reads go through `usage_report(days, actor)`, a
SECURITY DEFINER RPC that refuses any actor but עידן (even עמיחי, an `app_admins` member). Verified in
prod per role: `authenticated` inserts, `anon` blocked, עידן reads, ניתאי/עמיחי refused (42501).

**Tests:** 51 new goldens — `app/src/lib/{usageNarrative,usage,track}.test.ts` (sentences character by
character, heat table / zero-use pages / last seen / median, flush timing + the offline drop) + 4 render
goldens in `app/src/islands/Usage.test.tsx` + the contract sweep `test-usage-track.mjs` (showPage wrapped
once, every legacy call typeof-guarded, the Edge Function copy identical, the RLS grants, tokens only).
Full suite **21 legacy runners + 306 vitest green**.

**One prod step open (עידן, after the merge):** schedule the cron job — `db/cron_usage_weekly.sql`
(`push-usage-hourly`, `5 * * * *`, `{"mode":"usageDigest"}`). Until it is scheduled nothing is pushed;
the page itself already works. Note also that `test-sigma-shell.mjs`'s "no supabase-js in the boot chunk"
check now looks for the LIBRARY rather than the bare string, because the tracker's lazy
`import('./supabase')` legitimately leaves a `./sigma-supabase.js` specifier in the boot chunk.

**Fix round 1 (review).** The `usageDigest` mode shipped with **no request-level auth**: anyone
holding the PUBLIC anon key could POST `{"mode":"usageDigest","force":true}`, skip both the Sunday
gate and the week tag, spam עידן's phone, and read every employee's weekly narrative — which names
people — straight out of the JSON response. Now: the mode requires **either** the `X-Cron-Key`
header matching a new `CRON_SECRET` secret (pg_cron; scheduled runs **only** — a cron key may never
`force`, because it sits in a readable SQL job body) **or** `emsValid(token)` **and**
`actor === 'עידן'` (the only caller that may `force` past the gate, and only `force:'resend'` skips
the already-sent tag, so a stuck cron or a replay cannot push twice). The response is
`{ok, tag, sent, lines}` — **never the sentences**. The decision is one pure function
(`app/src/lib/usageDigest.ts`, byte-identical copy in the function dir) with the four review cases
tested; verified live against the deployed v11: every anon-key shape, including the original
`force:true` attack, answers **401** and returns no narrative, while `attendanceCron` and
`feedbackNew` keep their contracts. `db/cron_usage_weekly.sql` now sends the header and
re-schedules the attendance job with it too, and documents the two prod steps (set `CRON_SECRET`,
then run the file).
**Ruling: analytics never stores text a user typed — no exceptions.** §7j's example quoted the
failed search terms; that is overruled, because a typed query is typed text whatever it happens to
contain. A search miss is now `searchMissTarget(q)` → `target = "results:0,len:<n>"`, and the
narrative counts misses ("החיפוש בקיבוצים נכשל 3 פעמים ולא החזיר תוצאה.") instead of quoting them —
belt and braces, it will not print a stored target even if an old or forged row carries text.
**Also:** the `pagehide` flush now goes out with `fetch(..., {keepalive:true})` so it outlives the
page. NOT `navigator.sendBeacon`, deliberately: sendBeacon cannot set headers, PostgREST needs
`apikey` + `Authorization: Bearer <the EMS-minted pass>`, and without the pass the insert arrives
as `anon` and RLS rejects it (a JWT in a query string is not something we do). The accepted loss —
browsers with no `keepalive` lose the last page's tail, ≤ 10 s of events — is written down in
`track.ts`. Standing rulings now live in `docs/integration-map.md` so the next task does not
re-litigate them. **Deferred to Task 18:** `usage_report(p_actor)` trusts a client-supplied name
(one shared `authenticated` pass), the same documented limitation as `feedback_admin_update`.
Suite after the fixes: **21 legacy runners + 317 vitest green**.


### [2.00 detail] 📣 תיבת רעיונות / באגים / תלונות + תמלול עברית
Task 6 of "סיגמה 2.00" (spec §7 Part F). New React islands `app/src/islands/Feedback.tsx` (⋯ עוד →
**📣 רעיון / באג / תלונה**, open to EVERY role incl. the viewer) and `FeedbackInbox.tsx` (admins only:
list, חדש/נראה/טופל, and **🐙 פתח כרטיס בלוח הפיתוח** for a bug → the `github` function's new
`createIssue` mode creates a CHILD of a Main Fields parent titled `[מודול] | [תת-תחום] | [תיאור]` in
Backlog, per the Git Ticket System rules; `listParents` feeds the parent picker). Voice is a **ladder**,
not platform detection: Web Speech `he-IL` live → MediaRecorder → private bucket `feedback-audio` →
new Edge Function **`transcribe`** whenever Web Speech is missing, refused, or silent for 3 s (Android
weak signal). `transcribe` tries the **self-hosted Whisper server first** (`SELF_WHISPER_URL/_TOKEN`,
`ivrit-ai/whisper-large-v3-turbo-ct2`, 25 s) and falls back to Groq `whisper-large-v3` unless
`GROQ_FALLBACK=off`; it deletes the recording on success and logs `transcribe_log`. New push mode
`feedbackNew` notifies עידן + עמיחי with an 80-char preview and never the author (anonymous stays
anonymous). DB: `db/feedback.sql` (`feedback`, `transcribe_log`, private bucket + insert-only policy),
applied and verified. Tests: 68 new goldens in `app/src/lib/{feedback,speech,transcribeChain}.test.ts`
+ 23 render goldens in `app/src/islands/Feedback*.test.tsx`; full suite 225 green.
**Fix round 1 (review):** `transcribe` now requires a valid EMS login and WHITELISTS the object
path (`<name>.<ext>`) — the first version blocklisted a literal `..`, which a percent-encoded
`%2e%2e/` walked straight past, so an anon caller could have had any object in the project
transcribed back to them; `push-send feedbackNew` is EMS-gated too (the public anon key must not
be able to push to anyone's phone); `github createIssue` requires `parent` server-side and caps the
body. The voice ladder became ONE pure state machine (`voiceNext`), which closes two ways the app
could hold two microphones at once (a live error left the 3 s timer armed; stopping during
`getUserMedia` orphaned the stream). `feedback` RLS is no longer `for all to authenticated`:
authenticated-only SELECT (no anon read — a complaint may be anonymous), INSERT for authenticated,
and **no UPDATE/DELETE at all** — the inbox goes through the SECURITY DEFINER
`feedback_admin_update(id, actor, status, github_issue)`, which checks the actor against a new
`app_admins` table. **Manual step left to עידן: `docs/whisper-server.md`** — run the container on the office server, publish
it over Cloudflare Tunnel, set the two secrets. Until then every transcription runs on Groq.
## [1.70] 2026-09-07 (on `feat/meter-burns-rel`, ships with 1.68-1.69) — 🔥 צריבות: writes mint the pass on demand + generator meter number with EMS lookup
עידן's smoke: saving a generator while signed in to the EMS said "not connected". Cause: burns writes required the
Supabase bridge pass to already be in memory, but the EMS-tab login reloads the page without minting one. Now every
burns write (`burnWriteHdr`) calls `window._sbBridge()` first, like the data router does. ⚡ assignment dialog: name +
שמור / הסר שיבוץ were already there; added a **"מס' מונה/בקר של הגנרטור"** field (prefilled when an existing generator
is picked) with **🔍 EMS** lookup (`GET /v1/meters?search=`, pick a hit) — saved on the generator's `device_serial`.
PURE `B.emsHitLines` tested; 27 suites green.

## [1.69] 2026-09-07 (on `feat/meter-burns-rel`, ships with 1.68) — 🔥 צריבות: live refresh from the EMS
עידן: "the seed is nice, but the update from the system is what matters." The seed is now only the bootstrap.
Opening the tab (per device, when the last pull is ≥12h old) or pressing **⟳ EMS** pulls the current generation meters
(`GET /v1/meters?roleCodes=20-24`, paginated ×200) + all solars (`GET /v1/solars`) through the existing `emsApi` proxy
with the signed-in user's EMS token, keeps only Landis E360 by `type.key`/`type.name` (`landis_e360pp|sp|ct`), and
upserts the EMS-owned columns by `meter_id` (`POST /rest/v1/meter_burns?on_conflict=meter_id`, merge-duplicates).
Tracking columns (status / burned_* / generator_id / note) are never in the payload, so field work survives; a meter
new in the EMS arrives as `pending`. Footer shows "עודכן מה-EMS <date time>"; toast reports N meters · M new.
Still read-only on the EMS. **DB:** `db/meter_burns.sql` + seed applied by עידן (268 / 261 solar / 85 CT verified),
plus new policy `meter_burns_insert` (authenticated) — migration `meter_burns_insert_policy`. Security advisors: no new findings.
PURE `B.emsMeterType / emsSolarNames / emsToBurnRows` covered in `test-meter-burns.mjs`; 27 suites green. Spec §7.
Ceiling (documented): meters that vanish from the EMS stay listed — add `seen_at` if it bites.

## [1.68] 2026-09-07 (on `feat/meter-burns-rel`, NOT yet on main) — 🔥 צריבות (meter burn tracker), rollout gated to עידן
New tab 🔥 צריבות: 268 Landis E360 generation meters (PP 176 / CT 85 / SP 7) grouped by kibbutz with
"נותרו X/Y" + progress bar (most-pending sites first); search (site / partial serial / address / solar system /
generator); one-tap ✅ נצרב / ⚠ בעיה (note prompt; empty note clears an issue); undo with confirm; multi-select →
bulk burn / ⚡ assign to generator (one site at a time, datalist, new name creates the row); CT tag with ratio +
warnings (no parent / ratio 1); burned CT styled 🟣 "מוכן לעיסוק" (display only — statuses stay pending/burned/issue);
linked solar systems per meter; meter card with EMS link + role code; generators helper table (device serial);
📗 Excel export (sanitized cells). **No EMS writes by design.** Module `js/src/24-meter-burns.js` (PURE block
tested by `test-meter-burns.mjs`), tables `meter_burns` + `generators` (`db/meter_burns.sql` + `db/meter_burns_seed.sql`).
**Why 1.68 and not 1.62/1.63:** the feature branch (10 commits, `c92a915`) was cut from a stale `dev` (1.57), so it
was squash-replayed onto `main` 1.67 (only build-stamp conflicts) to ship on top of site consolidation.
**Rollout gate (עידן, 2026-09-07):** `burnCanSee`/`burnCanWrite` = **עידן only** for now; the intended audience
(see = everyone but מתניה, write = אביאם/ניתאי/עידן/עמיחי) is kept in a comment in the module.
**DB:** migration + seed NOT applied yet (Supabase MCP `apply_migration` was blocked by the permission classifier
in this session) — see backlog for the exact steps. 27 suites green; gate verified in-browser on the worktree preview.

## [1.67] 2026-08-24 (RELEASED to main) — 🏗️ site consolidation: sub-site cards, EMS-link integrity, no more setup procedure
Groundwork before the operations-app pivot. Ground truth pulled live from the prod EMS DB
(`sites` + `employee_tasks`), not guessed — 59 EMS sites vs 54 cards.

**1. אור הנר unified.** It is ONE EMS site but had TWO cards (חשמל / גז) both pointing at the same
UUID, so its tasks rendered twice and neither card matched `CUSTOMER_CODES['אור הנר']` (both showed
"אין קוד"). Now one card, `⚡ חשמל + 🔥 גז`, code #915. Sheet rows 12/13 keep their old split names,
so `SHEET_NAME_ALIASES` folds them onto the unified card with row 12 as the save target.

**2. Five sub-sites got their own cards** — גשר השלום · שדה אליהו - חקלאות · מכללת ספיר ·
שלוחות ספק חיצוני · שער הגולן מחוץ למחלק. Each maps to its own EMS UUID, and that UUID was
**removed from the parent entry** (מעוז חיים and שדה אליהו were carrying two each), so no task can
render on two cards. Sub-sites show a `↳ parent` chip and are exempt from the customer-code badge.

**3. Backend integrity.** כפר עזה showed no EMS tasks because its site (`d1ed862f…`) existed all
along but was **missing from `KIBBUTZ_SITE_MAP`**; same for דביר (`52b24c7f…`). Both mapped.
`KNOWN_UNLINKED` pins the three cards that genuinely have no EMS site — **ניר עציון, עין דור,
דגניה ב** — and a contract test asserts nothing outside that list is unlinked.

**4. A region on every card.** The Sheet has **three** `שדה אליהו` rows, two region-less, and
last-wins was shadowing the good one — fixed so a region-less duplicate never overwrites a row that
has a region. `REGION_FALLBACK` covers the rest (דגניה ב, דפנה, the 5 sub-sites, אור הנר).

**5. The data-entry procedure is gone** — `proc-btn`, `toggleProcedure`, `[PROC_DONE]`
parse/serialize, the CSS, and the `🔵 פרוצדורת זרימה` KPI tile in `stats.html`. Legacy
`[PROC_DONE]` text in the Sheet is ignored on read and dropped on the next save; no migration.

**6. Live ("עלה לאוויר") cards lost the construction-process fields** — no `data-step`, no stepper,
no step label, no progress note, and the edit modal hides שלב נוכחי / הערת הקמה for them. Non-done
cards are unchanged.

`test-site-consolidation.mjs` (72 checks) + 24 sibling suites green. Verified in-browser against the
live Sheet: 58 cards, all with a region badge, 0 proc buttons, כפר עזה now renders its EMS tasks.
**Action (עידן):** create EMS sites for ניר עציון / עין דור / דגניה ב; delete the orphan Sheet row
13 (אור הנר גז) and the duplicate שדה אליהו rows.
Spec: [docs/superpowers/specs/2026-08-24-site-consolidation-design.md](superpowers/specs/2026-08-24-site-consolidation-design.md).

## [1.60] 2026-08-02 — 🎯 נוכחות is now the operations hub (visits editable there, one report, EMS push)
Per עידן: **everything is managed on the attendance page.** Five changes.

**1. Field days (יום שטח) are editable from נוכחות.** 1.59 only covered non-field rows; a field day is
derived from a VISIT, so it needed the visit editor. `openVisitFromAttendance()` resolves the visit
globally (`editVisit()` only sees the open kibbutz card), checks the same permission rule, opens the
kibbutz card and delegates to the normal editor. **One visit → opens directly; a day with two kibbutzim
→ expands so you pick which.** After saving, the snapshot is patched in place and the report re-rendered,
so the corrected day shows immediately. Fixing the visit fixes the attendance report — same record.

**2. A visit now remembers its EMS task.** It never did — the task was picked in-form and thrown away, so
"is this linked to EMS?" had no stored answer. Added `visits.ems_task_id` (**migration applied to
production**, mirrors `orders.ems_task_id`), mapped both ways, written **partial-safe** so an edit that
touches no EMS task can't blank an existing link.

**3. Editing a linked visit pushes an EMS comment.** `buildVisitEditNote()` diffs the visit and posts
e.g. "📅 תאריך הביקור תוקן: 3.8.2026 → 6.8.2026" plus the updated summary, via the offline-safe queue.
**Comment only — never a status or due-date PATCH** (a visit's date is not the task's due date; patching
it would silently move EMS planning). Returns nothing when nothing changed, and is skipped when the form
already has an EMS intent, so the task never gets a duplicate comment.

**4. דוח ביקורי שטח removed; the נוכחות PDF is the one report.** Visits are contained in attendance, so
the monthly PDF now carries full visit detail (contact, products, work-day marking) plus a
`📍 N ביקורים ב-M קיבוצים` total. Deleted `generateVisitsReport` + `buildVisitsReport` and the my-tasks
button. **Careful bit:** that modal also hosted the 🚚 delivery-cert picker, the issued-certs report for
accounting, and the visits Excel export — those were NOT deleted; they moved to a "🚚 תעודות משלוח וייצוא"
button on the נוכחות header (they work on a date range, so they keep their own dialog).

**5. The visit form no longer pre-fills today's date.** It opens empty, and `saveVisit` now **refuses**
an empty date instead of silently falling back to `new Date()` — that silent fallback was the actual
source of mis-dated visits, so clearing the default alone would only have hidden it. The quick-FAB is
unaffected (it injects its wizard-chosen date after the clear).

`test-attendance-hub.mjs` → 33 green; full suite 18/18. Verified live: 03.08→06.08 correction saved as an
update (`isNew:false`), EMS comment landed on the stored task, attendance row moved, visit count unchanged
(no duplicate); empty-date save refused; zero דוח ביקורים buttons left; PDF carries contact/products/
totals; console clean. Spec: `docs/superpowers/specs/2026-08-02-attendance-hub-design.md`.
**Still open:** no month-lock — a month already sent to accounting can still be edited.

## [1.59] 2026-08-02 — ✏️ workers can now FIX an attendance report they already submitted
**Asked: "can a worker update the date of an attendance entry?" Answer was no — not the date, not the
type, not the note.** `saveAttendance()` always POSTed without an `id`, so every save was an INSERT, and
the monthly table rendered read-only rows (only the `+` detail toggle). Worse, re-entering the day did
**not** fix a wrong date: `mergeAttendanceByDate()` groups by calendar date, so the mis-dated row
survived *next to* the corrected one and both showed up in the report and the PDF. The only remedy was
editing the Supabase row by hand.

**No backend work was needed** — the write router (`01-data.js`) already upserts `attendance` on `id`, so
POSTing the usual body *with* an id PATCHes that row (same create-or-edit pattern `writeVisit()` uses).
The gap was purely client plumbing: the row `id` was being dropped in `renderAttendanceReport()`'s
mapping and again in `mergeAttendanceByDate()`. Both now carry it, which lights up an **✏️ on each
non-field row** (placed inside the existing last cell, so the detail row's `colspan=5` stays valid).
✏️ opens a small dedicated modal — date + day type + the "אחר" note — and saves with the id.

**Permissions (per עידן):** each person edits **their own** entries; **עידן + עמיחי may fix anyone's**;
viewer none (and every write is already hard-blocked for viewers at the single choke point). **Edit-only,
no delete** — a wrong date is fixed by changing the date. `person` is always resent unchanged, so an edit
can never reassign whose day it is; the date is noon-anchored so a timezone offset can't roll the day back.
**יום שטח is deliberately not offered** — a field day is a VISIT, edited through the visit form.

`test-attendance-edit.mjs` → 28 green (full permission matrix incl. viewer-beats-admin, local-date
formatter vs the toISOString day-shift bug, payload carries id + preserves person, note dropped when
leaving "אחר", id-threading regression guards, field rows carry no id, column/colspan contract). Full
suite 17/17. Verified live: mis-dated חופש moved 07.08→09.08, **row count stayed 3 — no duplicate**;
עידן/עמיחי see ✏️ on ניתאי's rows, מתניה and viewer see none; forcing `openAttEdit()` from the console as
a viewer/other-person is refused; console clean.
Spec: `docs/superpowers/specs/2026-08-02-attendance-edit-design.md`.

## [1.58] 2026-08-02 — ✅ "המשימות שלי": the אחראי picker now filters the VIEW, defaulting to yourself
The top-row אחראי picker in המשימות שלי used to only feed the report buttons — the task list below it
always showed the logged-in user's own tasks, so there was no way to look at someone else's workload
in the UI. The picker now drives the list too: `renderMyTasks()` resolves a `who` from the picker and
filters all three sources on it (EMS assignee, kibbutz-owner, and the status/expectedTask "- name"
lines). **Default: the picker auto-selects the logged-in user**, so everyone still lands on their own
tasks; the heading switches to "המשימות של &lt;name&gt;" when viewing someone else. The placeholder option
was relabelled `-- המשימות שלי --` (it resolves to self), and the label now says it filters the view.
No new data exposure — the report buttons already produced any person's task list for every user.
Graceful: a user who isn't one of the options (e.g. viewer) falls back to their own tasks.
`test-mytasks-filter.mjs` → 14 green (default-per-person sweep, explicit pick wins, placeholder
resets to self, unknown-user fallback, no-picker fallback, + regression guards that the three filters
key off `who` and not `me`). Full suite 16/16 green. Verified live in the browser: אביאם defaults to
אביאם/יגור, switching to ניתאי re-renders to דגניה+שדה אליהו, אליה shows the empty state, console clean.
## [1.59] 2026-07-19 — 🔗 kibbutz↔EMS site integrity (spec A of the EMS-linking batch)
Fixes the kibbutz→EMS-site linking that produced wrong-site / missing tasks (reported for דפנה, שלוחות).
- **Exact-match resolver.** `emsSiteIdForKibbutz` now does an exact normalized-name match against live
  `/sites`, falling back to the curated `KIBBUTZ_SITE_MAP` offline. The old **fuzzy `indexOf` containment
  match is gone** — that was silently resolving to the wrong site.
- **`kibbutzHasSite(name)` gate** (sync) backs both a **⚠️ "לא מקושר ל-EMS" indicator** on site-less kibbutz
  cards and a **hard block** on every task-creation path: kibbutz-modal "new EMS task" + customer-order
  approval (`approveCustomerOrder`). No more silent site-less/dead-lettered tasks.
- **Data corrections (confirmed from live EMS `ems_cache`):** `KIBBUTZ_SITE_MAP` — fixed שלוחות's UUID
  (was a wrong site), added דפנה + קיבוץ ניצנים. `kibbutz_details` (Supabase) — cleared שלוחות's wrong
  "שלטרון" entity; added דפנה + קיבוץ ניצנים rows. In-browser smoke caught a card-name/site-name mismatch
  (card "קיבוץ ניצנים" vs site "ניצנים") → map keyed to the card name.
- **עידן-only linkage audit** ("🔗 בדיקת קישור אתרים") in the EMS tab — every kibbutz × resolved site × ✅/⚠️.
- **Still flagged for עידן to resolve in EMS** (no known site UUID; auto-resolve via live match when a real
  EMS site with the same name exists): כפר עזה, ניר עציון, עין דור, דגניה ב, דביר.
- Tests: `test-site-resolver` (8) · `test-site-map` (4) · `test-site-indicator` (2) · `test-site-block` (3) ·
  `test-order-site-gate` (3) · `test-site-audit` (3) — all green; regressions (dropship/order-patch/visit-cert)
  green. Bundle boots clean (no console errors), 5 ⚠️ chips render correctly. Spec:
  `superpowers/specs/2026-07-19-kibbutz-site-integrity-design.md` · plan: `superpowers/plans/2026-07-19-kibbutz-site-integrity.md`.
  On `feat/kibbutz-site-integrity` — pending dev→main. **Next in batch: D (delivery-note overhaul), B, C.**

## [1.54] 2026-07-16 — 🔴 attendance missing days as red table rows + accumulating 🔔
Per עידן (live screenshots): the top chip block was replaced — missing weekdays now render as **red
rows inside the attendance table** (❌ חסרה נוכחות), each with a **🔔 per row** (viewer+עידן). Every
click ADDS that day to one accumulating notification per person+month (server tag replaces → the
worker sees a single notification listing all clicked days; ✅ marks sent, re-click resends the set).
Also cleaned conflict markers that had slipped into CHANGELOG/INDEX during the parallel-session merge.
test-attendance-push.mjs → 10 green (accumulation, dedupe, gating); full 15-suite green.
**Pending: dual-mode `push-send` redeploy (עידן approval) — deployed v2 is orders-only.**

## [1.50] 2026-07-16 — 📅 attendance-reminder push (viewer-triggered), unified with order push
`feat/attendance-push` merged to dev then shipped. The viewer (הנהלת חשבונות) sees a field worker's
**missing weekdays** flagged in the attendance report (red chips) + a **🔔 בקש עדכון נוכחות** button →
a sticky push (`requireInteraction`) to that worker asking them to update. Merge reconciled the two
push flows that had grown in parallel: the shipped **1.48 order-approval push** and this reminder now
share **one client file** (`22-push.js`) and **one Edge Function** (`push-send`, dual-mode:
`{event,orderId,actor}` for orders, `{mode:'attendanceReminder',person,dates}` for attendance). Dropped
the attendance branch's duplicate subscribe/opt-in code and its **second VAPID keypair** — everything now
uses the single live keypair (`BFIsMdmb…`), so both flows deliver from the same server secret. Recipient
allowlist + notification text are fixed server-side. `test-attendance-push.mjs` (8, golden fixtures) +
full 15-suite regression green. **Production still needs (עידן):** attendance reminders reuse the
already-deployed `push-send` + `push_subscriptions`; redeploy `push-send` with the dual-mode code.

## [1.48] 2026-07-16 — 🔔 Web Push for order approvals (Android) + iPhone in-app fallback
(Shipped by a parallel session; logged here for continuity.) Native Web Push: `push_subscriptions` table +
`push-send` Edge Function, fired by the client after create/approve. Routing mirrors the app's approval
rules (customer→אביאם/ניתאי, supplier ≤10→אביאם / >10→עמיחי; approved→group minus approver/creator).
Android/desktop get OS push; iPhone/unsupported keep the in-app order modal. `test-push.mjs` green.

## [1.50] 2026-07-16 — 🔔 push-notification sent-log (admin "התראות" tab)
עידן-only screen listing every Web-Push that went out. `push-send` now records one `push_log` row per
recipient (status sent/failed/expired, denormalized order/where/actor/title — non-fatal on insert
error). New module `23-push-log.js` renders a read-only table + summary tiles (סה״כ/נשלחו/נכשלו/מנוי
מת), newest 200. Nav: 🔔 התראות tab gated to `isIdan()`. DB: `db/push_log.sql` (RLS: anon read,
service_role insert). Edge fn redeployed. UI verified in-browser; live `push_log` REST read returns 200.

## [1.49] 2026-07-16 — 🔄 force-refresh phones on every deploy
`build.mjs` stamps a fresh SW cache name (`sigmatec-ops-<ver>`) into `sw.js` each build → a new SW
installs on deploy, `skipWaiting`+`clients.claim`, and a `controllerchange` listener in `index.html`
reloads open PWAs once with fresh assets. Verified end-to-end (rebuild → SW update → auto-reload).

## [1.47] 2026-07-16 — 🏭 drop-ship customer orders (ספק ישיר) + supplier datalist
Per עידן: a customer order can now be supplied **directly by the supplier** — in the אחראי על
האספקה picker choose "🏭 ספק ישיר" (stored as `assignee`, no schema change); the supplier field
appears and saves on the order. Approving such an order **does not touch stock and opens no EMS
task** — it just closes the order (`supplied`) + linked requirement. Order row shows
"🏭 ספק ישיר · <ספק>". Also: the ספק field (supplier orders + drop-ship) is now backed by a
`<datalist>` of every supplier name used on past orders — closed value range, typing a new name
adds it. `test-dropship.mjs` green + full regression suite green; manual smoke on dev preview
(new option, supplier field toggle, datalist populated).

## [1.46] 2026-07-16 — 🎨 color-banded Excel rows + viewer legend removed
Per עידן: multi-row records in the Excel exports are now easy to track — every source record
(visit / delivery cert) gets **one background color for all its exploded rows**, cycling 6 soft
pastels when the record changes; header row styled navy. Enabled by swapping the vendored lib to
**xlsx-js-style 1.2.0** (SheetJS 0.18.5 + cell-style write; same lazy-load path/size class).
Builders emit `groupKeys`; writer bands rows (incl. empty cells). The ℹ️ מקרא צבעים collapsible at
the bottom of the home page is hidden for the viewer role. `test-exports.mjs` → **24 green**
(+groupKeys contract, band-per-record, style round-trip); regressions green; verified live in the
worktree preview (legend hidden, banding colors asserted per row).

## [1.45] 2026-07-16 — 👁📗 viewer rework: reports hub on home + read-only modules + Excel exports
The viewer role's home is now just the navy header + a **📊 הפקת דוחות hub card** — every aggregate
report (ביקורי שטח / נוכחות חודשית / תעודות משלוח / סיכום תעודות / מלאי ×2) producible from one place
as 📄 PDF (existing flows) or **📗 Excel**. Excel = real `.xlsx` via vendored SheetJS (lazy-loaded on
first click): typed cells (dates/numbers), one value per column, multi-item records exploded to a row
per item, no multi-line cells, RTL sheet + auto-filter. 📗 buttons also added inside the modules,
visible to **עידן + viewer only**. Viewer modules (מלאי/נוכחות/יומן) stay browsable but strictly
read-only — transfer/adjust/new-order/new-product/order-row/returns/products actions hidden (writes
were already router-blocked); משימות nav hidden. New `js/src/21-excel-export.js` (pure builders +
writer + gate), `test-exports.mjs` (21 checks: golden fixtures, column contract, edge cases, SheetJS
round-trip incl. mojibake canary, role matrix) — green with all regression suites. Built on
`feat/viewer-reports-excel` per the new branch workflow, merged `b34ceb4`.
**Manual smoke (per methodology): pending עידן opening the downloads in real Excel on dev.**

## [1.44] 2026-07-16 — ✏️ editable priority on dev cards (auto-saves to GitHub)
The priority chip on every dev card/tree-row is now a native `<select>` (`devPrioControl`). Picking a
tier auto-saves to the GitHub Project **Priority** field and repaints (optimistic; reverts + alerts on
failure). Server: `setProjectStatus` generalized to `setProjectField(fieldNameRe, target, optionReFor)`
— handles both Status and the new **`mode:"setPriority"`** (empty label → clears via
`clearProjectV2ItemFieldValue`). `priorityRegexFor` maps the Hebrew tiers to the project's own option
names. Edge fn redeployed. `onclick/onmousedown stopPropagation` so opening the picker doesn't toggle
the row. Needs the token's project **write** scope (same as the status-push).

## [1.43] 2026-07-16 — 🗂️ dev board rows follow GitHub Project order
Status-board columns were re-sorted by priority; now cards render in the **GitHub Project board order**
(`t.pos`, the projectV2 items order captured in the `github` edge fn). Tickets not on the board fall to
the end (pos=1e9). ⚠️ Requires the `github` edge function redeploy to take effect (adds `pos` to the
payload). ponytail: pos = the project's global item order — the closest the API exposes; per-column
board drag-order isn't queryable.

## [1.42] 2026-07-16 — 👁️ orders rows: clamp long notes/items (click to expand)
Long הערות/פריטים made order rows enormous and hard to scan. The הערות and פריטים cells now clamp to
2 lines (`.clamp-cell`, CSS `-webkit-line-clamp`); clicking a cell toggles `.expanded` to reveal the
full text. Pure CSS + inline toggle, no JS state.

## [1.41] 2026-07-15 — 🔒 visit-summary cert enforcement (יישור קו תעודות↔ביקורים)
עידן's rule: equipment supplied in a visit MUST have an issued delivery cert. The chain is
order→EMS task→visit summary, so the gate lives at the visit summary; standalone certs only from
the certs registry.
- **The gate:** saving a visit with supplied products requires a cert in status **נופקה** (active)
  linked to the visit. New visits get a pre-minted id (`visitDraftId`) so the cert issued from the
  form links BEFORE the visit exists; the save carries the same id (+`isNew` for created_at).
  Status chip in the form: "✅ תעודה N נופקה" / "❌ טרם הופקה". Statuses: טיוטה = unnumbered
  print (not persisted) · נופקה = issued (active) · מבוטלת = cancelled — only נופקה unlocks the save.
- **Planner-caught fix (Opus):** the gate does NOT retroactively block edits of visits that already
  had documented products (legacy records editable); it applies to new visits and to edits that ADD
  products where none existed. Also: cancelling/reissuing a cert invalidates the session issued-cache
  so the gate can't pass on a cancelled cert.
- **Issue-path consolidation:** 🚚 removed from order rows + EMS task detail (flow passes through the
  visit anyway); "+ תעודה חדשה" added to the certs registry — the only standalone path (hidden from
  viewer). Registry shows "✅ נופקה" on active rows.
- **Tests:** 3 new suites — `test-visit-cert-gate.mjs` (8: block/mint/unlock/link/legacy-edit/add-gate/
  no-products/cleanup), `test-visit-writevisit.mjs` (6), `test-cert-removals.mjs` (5, incl. exactly-one
  standalone entry point). All 10 suites green (~163 checks). Live-verified (block→issue→save, id linkage).
  Note: the executor agent hit the org monthly spend cap mid-run — Fable completed the execution per
  Opus's plan directly.

## [1.39] 2026-07-15 — ⚡ quick date filters in the certs registry
עידן: same quick-range buttons as the visits report, in מלאי → תעודות משלוח — 📅 חודש נוכחי (default)
· ⏪ חודש שעבר · 📍 7/30 ימים · ∞ הכל. `certSetRange()` mirrors `setReportRange` math (data-range
matching scoped to the section; 'הכל' pins 2000-01-01 explicitly because an empty from re-defaults to
the current month); manual date edits clear the active chip. Built under the full model pipeline —
Fable plan → Sonnet implementation → **Opus test PLAN → Sonnet executor loop** (new step per עידן):
12 new checks, green in one iteration; suites now total **144** (101+4+6+33). Live-verified.

## [1.38] 2026-07-15 — 👁 viewer v2 (attendance-all/inventory/certs read-only + monthly summary) → RELEASED to main
עידן's viewer redefinition, built on the new model split (planning Fable · implementation Sonnet ·
testing Opus): the view-only user now sees **attendance of every employee that has attendance data**
(person toggle = ATT_PEOPLE ∪ distinct attendance persons, auto-grows), **inventory** (stock views +
the certs registry; every write still hard-blocked at the router), **delivery certs read-only**
(👁 view/print + 📁 Drive only — no issue/reissue/cancel/send buttons), statistics + potential
customers (were never gated). Can download attendance PDFs and pull existing certs.
- **📄 סיכום חודשי** button in the certs tab — the by-kibbutz what-was-supplied table with per-item
  totals over the tab's date range (defaults to the current month); `certRangeReport` refactored to
  `certRangeReportRange(from,to)` + wrappers (visits-modal button unchanged).
- **Tests (Opus): 131 green** — delivery-cert 88 (+10 viewer-actions/monthly-report; also fixed a
  latent harness gap: `isViewer` wasn't injected, so viewer paths were untestable before),
  attendance-toggle 6 (new), viewer-gate 4, PDF 33. Live viewer sweep passed (nav, read-only certs
  tab, monthly button, attendance toggle+PDF, write block).

## [1.37] 2026-07-15 — ☁️ Supabase-MCP setup complete + monthly Drive ETL redesign
The Supabase MCP is connected — Claude now runs SQL directly. **All pending DB setup executed and
verified live:** 4 migrations applied (signature, status, drive, site_contacts — tracked in the
migrations table), **site_contacts seeded (64 contacts / 37 cards, deduped)**, E2E plumbing round-trip
(insert → number assigned → signature/status/drive patches → cleanup), **sequence reset to 1001** (two
numbers had been burned by earlier RLS-rejection tests). Security advisors: only the app's known
intentional `authenticated=true` WARNs — no new findings.
- **ETL redesign (עידן):** PDF snapshots now LIVE IN SUPABASE for the running month; Drive upload is
  **monthly on the 15th** (July's certs → Drive on Aug 15). `archive-certs.gs` rewritten:
  `archiveDueCerts()` (monthly trigger, archives all fully-ended months) + **`archiveMonth('YYYY-MM')`**
  for quick manual upload of a stored month. After archiving: the app keeps the exact preview
  (re-rendered from the row) and the overlay/registry show **📁 הקובץ בדרייב** (URL-guarded to
  drive/docs.google.com only).
- **📋 Drive plan SAVED, setup deferred** (per עידן): when ready — paste `appsscript/archive-certs.gs`
  in the company Apps Script, set SUPABASE_URL + SUPABASE_SERVICE_KEY Script Properties (rotate the
  service key then), run `setupArchiveTrigger()`. Until then certs simply accumulate in Supabase
  (small rows; doc_html ~35KB each) — nothing blocks, nothing breaks.
- Live-verified against prod: kibbutz_details prefill (גניגר → אורות גניגר), site_contacts anon read
  returns 0 rows (PII sealed), drive-button URL guard rejects non-Google URLs.

## [1.36] 2026-07-15 — 📤 cert sharing (contacts/email/WhatsApp) + 👁 preview + 🔗 view link + 📁 Drive ETL
עידן's asks: EMS comment on cert issue (file attach impossible → link), a contact bank per site
(EMS users: מנהל אתר/מנהל תפעול), send by email/WhatsApp, preview without downloading, preview ≡ output
everywhere, and a Drive ETL so PDFs never load the free Supabase tier.
- **One generator = guaranteed parity:** `certDocHtml(cert, {screen})` serves print, in-app preview,
  and the public view link — identical content, only the tail differs (auto-print vs floating 🖨️ FAB).
  Byte-identical-prefix asserted in tests.
- **🔗 Public view route** `?cert=<uuid>` (share-link target, canonical prod base): renders the stored
  cert exactly (watermark included), print/save button, unguessable uuid. Bug found+fixed in live
  testing: the EMS re-login modal leaked over a recipient's view (app timer survives document.write) —
  `_certViewMode` guard in `emsRequireLogin`.
- **👁 Preview overlay** (iframe, no popup/download — mobile-friendly): from the edit modal (as draft,
  pre-number) and from the registry (👁 הצג replaces the print-window; printing happens from the overlay).
- **📤 Send panel:** `site_contacts` table (**seeded from EMS `users`+`user_sites`, roles
  site_manager/operations_manager — 66 contacts / 37 cards**; PII → authenticated-only RLS read, seed
  kept out of the repo at `Documents\seed_site_contacts.sql`). Multi-select → ready mailto; 💬 wa.me per
  contact; 🔗 copy link. Auto-opens after issuing (the field-flow next step). Message carries the view link.
- **EMS auto-comment:** cert issued from an EMS task → comment on the task (number, signer, view link);
  live or queued.
- **📁 Drive ETL** (free-tier protection): issue stores the frozen printable snapshot (`doc_html`) →
  hourly `appsscript/archive-certs.gs` under the company Workspace converts to PDF, files in
  Drive `תעודות משלוח/YYYY/MM`, **clears doc_html** + stamps `drive_url` (📁 button in the registry).
  service_role key lives ONLY in Apps Script Script Properties. Failed rows retry next run (no orphans).
- **Tests (Sonnet-high): 113 green** — unit 76 (+parity, share text, mailto building, EMS-comment,
  route guard incl. not-found, fresh-cert registry) + viewer-gate 4 + PDF-markitdown 33. Mobile sweep
  clean (modal/overlay/signature/send at 375px, zero small targets, no overflow).
- **⚠️ Pre-release setup:** run `db/site_contacts.sql` + `db/delivery_certs_drive.sql` (+ the two
  earlier pending: signature, status) + seed `Documents\seed_site_contacts.sql` + Apps Script setup
  (paste `archive-certs.gs`, 2 Script Properties, run `setupArchiveTrigger()`).

## [1.32] 2026-07-15 — 📱 cert mobile pass + 🚫 cancel/reissue-correction flow [⚠️ needs db/delivery_certs_status.sql]
עידן's asks: full phone-comfort for the cert flow (issue/view/edit/sign, nothing crashing or overlapping)
+ how to handle a cert that was issued and then needs a correction.
- **Correction flow (the answer to "הפיק ואז נדרש שינוי"):** certs are never deleted — **📝 הפק מתוקנת**
  on any active cert (מלאי → תעודות משלוח) opens it for editing with the STORED customer/items (not the
  lookup), issues a NEW numbered cert, and **auto-cancels the original** with a `replaced_by` pointer
  (best-effort; failure leaves it active + cancellable manually). **🚫 בטל** = manual cancel (confirm-gated).
  Cancelled certs: dimmed + strikethrough in the registry, big **מבוטלת watermark** + "הוחלפה בתעודה
  מס' N" on reprint, listed-but-not-counted in the accounting range report. New `status`/`replaced_by`
  columns + update policy — **run `db/delivery_certs_status.sql`**. Router: `deliveryCertCancel` type.
- **📱 Mobile pass (375px, live-verified):** customer grid stacks to 1 column (`.cert-grid` media rule);
  all cert-modal touch targets ≥40px (item ✕ buttons were 21px, date input 25px — fixed via inline
  min-heights + `#certModal input/textarea` CSS rule); signature canvas 342×177 with reachable buttons;
  modal fits viewport, zero horizontal scroll, zero overlapping controls (the sticky action bar is the
  app-wide by-design pinned footer). Signature flow verified end-to-end at phone size.
- **Tests (Sonnet-high):** unit suite → **55 checks** (+14: cancelled watermark/note, reissue prefills
  from stored snapshot, reissue→issue auto-cancel POST order incl. replacedBy, confirm-gated manual
  cancel, registry rendering of cancelled vs active rows). Total **92 green** (55+4 viewer+33 PDF), no app bugs.

## [1.29] 2026-07-15 — viewer PIN → 0540 + full Sonnet-high verification pass (78 checks green)
- **Viewer PIN changed to `0540`** (per עידן — same as the legacy team PIN; const in `15-login-gate.js`).
  Live-verified: old code rejected, 0540 enters as צפייה/viewer.
- **Verification pass (Sonnet high):** `test-delivery-cert.mjs` extended to **41 checks** (+12: address
  defaults to site name, full issueDeliveryCert persist+print flow incl. signature payload, invRenderCerts
  table render, certReprint snake_case mapping + no-network replay); new **`test-viewer-gate.mjs`**
  (4 checks: wrong-PIN reject, 0540 accept incl. trimming, storage keys, reload). Plus the 33 PDF-markitdown
  assertions. **78/78 green, no app bugs.**
- Hardening nit from the pass: the one unescaped interpolation in `invRenderCerts` (DB-generated `c.id`
  in the reprint onclick) now escaped like every other field.

## [1.27] 2026-07-15 — ✍️ on-the-spot signature + certs management tab + address default [⚠️ needs db/delivery_certs_signature.sql]
עידן's follow-ups: (1) cert address should default to the site name from the DB; (2) the technician
hands the phone to the recipient who types their name + signs on-screen → embedded in the PDF and
saved; (3) a management page of all issued certs inside מלאי.
- **Address default:** customer block address = `kibbutz_details.address || site name` (EMS has no
  address column, so the site name doubles as the delivery address).
- **✍️ Signature pad:** "חתימת מקבל במקום" in the cert modal → full-screen pad (name + finger-drawn
  canvas, DPR-scaled, pointer events, clear/confirm; confirm requires actual ink). Stored as a PNG
  data-URL; the doc shows the recipient name bold + the signature image ON the signature line; unsigned
  certs keep the blank lines. Persisted via new `recipient`/`signature` columns — **run
  `db/delivery_certs_signature.sql`**; the client omits the fields when unsigned, so unsigned certs
  keep working before the SQL runs (signed inserts fail politely → issue as draft until it runs).
  Reprint sanitizes stored signatures (data-URIs only).
- **מלאי → 🚚 תעודות משלוח tab:** all issued certs (number, date, customer, items, source, issuer,
  signed-by) with date-range (defaults to current month) + text search, and **🖨️ הצג/הדפס** that
  re-renders the stored snapshot exactly, signature included, without consuming a number. Fetches
  only while the tab is open.
- Unit suite extended to 29 checks (signed/unsigned rendering + stored-signature sanitization). GREEN.

## [1.26.x] 2026-07-15 — cert test automation (green) + kibbutz_details seed generated from EMS
עידן's /loop ask: verify every cert trigger point + the edit flow with test automation until bug-free.
- **`test-delivery-cert.mjs`** — 26 checks (DOM-stubbed): escaping, doc generation (numbered/draft,
  totals, no-price, XSS-escape, logo), prefill from kibbutz_details (hit+fallback), **edit roundtrip**
  (date/customer/items; empty/zero rows excluded), EMS description parsing, visit/order mapping. GREEN.
- **`test-cert-pdf.mjs`** — end-to-end print pipeline: certDocHtml → headless Edge → PDF → **markitdown**
  extraction; 33 assertions (number vs טיוטה, quantities+total, item names, both ח.פ., email, date,
  no ₪/$, exactly 1 page). Handles the Hebrew reversed-glyph extraction artifact. GREEN.
- **Live browser sweep** (production data, all 5 triggers): visit form · saved visit (real כנרת visit) ·
  EMS task (parsed 2 items from description) · customer order (real אלומות order, 3 items) · report
  picker (29 in-range visits) + full in-modal edit roundtrip. ALL PASS; no app bugs found.
- **kibbutz_details seed** — generated from the prod EMS `sites` table (read-only user): 47 kibbutz
  cards keyed by KIBBUTZ_SITE_MAP; swapped company_name/company_id rows auto-corrected; להשלים/test
  placeholders blanked (6 kibbutzim blank → editable on the cert). Kept OUT of the public repo (real
  customer ח.פ./contact data) — delivered at `C:\Users\idann\Documents\seed_kibbutz_details.sql`;
  ⚠️ needs עידן to run it in the Supabase SQL editor (kibbutz_details writes are authenticated-only).

## [1.26] 2026-07-14 — cert shapes redesign + 👁 view-only reports user (viewer role)
עידן's follow-ups on 1.22: fresher shapes (text layout approved), DB setup finished, and a view-only
user for internal reports (הנהלת חשבונות וכד') — no editing, only attendance/visits/cert reports.
- **DB verified live:** עידן ran `db/delivery_certs.sql` — anon read 200 on both tables, anon insert
  correctly rejected (42501) → numbering engages on the first cert issued from a logged-in session.
  `kibbutz_details` seeding from the EMS `sites` table still pending (needs DB access — see backlog).
- **Cert shapes redesign:** solid circles → brand **gradient frame strips** (top 3.5mm, bottom 2mm,
  dark-teal→teal→lime), a **ring + gradient-blob cluster** top-left, small teal ring top-right, subtle
  echo dots bottom-left (clear of the footer). Verified single-page via headless-Edge print-to-PDF.
- **👁 Viewer role (`role='viewer'`, user "צפייה"):** new "כניסה לצפייה בלבד (הפקת דוחות)" entry on the
  EMS login gate — PIN-based (const `VIEWER_PIN` in `15-login-gate.js`, currently **6210**), no EMS
  account needed. Gets: kibbutz cards (read), visits report, **attendance reports incl. the
  אביאם/ניתאי person toggle** (was isIdan-only), cert **range report**. Blocked: **every write** —
  hard guard in the Supabase router (one chokepoint, toast "משתמש צפייה — אין הרשאת עריכה") +
  `checkEditPermission()` false + **cert issuing blocked** (consumes a number; range report stays open).
  Hidden: inventory/staff/dev navs, quick-visit FAB. Returning viewer is NOT nagged by the EMS
  re-login modal. Badge shows 👁 + `user-viewer` body class.
- **Fix (all roles):** the quick-visit FAB showed for everyone on initial load until the first page
  switch re-ran the gate — now gated at init too (`initVisitFabDrag`).

## [1.22] 2026-07-14 — 🚚 delivery certificates (תעודות משלוח) [⚠️ needs db/delivery_certs.sql + kibbutz_details seeding]
עידן's ask: issue a branded PDF delivery certificate (like the iCount sample, cert 6210) from anywhere
equipment leaves — items + quantities, **no prices**, signature line, Sigmatec logo colors, editable
before issuing. Own numbering series (explicitly NOT continuing iCount); accounting copies the data
monthly, grouped by kibbutz.
- **New module `js/src/20-delivery-cert.js`** (+`20-delivery-cert-logo.js` — the logo extracted from the
  official PDF as a data URI). Flow: trigger → `openDeliveryCert(prefill)` editable modal (customer block,
  date, item rows with catalog datalist, notes) → `issueDeliveryCert()` persists to Supabase
  `delivery_certs` (running number from **1001**) → print window → browser-native **Save as PDF**
  (RTL-safe, zero PDF libs; window opened synchronously so popup blockers don't bite). If the insert
  fails (offline/sb=0/table missing) the cert is issued visibly as **טיוטה** without consuming a number.
- **The document**: A4, brand circles (lime/teal/dark-teal) mirroring the sample, logo, company block
  (ח.פ. 515923084 etc.), customer block, פירוט/כמות table, green "סה"כ פריטים" band, notes,
  שם המקבל + חתימה lines, footer. Verified via headless-Edge print-to-PDF — single clean page.
- **Trigger points (all prefilled):** visit form (checked products) · last-visit box + history rows (🚚,
  shown only when the visit has items) · visits-report modal ("🚚 תעודת משלוח מביקור" picker of in-range
  visits with items) · EMS task detail (items parsed from the "• name ×qty" description lines of
  אספקת-ציוד tasks) · customer orders in the orders table (🚚 per row).
- **Accounting report:** "📄 דוח תעודות משלוח" in the visits-report modal — issued certs in the chosen
  range **grouped by kibbutz** with per-item totals per kibbutz, print/PDF via the same pathway.
- **Data:** `db/delivery_certs.sql` (NOT yet run) — `delivery_certs` (immutable: insert-only RLS, anon
  read) + `kibbutz_details` (kibbutz → legal name/ח.פ./address/contact; **to be seeded from the EMS
  `sites` table** — needs a DB session with `SIGMATEC_DB_READONLY_PASSWORD`; until seeded the customer
  block simply starts blank and is editable). Router: new `deliveryCert` write type in `01-data.js`
  (gets the auth re-mint + 401-retry for free) + `window._sbCertGet` read handle.

## [1.20] 2026-07-06 — order parsing: E360 default rule + order assignee (עידן) [⚠️ needs parse-order redeploy + orders_schedule_fields.sql]
Real misparse (עידן's kibbutz email, Groq path): "4 מונים תלת פזי + מונה תלת פאזי משנה זרם" returned
4× Satec EM133 instead of 4× מונה Landis+Gyr E360PP + 1× E360CT. Business rule clarified: **Satec=EM133
only when סאטק/133 is explicit; the GENERAL default for brand-less meters is Landis E360 (PP)**.
- **Learning loop verified live:** the manually-corrected order was captured in `parse_corrections`
  (raw email → 4×PP + 1×CT + 1×Cellcom Sim) — feeds every future parse as a few-shot example.
- **AI glossary (`parse-order/index.ts`)**: Satec alias reworded (explicit-only), new default-meter
  alias → מונה Landis+Gyr E360PP, "מונה תלת-פאזי משנה זרם" added to the E360CT alias, prompt now
  states the default rule + that one email can carry both PP and CT lines. **Needs redeploy.**
- **Offline matcher (`07-orders.js`)** aligned: 'משנה זרם' (spelled out) → E360CT; brand-less generic
  meter ask → E360PP default (a CT match alone doesn't suppress it); qty anchor prefers the
  number-adjacent "מונ" after "סה"כ" (explicit total beats per-line partials); the EM133-משנ"ז variant
  now requires BOTH contexts (סאטק/133 AND משנז) so "5 סאטק 133"/"2 משנז 250" no longer pull it in;
  a leading model-number (133/250/400/485…) that appears in the product's own name is never trusted as
  a quantity. Verified in-browser: the real email → 4×PP(confident)+1×CT(flagged), all regression cases green.
- **Order assignee (עידן + עמיחי — 1.21 widened the gate):** new "👤 אחראי על האספקה" picker on customer orders (אביאם/ניתאי/עמיחי,
  default = the approver). On approval: stock deducts from the **assignee's** bag (they physically supply)
  and the EMS task opens **assigned to them**; movement `createdBy` stays the approver; confirm text +
  task description show the assignee; orders list shows an "👤 אחראי" chip. Persisted via the `assignee`
  column — **run `db/orders_schedule_fields.sql` first** (additive; the client omits the field when unset,
  so order saves keep working before the SQL — setting an assignee before it errors loudly).

## [1.16] 2026-07-02 — dev board: weighted layout, real 2K width, drag-move (עידן), release button isolated
עידן's feedback on 1.15: the board still felt like a GitHub mirror, compressed and unreadable, with big
dead margins on his 2K screen; the 🚀 button invited accidental clicks; wanted the ability to move a task.
- **Weighted board (≥1100px):** the active columns — ספרינט קרוב / בפיתוח עכשיו / בשלבי בדיקות — get the
  width (1.35fr each, RTL-first); **ממתין לפיתוח** is a narrower side pool; **גמר פיתוח + עלה לאוויר**
  drop to a collapsed bottom row. "הרחבה של הפתוחות והספרינט הקרוב" — not a uniform 6-way split.
- **≥1700px full-bleed:** the board breaks out of the 1400px container (`margin-inline: calc(50% - 50vw
  + 32px)`) → ~2500px wide on 2K, active column ~660px, no dead margins, no h-scroll. Mobile untouched.
- **Drag-to-move — עידן only, desktop only:** drag a card between columns → optimistic repaint →
  `github` fn `setStatus` (its synonym matcher already covers all 6 stages — **no fn redeploy**) →
  revert + Hebrew alert on failure; offline cache synced; hint line "✋ אפשר לגרור משימה בין עמודות".
  Verified: drop→optimistic→revert cycle; מתניה gets zero drag affordances.
- **"עלתה גרסה" isolated:** dashed ghost button pushed to the far LEFT edge (`margin-inline-start:auto`),
  warning tooltip; the existing confirm stays. Everyday buttons stay right.
- **Open (recorded):** the page still *presents* raw GitHub content — a further content-level pass
  (friendlier naming/grouping, less issue-tracker jargon) is a candidate next iteration.

## [1.12–1.15] 2026-07-02 — full-project audit + 4-phase fix sweep (P0 bugs → dev-page width → connection hardening → design polish)
Three parallel audit agents scanned the whole project (UI/UX+mobile, inter-module data flow,
connection resilience) → ~30 findings → all four fix phases applied on dev, one commit per phase.

### [1.12] P0 — critical bugs
- **`sbDelete` used an undefined var `H`** (`01-data.js:474`) → every `emsQueueClear` threw →
  the EMS queue was never cleared server-side → **other devices re-sent the whole queue**
  (duplicate EMS comments/status/tasks). Fixed to `baseH()`.
- **Customer orders flipped to supplier after refresh**: `orderType`/`kibbutz` were posted but the
  `orders` table had no columns — dropped on save, classification fell back to a notes-regex that
  misses modal-created customer orders → wrong approval routing, no stock deduction, no EMS task.
  Fixed: `db/orders_type_kibbutz.sql` (**run BEFORE releasing to main**) + `writeOrder`/
  `orderUpdateRow`/`readSnapshot` mappings.
- **Global search → requirements landed on a blank inventory page** (tab was removed but search
  still routed there). Search now routes to orders; `invShowTab` falls back to orders for any
  missing section.
- **`ems_cache` RLS 401 root fix**: `sbBridge` lived inside the login gate, which early-returns in
  PIN mode (`?login=0`) → `_sbBridge` never existed → every write went anon. Moved OUTSIDE the
  gate + **single-flight** (concurrent callers share one mint) + 15s timeout.

### [1.13] Dev page (פיתוח) — uses the whole screen
- `.dev-wrap` stays 880px for the topic tree, but the **status board** gets `dev-wrap-board` →
  **1400px**, and the 6 stages render as a real kanban grid: **3 columns ≥1100px, 6 ≥1600px**
  (was: stacked full-width rows inside an 880px column — "צר במסך גדול").
- Debounced **resize listener repaints** the dev page (layout was decided once per paint).
- `.dev-selbar` on mobile lifted above the fixed bottom nav.

### [1.14] Connection hardening
- `emsProxyCall`: **20s abort + JSON guard** → `{error}` per contract (was: infinite hang on a
  stalled Apps Script; `Unexpected token '<'` on HTML error pages). Every EMS action covered.
- `parse-order` client: 15s abort; **401 → emsRequireLogin** (was silent offline downgrade).
  `devFetchTasks` 401 → emsRequireLogin too.
- `approveCustomerOrder`: **idempotency guard** — a failed step-3 + re-click no longer
  double-deducts stock; live `createTask` now calls `emsAfterWrite()` so the task shows on
  kibbutz cards immediately (was: next session).
- `refreshData`: in-flight guard (slow stale responses no longer overwrite fresh data) +
  re-renders open calendar/my-tasks views each poll.
- **EMS queue truly-offline fallback**: enqueue failure parks the item in
  `ems_local_queue_v1` (localStorage) and drains on the next flush (was: write lost + alert).
- Version watcher: auto-reload capped at 2/version (CDN-propagation reload-loop guard).
- **sw.js v3**: cache key strips the query string + only 2xx cached (was: a new cache entry per
  2-min version probe forever; mid-deploy 404s could be cached as the offline shell);
  `app.js`+`app.css` added to the pre-cached shell.
- **Edge fns [need redeploy]**: `parse-order` CORS now reflects githack/localhost dev-preview
  origins (was pinned to prod → AI silently off in previews); `ems-auth` 8s EMS-validation timeout.

### [1.15] Design polish — "הנפשות צנועות ומחייבות"
- **Animations**: modal open (backdrop fade + card pop, ~180ms), page-switch entrance
  (`.page-enter`), button `:active` press on all button systems, **global
  `prefers-reduced-motion` guard**.
- `:disabled` finally looks disabled; toast z-index above the JS overlays (was hidden).
- JS-built overlays (`orderNotifModal`, `emsReloginModal`) rebuilt on the shared
  `.modal-backdrop`/`.modal` classes → inherit animation + mobile sizing. **Esc closes the
  topmost modal** (login/auth gates + `orderQModal` excluded).
- Orders table wrapped in `overflow-x:auto` (no overflow at 769–1100px).
- **Activity report now covers inventory**: order created (ספק/לקוח) + stock movements
  (קליטת הזמנה / אספקה ללקוח / תנועת מלאי) with actor + details.
- **Customer orders locked out of the supplier pipeline** (no quick-status/stuck buttons,
  supplier statuses hidden in the edit picker, distribution hidden) — editing one could post
  *inbound* stock for goods that left.
- PWA `theme-color` `#15BFC2` (teal, matched nothing) → `#1b2a4a` (navy primary).

**Verified in preview** (localhost, mock): requirements-search lands on orders (no blank page);
`_sbBridge` defined in PIN mode; orders table wrapped; dev board = 6 grid columns at 1600px with
auto repaint on resize; modal `modalPop`/`fadeIn` animations; Esc closes invOrderModal but NOT
orderQModal. **Not yet released to main. Before release: run `db/orders_type_kibbutz.sql` +
redeploy `parse-order` & `ems-auth`.**

## [1.11] 2026-07-01 — independent stock add/remove for עידן (no more DB access needed)
- **New "🛠️ הוספה/הפחתה עצמאית של מלאי" card** in "מלאי לפי מיקום", visible **only to עידן**
  (`isIdan()` gate, both on visibility and inside the write function itself as defense-in-depth).
  Picks any of the 4 locations (עמיחי/אביאם/ניתאי/משרד) + any active catalog product + ➕הוספה/➖הפחתה
  + quantity → writes a plain `movement` (one side of from/to left empty, same shape the earlier
  SQL-seeded "מלאי התחלתי" rows used) via the existing `type:'movement'` write path — no schema/backend
  change. A live hint shows the current balance at the chosen location; **הפחתה is capped at that balance**
  (can't go negative), mirroring the existing stock-transfer tool's max-quantity guard.
- **Closes the loop from the EM133-משנ"ז/בקר-485 session:** those needed a direct SQL insert because there
  was no "opening stock" UI (only transfer between existing balances). This is exactly that missing piece —
  future onboarding of a new item's initial stock, or ad-hoc corrections, no longer need DB access.
- Verified in-browser: card hidden for ניתאי, visible for עידן with both dropdowns populated; hint shows
  the real balance (3× בקר 485 for ניתאי); over-limit הפחתה blocked with the current balance in the message;
  the write function itself no-ops (no alert, no request) when called for a non-עידן session.

## [1.10] 2026-07-01 — minimal category separators in stock-by-location (both views)
- **Rows/items in "מלאי לפי מיקום" now grouped by category** (מונה/בקר/סים/משנ"ז/אנטנה/ספק כוח/כרטיס
  תקשורת), fixed order, with a small muted label row between groups — desktop matrix (`.matrix-cat-row`)
  and mobile accordion (`.item-cat-label`). Pure CSS/sort change, no data touched. Category comes from
  the live `products.category` field (`productCategoryMap()` in `08-inventory.js`).
- **Known gap (pre-existing, not introduced here):** items whose *movement* ledger name doesn't match the
  *catalog* name (e.g. movements say "בקר PUSR"/"סים Cellcom"/"מונה EM133"/"מונה PM135" while the catalog
  row is "PUSR Controller"/"Cellcom Sim"/"Satec EM133"/"Satec PM135") fall into a catch-all "אחר" group —
  same class of drift the 1.08 E360PP/SP fix addressed for just those two meters. Say the word to extend
  that unification to the rest of the catalog (controllers/SIMs/EM133/PM135/E360CT/E570) and this grouping
  will sort cleanly everywhere.
- **Tab/header rename ("מלאי לפי מיקום" → something more formal) — not yet applied,** naming options
  given to עידן for a pick.

## [1.09] 2026-07-01 — new catalog items (EM133 משנ"ז fix + בקר 485) + AI glossary (on dev; ⚠️ needs SQL run + redeploy)
- **`db/add-em133-mashneze-and-485.sql`** (not yet run): fixes the "EM133 משנ"ז" product name to
  **`מונה EM133 משנ"ז`** (missing the מונה prefix — no auto-prefix behavior exists on the product form,
  same gap the 1.08 fix flagged); adds a new catalog product **`בקר 485`**; enters ניתאי's stock (2× EM133
  משנ"ז, 3× בקר 485, +1× בקר PUSR — he was at 0). A brand-new catalog item with zero movements can't show
  in by-location/kibbutz stock (those views sum `movements`) — there's no "opening stock" UI, only
  transfer-between-existing-locations, so this goes through SQL like the earlier אביאם/ניתאי seeding did.
- **AI glossary updated** (`parse-order/index.ts` ALIASES + prompt): the live product catalog sent to the
  AI is already dynamic (`getActiveProducts()`), so the two new items appear automatically once the SQL
  runs — no catalog-list change needed. What needed updating: business-rule phrasing —
  EM133 mentioned with משנ"ז/CT context (not "משני זרם"/"שנאי", that's PM135) → the new variant; plain
  EM133 → unchanged Satec EM133. `בקר 485` needs no special rule (RS485 numeric token).
- **Offline fallback (`07-orders.js`)**: same EM133/משנ"ז disambiguation added to the local matcher
  (mirrors the existing PM135/EM133 collision guard) so a bare "EM133" mention doesn't double-match both
  variants when the AI is unavailable. `בקר 485`'s digit token already gets the same protection the
  משנ"ז 250/400 numeric-token guard provides — no extra code needed.
- **Needs:** run the SQL + redeploy `parse-order`.

## [1.08] 2026-07-01 — unify Landis E360PP/E360SP meter names (on dev; SQL run + parse-order redeployed ✅)
- **Problem:** the by-location inventory + reports showed the SAME meter under several name
  strings (movements/visits drifted): `Landis+Gyr E360PP` · `מונה E360PP` · `מונה 360PP` · a
  byte-**corrupted** `<garbled> E360PP`; ditto E360SP. Canonical is now **`מונה Landis+Gyr E360PP`** /
  **`מונה Landis+Gyr E360SP`** (English catalog name + מונה prefix, per request).
- **Data migration — `db/unify_e360_meter_names.sql`** (run in Supabase SQL editor, transactional):
  folds every name variant in **movements**, **visits.products** (jsonb), **returns** into the
  canonical name; renames the two catalog rows; and **DELETES two corrupted duplicate movement rows**
  (`mov_1781426327919_ezaa` SP-135, `mov_1781426329912_yj7r` PP-10) that are garbled re-entries of
  clean rows עידן entered 3 min later — keeping them would double the stock. Includes BEFORE/AFTER/
  LEFTOVER verification SELECTs. **Run by עידן — verified clean:** 11 rows/732 qty
  `מונה Landis+Gyr E360PP`, 4 rows/337 qty `מונה Landis+Gyr E360SP`, zero non-canonical variants left.
- **Code aligned so new writes never re-introduce the short form:** `09-visits.js` PRODUCT_LIST,
  `08-inventory.js` METER_RULES labels, `05-meeting-returns.js` default, `parse-order/index.ts`
  ALIASES + prompt. Zero short-form `מונה E360PP/SP` left in the bundle (incl. comments). Bonus: the
  low-stock rule only counts names starting with `מונה`, so the לנדיס-order stock (was `Landis+Gyr…`,
  no prefix) is now counted too. **`parse-order` redeployed** with the new aliases — verified.
- **Still open: deploy `dev`→`main`** so the live bundle carries the aligned code (the SQL/redeploy are
  DB/function-side and already live; only the client bundle is pending).
- **Out of scope (flagged, not touched):** the same drift exists for E360CT / E570 / EM133 / PM135 /
  controllers / SIMs (+ a corrupted `<garbled> E360CT` movement, + one empty-name catalog row). Say the
  word to extend the same normalization to all meters/accessories.

## [1.06] 2026-06-29 — draggable quick-visit FAB + drag hint + role gate (released to main)
*(Merged `feat/draggable-visit-fab` → dev → main. Covers the 1.04–1.06 work below.)*
### FAB visible only for עמיחי/אביאם/ניתאי
- The quick-visit FAB now shows for **עמיחי, אביאם, ניתאי only** (explicit allow-list) — hidden from עידן and
  everyone else. Label is **"תיעוד נוכחות"** for the attendance pair (אביאם/ניתאי) and **"תיעוד ביקור"** for
  עמיחי (he gets the plain quick-visit flow, not the attendance day-types). `02-init-attendance.js` showPage gate.

### Drag-hint arrows (1.05)
- The **"📍 תיעוד ביקור" FAB is now free-draggable** anywhere on screen; position is **persisted per device**
  (`localStorage visit_fab_pos_v1`) and restored on load, clamped into the viewport. A ~6px move threshold keeps
  **tap = open the form, drag = reposition**. ponytail: native pointer events, no library; `setProperty(...,
  'important')` beats the mobile `#visitFab{left:16px!important}` rule.
- **Drag hint:** four small arrows (▲▼◀▶) around the FAB, glowing in the bubble's blue (`#2563eb`) with a gentle
  opacity pulse, so it reads as movable. They **fade out after the first drag** (`.vfab-placed`) and respect
  `prefers-reduced-motion`. The label moved into a `.vfab-label` span so the per-page text update doesn't wipe
  the arrows. Verified at 375px (4 arrows positioned + colored + glowing, fade-after-drag, label intact, drag/
  persist/restore/tap all still work).

## [1.03] 2026-06-29 — pre-merge review pass (ponytail + superpowers) → released to main
- **Independent code review (superpowers) + ponytail pass** over the whole unreleased batch (·95→1.02) before
  merging to `main`. Verdict: ready to merge — no critical/important issues; the delta is mostly deletions +
  reuse. One minor nit applied: `changeEmsStatus` (14-calendar.js) no longer sets the task-detail status
  **optimistically when the change was only queued offline** (avoids showing a status that isn't applied yet).
- Added `db/orders_schedule_fields.sql` (additive `assignee` + `due_date` on `orders`) for the upcoming
  order→task scheduling flow (Spec A) — harmless until that flow ships.

## [1.02] 2026-06-28 — fix: "401 RLS" on save when the EMS session lapsed
- **Saving (e.g. a kibbutz status from the משימות page) could fail with a raw `401 … row violates RLS for
  table tasks`.** Cause: writes need the **authenticated** Supabase pass minted by `sbBridge()` from a valid
  EMS token; when the EMS session had lapsed, the silent re-mint produced no pass → the write went out **anon**
  → RLS rejected it. Fix (01-data.js write shim): on a `401/42501` the shim now **forces one fresh mint +
  retries**; if it still fails it triggers **EMS re-login** (`emsRequireLogin`) and shows
  "יש להתחבר מחדש ל-EMS כדי לשמור" instead of the cryptic Postgres error. Applies to every save path.

## [1.01] 2026-06-28 — visit→status change, mobile QA, calendar guide  *(version rolled ·100 → 1.01)*
- **Visit report no longer written into the kibbutz status (per request).** `autoAppendVisitToStatus` is no
  longer called on visit save (09-visits.js); the card's **"📍 ביקור אחרון"** line now shows **date + who only**
  (dropped the summary snippet — the full summary still lives on the visit record). (`applyCardLastVisit`,
  10-activity.js.)
- **Mobile QA (notifications · tasks · reports).** Verified at 375px: the approved-order notification modal
  (fits, 41px buttons), the משימות page (no overflow), and the visits-report modal. **Fix:** the report
  date-range buttons (`.btn-quick-date`) were 28px tall — raised to **≥40px** tap targets on ≤768px (css/app.css).
  No console errors; no horizontal overflow on any of the three.
- **Calendar connection guide — `docs/calendar-setup.md`.** Comprehensive English guide for wiring the office
  calendar: it uses **service-account calendar-sharing (NOT Domain-Wide Delegation)** — share the calendar with
  the SA email + set the Supabase secrets + redeploy. Includes Google Cloud steps, secrets table, curl tests,
  troubleshooting, security notes, and the **remaining client-fetch wiring** snippet (the UI doesn't call the
  `calendar` function yet — `SHEET_DATA.calendar` is unpopulated).
- **Version scheme rolled over:** this is the first **decimal** build (`1.01`) — `·100` was the last `·N` counter.

## [·99] 2026-06-28 — EMS-task flow: end-to-end audit + fixes; tasks now on the calendar
Parallel read-only audit of the whole EMS-task flow (open/close triggers, visits, calendar, orders↔stock).
**Headline: no second order-class data-loss bug exists** — every write builder was checked; visits re-send
full content (only `created_at` was resetting), movements are insert-only, EMS status PATCH hits the external
EMS API (normal partial update). Fixes shipped:
- **Calendar shows EMS tasks (requested).** The month grid + day panel now render open EMS tasks on their
  `expectedCompletionDate`, reusing the agenda's exact filter + the `.cal-ems` chip (`collectCalendarEvents`,
  14-calendar.js). Closed tasks and tasks without a due date are skipped.
- **#1 createTask completeness (13-ems.js).** A transient site-lookup error during queue flush was swallowed,
  creating a **site-less task** that was then dead-lettered (never retried). Now a lookup error throws → the
  item stays queued and retries next connect; assignee stays best-effort.
- **#2 task-detail status is queue-aware (14-calendar.js `changeEmsStatus`).** Was a live-only PATCH that just
  errored offline; now uses `emsWriteOrQueue` so an offline status/close is queued and applied on next connect
  (same model as closing from the visit form).
- **#4 `writeVisit` preserves `created_at` on edit (01-data.js).** Editing a visit no longer resets its creation
  date (the full-row upsert now omits `created_at` on edit so the merge keeps the original).
- **#5 delivered-without-distribution (07-orders.js).** Marking an order "סופקה" without setting a distribution
  silently downgraded to "התקבל" with no stock update — now it **confirms** first (cancel → set distribution).
- **Hardening (07-orders.js):** requirement-fulfillment no longer re-POSTs when re-saving an already-delivered
  order; delivery movements skip blank product names (no orphan movement rows).
- **Deferred (design, needs schema):** `ems_task_id` link between an order/visit and its EMS task (so closing a
  task reconciles the visit/order) — tracked, needs a DB column + SQL run. The acknowledged `ponytail:`
  shortcuts (last-writer-wins cache sync, per-browser flush dedup) are intentional, rare + reversible — left as-is.

## [tooling] 2026-06-28 — version-stamp scheme
- **New versioning in `build.mjs` (`nextVersion`).** The `·N` counter runs to **·100**; the build after that
  **rolls to `1.01`** and the minor auto-increments each build (`1.01 → 1.02 …`). A **big, sweeping update**
  bumps the major via **`node build.mjs major`** (→ `2.00`); the whole `·NN` + `1.xx` history is "major 1".
  `test-version.mjs` guards it. (Per request — recorded in `docs/operations.md` → Versioning.)

## [·97] 2026-06-28
### Fixed — dev page (פיתוח): sprint board now places cards by their OWN status (push actually moves them)
- **Symptom (reported):** pushing tickets to a sprint "felt broken" and the cards looked wrong.
- **Root cause:** the status board (`devBoard`) bucketed **only roots** by stage and rendered each root's
  **whole subtree nested** under that one column (·92 tree-nesting). So a **child** pushed to "ספרינט קרוב"
  changed its GitHub Status but stayed drawn under its parent's column → looked like the push did nothing.
  And the column count showed **root count** while rendering all descendants (count ≠ cards shown).
- **Fix:** the board is now **per-ticket** — every ticket (parent or child) sits in the column matching its
  **own** `devStage`, rendered as a flat card. Pushes always relocate the card; column counts equal the cards
  shown; "בפיתוח עכשיו" reflects real per-ticket In-Progress. The full אב→בנים tree still lives in the
  **"לפי נושא"** view. Because cards are flat, each is **directly selectable** in בחר-משימות — the parent-cascade
  (`devCascadeParents`) is gone, which also removes its bug (moving all children could **demote** an
  In-Progress/Done epic back to Ready). `test-devboard.mjs` guards per-ticket placement + counts.
- **Docs:** corrected the `github` fn header — Status **writes** need the full `project` scope, not `read:project`
  (comment only; no function redeploy needed).

## [·96] 2026-06-28
### Fixed — inventory: order/requirement details wiped on status change (DATA LOSS bug)
- **Symptom (reported):** עמיחי created a supplier order (700 לנדיס תלת + 100 חד) — it saved fine, but after
  approval + pushing it through statuses, **all its items vanished**.
- **Root cause:** the `order` (and `requirement`) Supabase write builder in `01-data.js` always emitted a
  **full row with empty defaults** (`items: b.items || []`, `supplier: ''`, `notes: ''`, `distribution: {}`),
  and `sbUpsert` is a full-row merge-upsert. So a **status-only** POST (`{type:'order', id, status}`) — exactly
  what `approveSupplierOrder` / `quickOrderStatus` / `approveCustomerOrder` send — rebuilt the whole row and
  overwrote `items` with `[]`. The customer flow hit the same bug on `requirements` (`in_progress`/`fulfilled`
  by-id updates wiped items/kibbutz).
- **Fix:** order + requirement writes are now **partial-safe** (`writeOrder`/`writeRequirement`): a NEW record
  (no id) inserts the full row as before; an UPDATE (id present) **PATCHes only the fields actually sent** via a
  new `sbPatch` helper, leaving untouched columns intact. Pure mappers `orderUpdateRow`/`reqUpdateRow` +
  `test-order-patch.mjs` (status-only body must not carry `items`). The old full-row `W.order`/`W.requirement`
  builders were removed.
- **⚠️ Pre-existing data:** orders already wiped before this build are not recovered — items must be re-entered.

## [·95] 2026-06-25
### Added — inventory: approved-order notifications (אביאם · ניתאי · עמיחי)
- **When one of the group approves an order, the others get notified.** On their next app-open they see a
  **"🔔 N הזמנות חדשות אושרו"** modal listing each order (ספק/לקוח · מספק/לקיבוץ · qty) with a **📦 הצג הזמנות**
  button → the inventory orders list. e.g. עמיחי approves → אביאם + ניתאי notified; אביאם approves → ניתאי + עמיחי.
- **Lazy / no schema change.** A per-user "seen" set in `localStorage` (`orders_notif_seen_<user>`); the approver
  marks the order seen on approval (no self-notify); the creator is excluded; first run seeds the set so it never
  floods on rollout. Fires from the post-data-load hook (`maybeShowOrderNotifications` in `07-orders.js`,
  alongside the attendance/עמיחי nudges). Verified: plural/singular title, creator-excluded, no-repeat-once-seen.

## [·92] 2026-06-25
### Fixed — dev page: restored tree hierarchy in the status board + tree-aware selection (פיתוח)
- **Hierarchy back in the board.** The status board flattened everything into a per-status list (lost אב→בנים).
  Now it groups each top-level **task-tree by its root's stage** and renders the **full subtree nested**
  (`devBoard` → `devMobileNodes`): epic = thin label + count, children nested beneath. (`.dev-mepic*` CSS moved
  global so nesting renders on desktop too, not just mobile.)
- **Selection is tree-aware.** In "בחר משימות", checkboxes appear **only on child/leaf tasks** — a parent (אב) with
  children is not directly selectable (only via its children). A parent with no children is itself a leaf → selectable.
- **Move-all-children → moves the parent.** `devCascadeParents`: when every child of a parent is in the selection,
  the parent is added to the move too (cascades up the whole tree), so pushing all of a sub-topic's tasks advances
  the entire epic. Self-tested.

## [·91] 2026-06-25
### Changed — inventory
- **Orders actions column** header → **"פעולות על ההזמנה — שנה סטטוס ל:"**, and the column's cells (and header)
  are now **left-aligned** so the status buttons line up to the left edge.

## [·89] 2026-06-25
### Changed — dev page (פיתוח)
- **Button renamed** "🟢 דחוף ל-Ready" → **"🟢 העבר משימות לספרינט הקרוב"** (loading "⏳ מעביר…").
- **Detailed write errors now live** — when a push fails, the toast/alert lists `#num — <reason>` + the project's
  actual Status option names (was just a count). Shipped to surface why דחוף-ל-Ready returns `0 · נכשלו:1`.

## [·87] 2026-06-25
### Fixed — dev page: sprint writes robustness (פיתוח) [needs `github` fn redeploy]
- **דחוף ל-Ready returned `0 · נכשלו:1`.** Two hardenings in `github` fn `setProjectStatus`:
  - **Synonym option-matching** — the target ("Ready"/"Committed") now matches the project's actual Status option
    by keyword (English **or** Hebrew), so e.g. `Ready` hits a column named `ספרינט קרוב`/`מוכן` and `Committed`
    hits `עלה לאוויר`. (The board already read Hebrew statuses; only the write was literal-matching.)
  - **Auto-add to the board** — if a selected ticket is a backlog repo-issue **not yet a Project item**, the fn now
    fetches its node id and `addProjectV2ItemById` before setting Status (so pushing from backlog just works).
- **Client surfaces the real reason** — on any failure the toast/alert now lists `#num — <error>` + the project's
  actual Status option names (was just a count). **Needs the `github` function redeployed.**

## [·86] 2026-06-25 — sprint board LIVE (merged from feat/dev-sprint-board)
### Added — dev page: sprint board (פיתוח)
- **Status board** — new default "לפי סטטוס" view: 6 named columns — **ממתין לפיתוח** (Backlog) · **ספרינט קרוב**
  (Ready) · **בפיתוח עכשיו** (In Progress) · **בשלבי בדיקות** (In Review) · **גמר פיתוח ממתין לגרסה** (Done) ·
  **עלה לאוויר** (Committed) — each listing its tickets with assignee, sorted by priority. `devStage()` maps the
  Projects-v2 Status → column; Backlog/Done/Committed start collapsed. View toggle "לפי סטטוס / לפי נושא"
  (topic tree still available); priority filters + search work over the board.
- **Sprint writes** — "☑️ בחר משימות" multi-select (checkbox per card) + a sticky bar → **🟢 דחוף ל-Ready**;
  and **🚀 עלתה גרסה** moves everything in גמר פיתוח (Done) → עלה לאוויר (Committed). Via the `github` fn
  `mode:"setStatus"` (`setProjectStatus()` resolves project/Status-field/option ids → `updateProjectV2ItemFieldValue`).
  EMS-gated; needs the `GH_TOKEN` Projects-v2 write scope + a **Committed** Status option (added in the Roadmap project).
- **Status-entry day-stamps** — tiny gray `Backlog 1.6 · Ready 5.6 · …` chain per card, fed by the Supabase
  `dev_status_log` table (forward-tracking, day granularity; `db/dev_status_log.sql`). The shared task card
  (`.dev-mtask`) now serves the board + the mobile tree.

## [·82] 2026-06-25
### Changed — dev page access (פיתוח)
- **אליה (developer) can now see the פיתוח page too**, alongside מתניה + עידן + עמיחי. Names are inlined in
  `canSeeDevTasks()` (no module-level `var` — the gate runs during nav init, before a hoisted var would be
  assigned). Field staff (אביאם/ניתאי) + anon still excluded (verified: אליה/מתניה/עמיחי/עידן true, others false).

## [·81] 2026-06-25
### Changed — dev page access (פיתוח)
- **מתניה (the developer) can now see the פיתוח page.** `canSeeDevTasks()` now allows מתניה in addition to
  עידן + עמיחי (via `canManageStaff`). One gate covers the nav tab, the page guard, and the render. Field
  staff (אביאם/ניתאי) and anon still can't see it (verified).

## [·80] 2026-06-25
### Removed — dev page (פיתוח)
- **Dropped the bottom "פתח ב-GitHub ↗" link** from the task detail (desktop tree + mobile card). The task
  row already has the GitHub icon button, so the footer link was redundant.

## [·79] 2026-06-25
### Changed — dev page: fetch once per connection (פיתוח)
- **The GitHub fetch now runs once per session, not on every page open.** Tickets download once and are
  cached; opening פיתוח again in the same session reuses the cache (instant, no fetch). Since a successful
  EMS connect always triggers `location.reload()`, "once per session" == "refreshed on each connection".
  The 🔄 button (and the retry buttons) still force an immediate fresh fetch. (`window._devFetched` per state.)

## [·78] 2026-06-24
### Changed — dev page: simpler mobile tree (פיתוח, ≤768px)
- **Mobile gets a flattened, card-based tree** (desktop tree unchanged). A topic opens straight to its tasks
  as clean, color-coded **cards** — priority-colored edge + soft fill, title on its own line, a compact meta line
  (status · `#num` · assignee), GitHub icon at the row end; one tap opens the detail.
- **Generic parent (אב) cards are gone.** An epic collapses to a thin **label + "N תת-משימות"** (with a GitHub
  link) — you read past it instead of tapping a generic container card; its sub-tasks list directly beneath.
- **Topic header shows the critical count** ("N קריטי") so urgency is visible before opening.
- `devMobileNodes`/`devMobileCard` render the mobile path (picked at paint via `matchMedia`); `devFilter` now
  matches both desktop (`.dev-task`) and mobile (`.dev-mtask`) via `[data-s]`, so search works on both.

## [·77] 2026-06-24
### Added — dev page: offline ticket cache (פיתוח)
- **Tickets now persist in `localStorage`** (`dev_tasks_cache_v1`, keyed by open/all) so the פיתוח page
  **paints instantly from cache** — even before EMS login (a returning עידן keeps access via the persisted
  `dashboard_user_v1`/role, independent of the EMS token). No more waiting for a full GitHub fetch every time.
- **Refresh-on-connect:** when an EMS token is present the page still fetches in the background and repaints
  when it returns; the cache is updated. A status line shows **"📦 נשמר מקומית · עודכן <מתי> · מרענן…"**, and a
  failed refresh keeps the cached view (flagged "רענון נכשל") instead of erroring out.
- Refactor: `devBuild(tasks)` (tasks → `_devData`+hierarchy) is shared by the cache paint and the live fetch;
  the active filter now survives a background refresh (only `devSetState` resets it).

## [·75] 2026-06-24
### Changed — dev page: priority-colored branches (פיתוח)
- **Four distinct priority colors** (was: קריטי and גבוהה shared one color, confusing). קריטי=**red** `#dc2626` ·
  גבוהה=**dark-orange** `#e8590c` · בינונית=**dark-yellow** `#a16207` · נמוכה=**blue** `#2563eb` — applied to the
  priority chips, the "עומס לפי עדיפות" hero tiles, AND each task row. `devPriority` now returns a `crit` tier of
  its own (new `.dev-pr-crit`).
- **Prioritized task = colored card.** A task with a priority gets a tinted row (soft fill + high-contrast dark
  text, never the blue accent) inside a same-color **frame that wraps the task and all its sub-issues**. Children
  sit on a lighter shade of the branch color, indented a touch more, with a `↲` branch arrow. Nested prioritized
  tasks get a colored spine only (no boxes-inside-boxes). Hover darkens the tint instead of flashing blue.

## [·76] 2026-06-24
### Changed — EMS re-login UX
- **Open the app disconnected → prompt re-login.** If you're signed in but the EMS connection is gone, on open
  the "🔌 החיבור ל-EMS נותק — התחבר מחדש" modal now pops automatically and leads you to the EMS sign-in.
- **After a successful sign-in → hard refresh.** Previously you landed back on the page but the UI still showed
  disconnected until a manual reload. Now login (gate **and** the EMS-page/bubble flow) does
  `await emsOnConnected()` (flush queued writes + sync) then `location.reload()`, so the connected state (🟢 bubble,
  data, Supabase pass) updates immediately. The page you were on is preserved across the reload via
  `sessionStorage` and restored on load (else home).

## [·74] 2026-06-24
### Changed — EMS session & navigation
- **EMS tab hidden for everyone** — the EMS system is reached only via the header bubble link / the re-login flow
  (`navEms` always `display:none`). `showPage('ems')` still works for the login form.
- **Connection stays alive on-page** — the client session cap was a self-imposed 60 min; raised to **12h**
  (bubble threshold matched). A *real* EMS-token expiry is now caught lazily on the next call (401), not by a
  proactive 60-min logout.
- **Disconnect → re-login modal → return to last page.** On a 401 (or the 12h cap), a modal **"🔌 החיבור ל-EMS
  נותק — התחבר מחדש"** pops; its button opens the EMS sign-in (the universal login gate). After a successful
  sign-in the app returns you to the **page you were on** (`window._currentPage`), or the home page if none.
  (`emsRequireLogin()` in `12-reports.js`; redirect wired into the gate's `onAuthed`.)

## [·73] 2026-06-24
### Added — new-version watcher (`19-version-check.js`)
- The app now **detects a new deploy** (polls the live `index.html` `app.js?v=` stamp every 2 min + on tab focus):
  - **Active user** → non-blocking top banner **"🔄 עלתה גרסה חדשה — רענן עכשיו"** (reload keeps them logged in).
  - **Idle ≥5 min or hidden tab** → **auto-reload** onto the new version.
- Reload only — login persists (EMS token in localStorage is never cleared). Per עידן's choice (reload, not full logout).
- Note: only protects users already on ·73+. Current ·72 users get it from their next load onward.

## [·72] 2026-06-24
### Changed
- **Parse-source badge moved inline** to the end of the "📦 פריטים בהזמנה:" label (was on its own line under the
  parse button — easy to miss on desktop). Same Gemini/Groq/Offline icon + model.
- **AI parsing verified live end-to-end** (עידן, connected to EMS on dev): free-text → correct base items,
  conversational accessory questions, and the source badge showing the real provider.

## [·71] 2026-06-24
### Added
- **Persistent parse-source badge** below the "נתח לפריטים" button (`#invParseSource`): a **Gemini** spark icon,
  a **Groq** mark, or an **Offline 📴** pill — each with the model name (e.g. `Gemini · gemini-2.5-flash-lite`).
  Replaces relying on the transient toast (which was easy to miss on desktop). Cleared when a new order opens.

## [·70] 2026-06-24
### Added
- **Parse-source toast** — after "נתח לפריטים", a toast shows who answered: **"🤖 נותח ע"י AI — &lt;provider&gt;"**
  (e.g. `gemini:gemini-2.5-flash-lite`) or **"📴 נותח מקומית (ללא AI)"** when it fell back to the offline matcher.
  Mobile-friendly way to confirm the AI is live (no console needed). `parseRawToItems` exposes `window._lastParseSource`.

## [·69] 2026-06-24
### Added — dev page: clickable filter tiles (פיתוח)
- **Every hero tile is now a toggle filter.** Clicking a **priority** tile (קריטי/גבוהה/בינונית/נמוכה) filters
  the whole topic tree to that tier's *open* tasks; clicking a **KPI** tile filters by its dimension
  (בפיתוח עכשיו → In-Progress · עודכנו השבוע → last 7d) while "משימות פתוחות"/"נושאים פעילים" reset. Clicking the
  active tile again clears (toggle). An "מציג: … ✕" chip gives an explicit clear.
- **Filtered tree keeps the hierarchy + the numbers honest.** A topic shows only matching tasks **plus the ancestor
  chain** to reach them (ancestors dimmed `.dev-ctx`, matches highlighted `.dev-match`). Each topic's count badge =
  matching tasks only, with a **"+N כרטיסים בעדיפות אחרת"** note for the rest. The "עומס לפי נושא" bar/legend
  re-breaks-down by the active filter. GitHub links preserved throughout; spotlight hidden while filtering.
- **Mechanics:** filtering is client-side over the already-fetched tasks — `renderDevTasks` caches the built data in
  `window._devData`, and `devSetFilter`→`devPaint` re-renders instantly (no re-fetch). Search query survives re-paints.
  Verified in-browser with mock data (5 קריטי + 3 בינוני → badge 5, note "+3", toggle back to 8).

## [·67] 2026-06-24
### Changed
- **MOCK banner → left-edge "🧪 DEV" notch.** Was a full-width bottom bar that overlapped the bottom nav;
  now a small vertical tab on the left edge (mock mode only / localhost). Doesn't cover any UI.

## [·65] 2026-06-24
### Fixed
- **Order date now persists.** ·64 renamed the field to `orderDate`, but orders save to a fixed column set
  (`01-data.js`) that reads `expectedDate`→`expected_date` — so it silently dropped. Now mapped to the existing
  `expected_date` column (repurposed as "תאריך הזמנה"); `created_at` stays the immutable system-entry date.
### Added
- **Updater's current stock shown for existing items** (`📦 N` badge per catalog row, red if 0) and as a hint
  on the conversational questions ("איזה סאטק?"/"איזה בקר?" → "· במלאי שלך: N"). Uses `computeStock()[updater]`.
- **Delivery date shown** in the orders list ("📦 סופק: <date>") from the `delivered_at` column. Supplier orders
  already stamp it on delivery; customer-order auto-stamp (on EMS task closure) needs the EMS-sync below.
### Note
- **Customer delivery auto-sync (EMS task closure) needs a schema add.** Orders persist to fixed columns with no
  `ems_task_id`, so an order can't yet be linked to its EMS task to detect closure. SQL + wiring tracked next.

## [·64] 2026-06-24
### Fixed — offline parser (ran because EMS was disconnected → AI 401 → local fallback)
- **משנ"ז 250 vs 400 double-match** — products distinguished only by a number now require THAT number in the text
  (no more matching both on the shared word "משנז").
- **"לנדיס חד" → Landis+Gyr E360SP** (was defaulting to E360PP). Added the alias; `לנדיס תלת` → E360PP.
- **Quantities** now read the number *immediately before* the term ("5 סאטק", "3 משנז 400"), not a ±18 window
  that grabbed a neighbour's number.
- **Fallback catalog names → real Sheet names** (`Satec EM133`, `Landis+Gyr E360*`, `Robustel/PUSR Controller`,
  `Partner/Cellcom Sim`) in `09-visits.js`, so offline/mock mode matches production.
### Added
- **Ambiguous "סאטק" → asks which model** (Satec EM133 / PM135) via the conversational modal — unless a qualifier
  (רגיל/133/135/שנאי/מקביל/תלת/חד) is present. Runs for both order types.
### Changed
- **"תאריך אספקה צפוי" → "תאריך הזמנה"** (editable, defaults to today). `createdAt` stays as the immutable
  system-entry date; the order list shows `orderDate` (falls back to `createdAt`).

## [·63] 2026-06-24
### Removed
- **"💡 מילוי מהיר" quick-fill example chips** removed from the new-order modal (per request). Dropped
  `ORDER_QUICK_EXAMPLES` + `renderQuickExamples()` + the `#invOrderExamples` container. Paste box + type toggle unchanged.

## [·62] 2026-06-24
### Changed — accessory model reworked + conversational Q&A
- **New accessory rule:** *every* Landis meter (incl. **E570**) → **1 SIM directly**. *Every non-Landis meter*
  (Satec, Carlo, …) → **1 controller** each. Every controller (added + explicitly-ordered) → **1 SIM + 1 antenna
  + 1 power-supply**. SIM total = Landis meters + all controllers. (Replaces the old Satec→Robustel/comm-point model.)
- **Controller & power-supply TYPE are now user choices via a conversational modal** (`#orderQModal` + `askChoice`):
  the app *asks* ("איזה בקר?" Robustel/PUSR · "איזה ספק כוח?" פס-דין/שקע) with big tap buttons instead of dropdowns.
  Accessories are tagged `auto` so re-parsing recomputes cleanly. `accessoryPlan()` is pure + unit-tested (7 cases).
### Added — FLOW fixes
- **Non-catalog items at save → ask, don't silently accept.** For each item not in the catalog the app asks
  (same modal): **➕ הוסף לקטלוג** (creates the product → enters inventory management) or **🗑️ הסר מההזמנה**
  (drops the line, order continues). Empty order after removals is blocked.
- **Every text-based order → learning example.** On save, `{raw → base items}` is sent to `parse_corrections`
  (accessories excluded, so the AI learns base products only). A newly catalog-added product is a base item, so
  it's captured as a new recognition example automatically. Stored order items cleaned to `{name,qty}`.

## [·61] 2026-06-24
### Added
- **Non-catalog items are flagged ⚠️** in the order grid (amber row + "לא בקטלוג" option). Orders never
  auto-add products to the catalog — an unknown name stays an orphan (no stock link). The flag makes that visible.
### Changed
- **Glossary aligned to the REAL catalog names** (confirmed live): `Satec EM133/PM135`, `Landis+Gyr E360PP/SP/CT`,
  `PUSR Controller`, `Robustel Controller`, `Partner Sim`, `Carlo Gavazzi E341`. The AI now copies exact strings
  that link to stock. Self-check (`test-autoadd.mjs`) updated to the real catalog + a Carlo (non-catalog) case.
### Note
- **Carlo is not yet a catalog product.** Add it in מלאי → מוצרים as **`Carlo Gavazzi E341`** so Carlo orders
  link to stock (the AI is already aligned to that exact name).

## [·60] 2026-06-24
### Fixed
- **Customer accessories are now deterministic (code, not AI).** Live test showed the AI returned only the
  literal meters and skipped the controllers/SIMs/antenna entirely. Moved `applyCustomerAutoAdd` to run **after
  parsing in `orderParseRaw`** for both the AI and offline paths, so accessories are always computed in code.
  The AI prompt now says: customer orders → parse only what's written, the app adds accessories.
- **`משנז 250/400` no longer misparsed as a meter.** Hardened the rule: only "מונה משנ"ז" (with the word מונה)
  → E360CT; a bare "משנז" with a number → the physical `משנ"ז 250/400`, never E360CT.
- ⚠️ **KNOWN: accessory regexes need the real catalog names.** Live catalog uses `Landis+Gyr E360PP`,
  `Satec EM133`, `Carlo Gavachi E341` (not `מונה …`). Meters match by substring; SIM/controller/antenna/
  power-supply names still need confirming so their auto-add regexes match. (Tracked in backlog.)

## [·59] 2026-06-24
### Added
- **ספק כוח per controller — with a click-to-choose row.** Every controller (PUSR + Robustel) on a customer
  order needs a power supply, but the *type* (פס-דין / שקע) is a human decision. After parsing, an unresolved
  **"בחר סוג" row** is appended (qty = controller count) rendered as **click buttons** (📥 פס-דין / 🔌 שקע) instead
  of a dropdown, with a prompt toast. Save is blocked until the type is picked. The AI is told NOT to add a power
  supply (the client owns that choice). `invChooseProduct()` resolves the row; reusable for any future click-choice.

## [·58] 2026-06-24
### Added
- **אנטנה auto-add — 1 per controller (PUSR + Robustel)** on customer orders (AI prompt + offline matcher).
### Fixed
- **Catalog-name matching corrected (was silently broken).** The live catalog uses **`בקר PUSR`** (not PURS),
  **`סים Partner`** (not פרטנר), `בקר Robustel`. The ·56/·57 regexes (`/purs/`, `/סים פרטנר/`) didn't match those,
  so SIM auto-add never fired against the real Sheet catalog. Matching is now spelling-tolerant
  (PUSR/PURS, Partner/פרטנר). Extracted the rule into `applyCustomerAutoAdd()` + a `test-autoadd.mjs` self-check
  (5 cases: Landis-only, ASIC+SATEC, pre-listed accessories, standalone Robustel, physical משנ"ז).

## [·57] 2026-06-24
### Changed
- **SIM auto-add now counts comm points, not meters (·57).** A SIM goes with every *communication point*:
  direct-comm meters (Landis E360 / Carlo) + **every controller (PUSR + Robustel)**. SATEC meters (EM133/PM135)
  no longer take a direct SIM — their SIM lives in the Robustel. Same total in the symmetric case, but correct
  when Robustels are ordered standalone. Applied in both the AI prompt and the offline matcher.

## [·56] 2026-06-24
### Added
- **Extended product catalog + auto-add rules in `parse-order` (AI + local fallback)**
  - New aliases: **Carlo Gavachi E341** (קרלו/Carlo/E341), **מונה PM135** (סאטק שנאי/מונה מקביל/סאטק משני זרם),
    **בקר PURS** (בקר אסיק), **בקר ROBUSTEL** (extended), **סים פרטנר** (default SIM).
  - Auto-add rules for **הזמנת לקוח** (customer orders): 1 SIM per metering point (meter or PURS controller),
    1 ROBUSTEL per SATEC meter (EM133/PM135). Supplier orders: no auto-add.
  - Local fallback (offline matcher) applies the same rules when AI is unavailable.
  - PM135 / EM133 conflict: "סאטק משני זרם" now routes to PM135 instead of EM133.
  - Quick-example chips above the raw-text parse box (per order type: customer/supplier).
- **Groq backup wired** — default model updated to `llama-3.1-8b-instant`; Gemini (`gemini-2.5-flash-lite`)
  still goes first; Groq activates when `GROQ_API_KEY` secret is set. `orderType` now passed to the function.

## [Unreleased — fn-only]
### Changed
- **`parse-order` is now a provider chain — Gemini → Groq, first valid answer wins.** עידן's Gemini key
  returned `429 quota exceeded` even on a single call. Default Gemini model `gemini-2.5-flash-lite` (confirmed
  200 OK). Groq (`GROQ_API_KEY`, default `llama-3.1-8b-instant`) as fallback.

### Fixed
- **Order parsing: catastrophic all-meters match + Landis/CT rules (·53-55)** — a generic "מונה"/"מונים"
  matched *every* meter (an email "3 מונים לנדיס" returned all 6 meters ×3). Root cause: "מונה" is a token in
  every meter name. Fix: `INTAKE_STOP = ['מונה','מונים']` excludes it as a match token + removed the generic
  aliases. Added the business rules (both AI glossary + offline matcher): **generic "מונה לנדיס" → מונה E360PP
  default**; **"מונה משנ"ז" (with the word מונה) → מונה E360CT**, while a **bare "משנ"ז 250/400" → the physical
  CT** (not E360CT). Verified: the reported email now → `מונה E360PP ×3`. *(Offline fallback still imperfect on a
  bare "משנ"ז 250" qty — the AI handles it.)* **Re-deploy `parse-order`** to load the updated AI glossary.

### Added
- **Parser alias glossary — taught 4 business mappings (·52)** — explicit term→product rules, applied by both
  the AI (`parse-order` prompt glossary) and the offline matcher (`INTAKE_ALIASES`): **"133"/סאטק → מונה EM133**
  *(confirmed by עידן — catalog has no PM133; EM133 is the "133")*, **לנדיס ישיר לקו → מונה E360PP**, **לנדיס חד
  פאזי → מונה E360SP**, **לנדיס משנה-זרם/משנ"ז (Landis context) → מונה E360CT**. Scoped so a bare `משנ"ז 250/400`
  still maps to the physical CT hardware, not E360CT. Verified in the offline matcher. **Activate the AI side by
  re-deploying `parse-order`** (the glossary lives in its prompt); to add more aliases later, edit the `ALIASES`
  array in `supabase/functions/parse-order/index.ts` (+ `INTAKE_ALIASES`) — or just let it learn from accepted orders.
- **AI order-parsing — frontend + function ready, awaiting key (·51)** — new-order modal now leads with a single
  free-text box (📥 paste email/WhatsApp) → **🪄 נתח לפריטים** → editable rows; the AI box shows for **both**
  order types; a big full-width **➕ הוסף שורה** for manual rows. Parsing now calls a new `parse-order` Edge
  Function (**Gemini** free tier + the live catalog + recent **`parse_corrections` as few-shot** → learns from
  every accepted order); **graceful fallback** to the local matcher until it's deployed, so nothing breaks now.
  Wrote `supabase/functions/parse-order/index.ts`, `db/parse_corrections.sql`, and the `parseCorrection` write
  path (`01-data.js`) that captures `{raw text → accepted items}` on save. **To activate:** see
  `operations.md` → "Edge Function (parse-order)" — 3 steps (free Gemini key → deploy fn + set `GEMINI_API_KEY`
  → run the SQL). Verified: box shows for both types, calls `parse-order`, falls back cleanly when absent.
- **Visit return → "↩️ למלאי" checkbox (·50)** — in the visit summary's "ציוד שהוחזר" rows, a per-item checkbox.
  Checked = the item is intact → goes back to the **visiting employee's** available stock (movement
  kibbutz→visitor, `return_restock`) and is logged as already-`restocked` (won't sit pending in the returns
  tracker). Unchecked = defective → the `תקול` bucket as before. (`05-meeting-returns.js` row UI,
  `09-visits.js` save routing, `01-data.js` returns-row status.)
- **Inventory two-type order flow (·49)** — orders now carry an explicit **`orderType`** with a toggle in the
  new-order modal:
  - 🏭 **הזמנת ספק** (raises stock): approval routed by size — **≤10 items → אביאם**, **>10 → עמיחי**
    (`orderTotalQty` = sum of quantities). >10 orders also trigger a **floating approval nudge for עמיחי**
    (`maybeShowAmichaiApprovalReminder`, mirrors the attendance reminder; once/session, re-fires per login).
    Approve → `pending` → existing purchase flow (delivery+distribution still raises stock).
  - 🧑‍🌾 **הזמנת לקוח** (consumes stock): kibbutz picker; approval by **אביאם/ניתאי**. On approve →
    **deduct each item from the approver's stock → the kibbutz** (movement `customer_supply`), **open a real EMS
    "אספקת ציוד" task** assigned to the approver (queued via the new `createTask` queue kind → created on the next
    connect by anyone), mark the order **`supplied`** (row kept) + the linked requirement **`fulfilled`**.
  - Orders list shows a **type chip** (ספק/לקוח, "ספק 10+" flag) + **ספק/קיבוץ** column; the approve button only
    shows for the correct approver, others see who it's waiting on. New `supplied` status.
  - Verified end-to-end against the bundle: approval matrix (5/12/customer × roles), the toggle, the עמיחי nudge,
    and the customer-approval call sequence (movement → EMS queue → supplied → requirement fulfilled).
- **Dev-page full sub-issue tree (·46)** — the פיתוח tree now reflects GitHub **native sub-issues** (the team's
  real hierarchy), not just the `topic|sub|desc` title text. Cards like #104 (11 sub-issues) whose children point
  at *different* topics were being scattered across the page; now they nest under their card, to **any depth**
  (📂 topic → card → sub-task → … → leaf), each row expandable with its full detail. Cross-topic children keep
  their full path; same-topic prefixes are stripped for readability; a count badge shows each card's sub-tasks;
  search reveals the path to deep matches. **`github` function** change: returns each issue's `parent` via one
  added GraphQL query (graceful → flat grouping if unavailable). **Needs a `github` function redeploy** to light up.
  Verified with a stubbed hierarchy (3 levels deep, cross-topic child preserved, counts correct).
- **Dev-page "עומס לפי עדיפות" (·44)** — a priority-load breakdown in the פיתוח hero: 4 color-coded tiles
  (קריטי / גבוהה / בינונית / נמוכה) with live counts of open tickets per tier, fed by the now-live Projects-v2
  Priority field. Sits below the overview KPIs, above "עומס לפי נושא". Reuses the `.dev-kpi` tile styling.
  Verified: counts bucket correctly (test set 3/2/1/1 → קריטי=3, גבוהה=2, בינונית=1, נמוכה=1).

### Removed
- **Footer dev-hint (·47)** — removed "לחזרה לגיליון הוסף ?sb=0 לכתובת" from the footer (the `?sb=0` flag
  still works; it's just no longer advertised to users). Kept the version stamp.
- **Morning "היום" view (·44)** — removed per request ("לא רוצה את זה באפליקציה כרגע"). Reverted the whole
  ·42 feature: the 🌅 nav page, `js/src/19-today.js`, the today-view dispatch, and the remember-last-page /
  new-day landing (`landOnStartPage`). The app opens on the home page again (·41 behavior). Streamlining /
  automation ideas are being collected separately to brainstorm.
- **Morning "היום" view + smart landing (·42, `19-today.js`):** a new **first** nav page (🌅 היום) that
  aggregates what needs attention *now* — role-aware, pure client-side (no backend/secrets): **דורש טיפול**
  (orders awaiting *your* approval + low-stock relevant to you), **המשימות שלי** (open EMS tasks assigned to
  you → link to the full משימות page), **סטטוס הקמה** (kibbutz pipeline counts). Dark hero greeting + subtle
  load-in animation (`prefers-reduced-motion` respected). **Remember-last-page:** `showPage` persists the page
  + date; `landOnStartPage()` (fired once from `refreshData`) **reopens the last page within the same day**, but
  **lands on היום on a new day** (morning briefing). Verified: render, role-aware user, both landing branches,
  mobile 375 (no overflow). *Note: the recommendations doc's "bottom-nav" and "dev-page 404" items were stale —
  bottom-nav already exists (fixed bar ≤768px), dev page is live (·41).*
- **Dev-tasks color redesign + KPI hero (·41):** the פיתוח page led with a pale, near-styleless tree.
  Added a **dark navy "mission-control" hero band** carrying the page title + **4 live KPI tiles**
  (משימות פתוחות / בפיתוח עכשיו / עודכנו השבוע / נושאים פעילים — all computed from the already-fetched
  ticket list, no new data) and a **"עומס לפי נושא" distribution bar** with a clickable legend that
  **replaces the old jump-chips**. Introduced a **per-topic color system** (`DEV_TOPIC_COLORS`): each
  topic owns one color reused across the bar segment, its legend dot, and its tree section (colored
  **spine** + count pill + body rail) — so a bar slice, its legend chip, and its section read as one color.
  The **"בפיתוח עכשיו"** box became a real **violet card** (violet = "in development" across the app, was
  a near-invisible right-rail only — `.card` was never even defined in CSS). **קריטי/דחוף** priority chip
  is now a **filled red** (was washed-out tint). Static `index.html` heading removed (the hero carries it).
  Verified via computed styles + a static harness at desktop (1040) and mobile (375: 2-col KPIs, no overflow).
- **Visible version stamp** (`גרסה {date}·{N}`) in the footer, **auto-incremented** by `build.mjs`
  from a `VERSION` counter on every build — so each deploy is visibly newer (continues the old ·NN scheme).
- **Dev-tasks interactive navigation:** topic **chips** (click = jump + open the group), **collapsible**
  topic groups (native `<details>`), live **search** box, and a **"🔨 בפיתוח עכשיו"** section
  (open tickets by most-recent activity; `github` fn now returns `updatedAt`). Verified live (build ·30).
- **Dev-tasks visual redesign (·31):** centered max-width column + **3-level hierarchy via nested rails**
  (📂 topic → ↳ sub-topic that *owns* its tasks → task row), rows as full-row links with the **#issue-number
  de-emphasized** to a muted reference (it is *not* a priority), an **optional** priority chip that appears only
  when a ticket actually sets one, and a **mobile-first** layout (≥44px touch targets, no edge-to-edge smear).
  Chosen via a 3-approach design panel (nested-rails won on hierarchy, merged with mobile-comfort spacing).
- **Dev-tasks interactive tree (·34):** reworked to a real 3-level collapsible tree — 📂 topic → **אב parent**
  (click = show/hide its children) → **בן task** (click = expand its **detail**: state, assignee, priority, dates,
  and the ticket **body**). **GitHub is now an explicit icon button** (does NOT toggle the row / is no longer the
  default click). Grouping unified so a 2-part ticket `T|S` and 3-part `T|S|D` with the **same** sub-name **merge**
  into one parent; parents sorted A→Z (Hebrew) so near-identical names sit adjacent (e.g. `ייצוא אקסל` next to
  `ייצוא לאקסל` — they only fully merge if the ticket titles are spelled identically). `github` fn now returns the
  issue **body** (needs a redeploy to populate the detail panel). Verified on a 375px rig (grouping, collapse,
  detail, git-button-doesn't-toggle, search, no overflow).
- **Planning/reference docs:** `docs/vision-budget.md` (what a funded version unlocks) and `docs/team.md`
  (employee roles, field/office split, per-role metrics — basis for the role-based employee cards).
- **Project memory/docs system** under `docs/`: [INDEX](INDEX.md) → architecture, modules,
  data-and-security, operations, backlog. Index-to-small-files layout (load only what's needed).
- This **CHANGELOG**.
- **Stats page** (`stats.html`): fixed rendering (Heebo + emoji fonts, RTL charts, mobile
  table scroll, back-link → index.html) + interactive **time-period** & **region** filters.
- **Employee-management page** (`js/src/17-staff.js`, gated to עידן + עמיחי): per-employee task
  load + status breakdown, system-usage by actions (visits/edits/attendance), upcoming vacations,
  progress bar, and leave-a-message (Supabase `messages` table) + unread popup on next login.
- **`calendar` Edge Function** (`supabase/functions/calendar`): office-calendar read+add via a
  Google service account — EMS-login-gated, least-privilege (single shared calendar, fixed id).
- **Dev-tasks page** (`js/src/18-dev-tasks.js` + `github` Edge Function, gated to עידן + עמיחי):
  read-only live view of the GitHub tickets (`Sigmatec-Energy/tasks`) grouped by **topic → sub-topic**
  (parsed from the title `נושא | תת-נושא | תיאור`), auto-updating. **Working** (pulls 100+ live tickets). Editing (priority/sprint) = phase 2.
- **`github` Edge Function** added to the repo (`supabase/functions/github`) — read-only GitHub-issues
  proxy, EMS-gated, default repo `Sigmatec-Energy/tasks`, with pagination. Token authorized → returns live tickets.
- **EMS connection bubble** + visit-doc **FAB gated to field staff**.
- **Recommendations doc** (`docs/RECOMMENDATIONS-he.md`) — next-stage plan by domain (Hebrew), informed
  by the EMS-validation + BGU-BI projects.
### Changed
- **Calendar backend:** Apps Script → **Supabase service account** (Workspace blocks public
  Apps Script web apps, so the org-owned script couldn't be reached from the public app).
- **`ems-auth` Edge Function** hardened: reads `JWT_SECRET` **per-request** (not at module
  load, so a freshly-set secret is always picked up) and returns an **env diagnostic**
  (variable names + lengths, no values) instead of a cryptic 500 when the secret is missing.
- **Main page decluttered:** "My Tasks" bar moved into the **משימות** page; category **counts merged
  onto the filter chips** (search bar) and the separate stat squares under "company tasks" removed.
- **Stats:** removed the "סוג לקוח" (client-type) chart + wavering list (not tracked).
- **Header:** removed the "העתק קישור" button; **meeting-mode** badge shown only to עידן.
- **Access/roles:** עמיחי (CEO) sees everything (incl. attendance); מתניה no longer sees מלאי;
  עמיחי dropped from the employee cards (CEO, not a managed employee).
- **Employee page → role-based cards:** עידן = company **go-live pipeline** (not a personal bar);
  אביאם/ניתאי = field metrics; מתניה = office/dev (dev-load placeholder pending the task source).
- **EMS connection bubble** in the header — live status + a link to the EMS web system.
  Wording: **🟢 מחובר ל-EMS** / **🔴 אין חיבור ל-EMS** (red when disconnected).
- **Visit-doc FAB** now shows only for field staff (אביאם/ניתאי) with the attendance-type picker;
  hidden for office (עידן/מתניה/עמיחי).
- **Overall-progress bar:** per-color hover tooltips + tap-to-show legend (mobile).
- **Home page renamed** "קיבוצים" → **"דף הבית"** (nav icon → 🏠).
- **Footer version line** RTL fix — version + `?sb=0` isolated with `<bdi>` and split to two lines so the
  mixed Hebrew/latin text stops flipping.
- **EMS bubble** wording → **🟢 מחובר ל-EMS** / **🔴 אין חיבור ל-EMS** (red when disconnected).
### Fixed
- **EMS bubble routing (·48)** — when **disconnected**, the header bubble (🔴 אין חיבור ל-EMS) now opens the
  **in-app EMS connection page** (`showPage('ems')` → `emsLoginPanel`) instead of the external site you can't
  use yet; when **connected** (🟢) it opens the EMS system as before. Verified both states.
- **Dev-tasks priority/status now live (2026-06-23, config-only)** — the `GH_TOKEN` blocker is resolved: the
  token was reissued with `repo + read:org + project` and the `github` fn redeployed. Verified live (127 status
  badges + priority chips over 130 tickets; "בפיתוח עכשיו" from real In-Progress). No code change. *(Confirmed
  Sigmatec-Energy has no SAML SSO, so the previously-assumed SSO-authorize step wasn't needed.)*
- **Low-stock alert "appears twice" (·43)** — for אביאם/עמיחי a meter shortage surfaced **both** in the red
  banner *and* as a red line in the company-orders task list. Root cause: `renderLowStockAlert` added the
  company-task line for everyone, but אביאם/עמיחי also get meters in the banner. Fix: skip the company-task
  meter line for the two banner-users; everyone else (עידן/מתניה/ניתאי, who have no banner) still gets the
  line. Verified in a rig: עמיחי → 1 (banner only); עידן → 1 (line only). *(The benign double-call from
  `refreshData`+`renderInventory` was a red herring — it's idempotent, guarded.)*
- **Priority "קריטי" (·40)** now maps to the top red chip (was falling through unmapped). Tier order: קריטי/דחוף → גבוה → בינוני → נמוך.
- **Dev-tasks now reads GitHub Projects-v2 fields** (·39) — the real source of priority. The function added a
  **GraphQL** query against project **"Sigmatec EMS — Roadmap"** (Sigmatec-Energy #1) and merges **Priority +
  Status** (also type/sprint) by issue number. These live on the **project board**, not the issues — which is why
  labels/body showed nothing (118/122 items have Priority, 122/122 have Status). UI: priority chip + colored
  **Status badge**, and **"בפיתוח עכשיו" is now driven by real Status=In-Progress** (activity-sort fallback).
  Requires `GH_TOKEN` to have the **`project`** scope + a redeploy; **graceful** if absent (tickets still load).
- **Dev-tasks priority now reads a GitHub label** (·38) — not just the body `## עדיפות`. A label containing
  `דחוף`/`גבוה`/`high` → גבוהה, `בינוני`/`medium` → בינונית, `נמוך`/`low` → נמוכה (also 🔴/🟡/🟢). Client-side
  (the function already returns labels) so **no redeploy needed** — the chip appears the moment a ticket is labeled.
  *(Confirmed via `gh`: 0/100 tickets currently have any priority — no labels, no body field — which is why none showed.)*
- **`github` function can no longer hang for minutes** (the dev-tree "cold/stuck" stall). Root cause: the
  EMS-validation `fetch` had **no timeout**, so a slow EMS API stalled the whole function. Added an
  **AbortController timeout** (`fetchT`) on the EMS-validation (8s) + GitHub (12s) calls → worst case fails
  fast. Client: `devFetchTasks` now has a **20s timeout** + a **🔄 נסה שוב** retry button (no more endless
  spinner; shows "השרת מתעורר (cold start)" on timeout). *(Cold starts are inherent to serverless; these make them a brief retry, not a hang.)*
- **Removed the obsolete "📱 שלח לעידן" note + button** from the company-tasks modal — it predated the shared
  database; saving now updates the whole team directly (like the kibbutz cards). Dead `sendCompanyTasksToTeam` removed.
- **Saves no longer fail to "נשמר מקומית/לוקאלית"** (the recurring company-tasks / priority-lists bug). Root
  cause: writes need the **authenticated** Supabase bridge pass, but when it lapsed the write went out as
  **anon** (read-only post-lockdown) and was rejected → localStorage fallback. The write shim now **re-mints
  the pass before every upsert** (`01-data.js`), so all save paths (company-tasks, requirements, tasks, visits,
  orders, attendance…) write authenticated. **`saveCompanyTasks`** also awaits properly with a 12s timeout,
  shows an accurate result, and keeps a local safety copy. Verified on a 375px rig (success + failure paths).
- **Wording (post-Sheets migration):** save buttons "💾 שמור לגיליון" → **"💾 שמור"**; save toasts
  "✅ נשמר/נוסף לגיליון" → **"✅ נשמר/נוסף"** (data now goes to Supabase, not a sheet).
- **Mobile QA pass (≤768px)** — audited every view/modal/nav at ~375px via a 6-area agent sweep + a real
  375px test rig, then one desktop-safe patch (build ·33): **my-tasks bar** was white-on-white **invisible** →
  solid surface + dark labels; **attendance table** scrolled the whole page sideways → wrapped in a scroller;
  **inventory matrix** first column (פריט/קיבוץ name) pinned sticky so it stays while scrolling; **tap targets**
  raised to ≥40px (filter chips, header-meta pills, day-type buttons); **comment-hint** ("לחץ לשליחת הערה")
  was hover-only → now visible on touch; EMS filter-bar controls stack full-width; progress-legend enlarged.
  Verified: no horizontal overflow on any view at 375px; desktop untouched (media-scoped).
- **Low-stock alert** meter label `מונה PM` → full name **`מונה PM135`** (+ precise `PM135` match
  so it can't accidentally bucket other meters).
- **Stats** period filter labeled "(ביקורים/חלוקה)" — it scopes the activity sections, not the
  current-state task KPIs (was misleading; review finding).
- **Staff messages** popup: in-flight guard + removes any existing popup → no double-popup race.
- **Bridge token auto-refresh** (~50 min) so writes don't silently fail after the write-lockdown.
- **Attendance** hidden from עידן (only אביאם/ניתאי see their own; עידן logs in as them if needed).
- **Card "מי מעדכן" field removed** from the edit modal — the updater is auto-recorded as the
  logged-in user (no picker for עידן, no label for others).
- **Login 5xx** (e.g. 502 during an EMS deploy) now shows "⏳ המערכת בעליית גרסה — נא לנסות שוב
  בעוד מספר דקות" instead of the misleading "wrong email/password".
### Security (in progress — #4)
- STEP 1 RLS applied; auth bridge ON (self-verifying, anon fallback).
- `ems-auth` mints an `authenticated` token; `JWT_SECRET` set = the project **Legacy JWT Secret**.
- **VERIFIED ✅:** mint→RLS returns 200 and the on-load bridge logs `🔒 Supabase pass active`.
- **STEP 2 write-lockdown applied + verified** (anon write → 401; reads still work).
- **Review/QA (2 agents)** done. **Pending your SQL:** drop anon-read on `messages` (private notes
  are otherwise readable via the public key). Follow-ups: stronger EMS-token validation, per-user
  message RLS, query-based lockdown, `ems-auth` CORS lock. Full read-lockdown + rotate `service_role` later.

## [2026-06-22] — Supabase migration · PWA · EMS login
### Added
- **EMS login gate** (email/password + 2FA OTP) as the app gate; badge = logout; login spinner.
- **PWA**: manifest, network-first service worker, install button, cache-busting build.
- **Meters** on EMS tasks (⚡/💧 + serial number + admin link).
- One-click **"📅 add to my calendar"** links on calendar events.
- **EMS→Supabase auth bridge** (`ems-auth` Edge Function) + `USE_SB_BRIDGE` flag + STEP 1 RLS.
- **Org Apps Script backend (Option B)** drafted — EMS proxy + office calendar (not yet deployed).
### Changed
- Backend **migrated Google Sheets → Supabase** (Postgres + PostgREST + RLS); verified read parity.
- Monolithic HTML **split into `js/src/*.js` modules** built by `build.mjs`.
- Project relocated to **`Sigmatec Operations App`**; legacy `kibbutz-dashboard` archived.

## [pre-migration] — builds ·20–·29 (Google Sheets era)
- Original dashboard on Google Sheets + Apps Script. History in `archive/changelog/` + git log.
