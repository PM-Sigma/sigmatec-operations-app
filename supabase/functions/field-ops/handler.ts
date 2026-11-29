// field-ops — the logic behind supabase/functions/field-ops/index.ts (פעולות שטח → קריאת מודבוס).
// Spec: docs/superpowers/specs/2026-09-23-field-ops-modbus-design.md §8 + "עידן's rulings".
//
// A thin, strict proxy to the EMS meter-operations API. It NEVER talks to ModbusClient itself
// (Supabase cannot reach the AWS VPC), never scales and never reshapes the ModbusClient reply —
// the app parses and scales it in app/src/lib/fieldops/modbusScale.ts, the one scaling place.
//
// Modes (all POST {token, mode, …}):
//   meters  {siteId}                      the site's Modbus meters (raw EMS rows, trimmed)
//   lookup  {ip[, fresh][, allSites]}     every EMS Modbus meter on that IP (manual mode's table)
//                                         + `scope` (the EMS site the search was limited to) when 0
//   (EMS scopes GET /v1/meters by the caller's saved currentSite — sigmatec-ems meter-scope.helper.ts:129-133 —
//   and has NO per-request override; the only way out is POST /v1/sites/switch, sites.controller.ts:92. So
//   `allSites` is an explicit user choice in the app: it clears the caller's EMS site, then searches fresh.)
//   read    {meterId} | {ip, unit, typeCode[, meterId]}   modbus_read through EMS
//   ping    {meterId} | {ip[, meterId]}   modbus_ping through EMS
//   history {meterId}                     the last 5 EMS operations on that meter
//
// Manual entry of ANY IP (עידן, 27.9): EMS has no ad-hoc read, so the only way to aim a read at
// an IP that is not the meter's PG value is EMS's existing params override (`...dto.params`
// spreads over meterIpAddress/meterDeviceId/meterModbusType — EMS finding F1). The function
// sends ONLY the keys that differ from the carrier meter's PG row, and only those three. The
// EMS audit log then records the read under the carrier meter — a known gap, recorded in the spec.
//
// Pure: every side effect (fetch, the pass check, env) is injected, so handler.test.ts runs the
// whole thing offline.
import { cors, json } from "../_shared/http.ts";
import { ROSTER } from "../ems-auth/identity.js";

/** The EMS types EMS runs `modbus_read` for (sigmatec-ems operation-registry.ts MODBUS_METER_TYPE_CODES,
 *  read-only mirror). Since ModbusClientEms / sigmatec-ems ac470dee0 (26.11.26) the reader's `MeterType` IS
 *  the EMS meter_types.code — no legacy translation; a legacy code reads the wrong register map. */
export const MODBUS_TYPE_CODES: number[] = [10, 11, 12, 13, 14, 15, 20, 21, 22, 23, 24, 25, 40, 41, 42, 43, 126];
/** Every type the manual picker may aim at: the above + types ModbusClientEms reads that EMS does not
 *  offer modbus_read for (QNG33 74, Fineco EM115 489) — they ride a carrier's params override.
 *  Mirrored in app/src/lib/fieldops/modbusScale.ts READER_TYPE_CODES. */
export const READER_TYPE_CODES: number[] = [...MODBUS_TYPE_CODES, 74, 489];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Strict dotted-quad IPv4: four 0–255 octets, no leading zeros, nothing else. */
export function isIPv4(s: unknown): s is string {
  if (typeof s !== "string" || s.length > 15) return false;
  const p = s.split(".");
  return p.length === 4 && p.every((o) => /^(0|[1-9]\d{0,2})$/.test(o) && Number(o) <= 255);
}

/** SSRF guard: IPs that are never a meter — loopback, "this network", link-local (incl. the cloud
 *  metadata 169.254.169.254), multicast, reserved and broadcast. Private LAN/APN ranges and public
 *  addresses stay allowed (עידן: manual entry reads any device IP). */
export function isForbiddenIp(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return a === 127 || a === 0 || (a === 169 && b === 254) || a >= 224;
}

/** Modbus unit id: an integer 1–247 (0 is broadcast, 248+ reserved). */
export function isUnit(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 247;
}

export type Mode = "meters" | "lookup" | "read" | "ping" | "history";
const ALLOWED: Record<Mode, string[]> = {
  meters: ["siteId"],
  lookup: ["ip", "fresh", "allSites"],
  read: ["meterId", "ip", "unit", "typeCode"],
  ping: ["meterId", "ip"],
  history: ["meterId"],
};

export type Req =
  | { mode: "meters"; siteId: string }
  | { mode: "lookup"; ip: string; fresh?: boolean; allSites?: boolean }
  | { mode: "history"; meterId: string }
  | { mode: "read"; meterId?: string; ip?: string; unit?: number; typeCode?: number }
  | { mode: "ping"; meterId?: string; ip?: string };

/** The one input gate. Anything not spelled out here is a 400 — no free-form params ever reach EMS. */
export function validate(body: any): { ok: true; req: Req } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "body must be an object" };
  const mode = body.mode as Mode;
  if (!Object.prototype.hasOwnProperty.call(ALLOWED, mode)) return { ok: false, error: "unknown mode" };
  for (const k of Object.keys(body)) {
    if (k !== "token" && k !== "mode" && !ALLOWED[mode].includes(k)) return { ok: false, error: "unexpected field: " + k };
  }
  const has = (k: string) => body[k] !== undefined && body[k] !== null;
  if (has("meterId") && !(typeof body.meterId === "string" && UUID.test(body.meterId))) return { ok: false, error: "meterId must be a UUID" };
  if (has("siteId") && !(typeof body.siteId === "string" && UUID.test(body.siteId))) return { ok: false, error: "siteId must be a UUID" };
  if (has("ip") && !isIPv4(body.ip)) return { ok: false, error: "ip must be an IPv4 address" };
  if (has("ip") && isForbiddenIp(body.ip)) return { ok: false, error: "ip not allowed" };
  if (has("fresh") && typeof body.fresh !== "boolean") return { ok: false, error: "fresh must be a boolean" };
  if (has("allSites") && typeof body.allSites !== "boolean") return { ok: false, error: "allSites must be a boolean" };
  if (has("unit") && !isUnit(body.unit)) return { ok: false, error: "unit must be an integer 1-247" };
  if (has("typeCode") && !(typeof body.typeCode === "number" && READER_TYPE_CODES.includes(body.typeCode))) {
    return { ok: false, error: "typeCode is not a Modbus meter type" };
  }
  switch (mode) {
    case "meters": return has("siteId") ? { ok: true, req: { mode, siteId: body.siteId } } : { ok: false, error: "siteId required" };
    case "lookup": return has("ip") ? { ok: true, req: { mode, ip: body.ip, fresh: body.fresh === true, allSites: body.allSites === true } } : { ok: false, error: "ip required" };
    case "history": return has("meterId") ? { ok: true, req: { mode, meterId: body.meterId } } : { ok: false, error: "meterId required" };
    case "ping":
      if (!has("meterId") && !has("ip")) return { ok: false, error: "meterId or ip required" };
      return { ok: true, req: { mode, meterId: body.meterId ?? undefined, ip: body.ip ?? undefined } };
    case "read":
      if (!has("meterId") && !has("ip")) return { ok: false, error: "meterId or ip required" };
      if (has("unit") && !has("ip")) return { ok: false, error: "unit needs ip" };
      if (has("typeCode") && !has("ip")) return { ok: false, error: "typeCode needs ip" };
      if (has("ip") && !has("meterId") && !has("typeCode")) return { ok: false, error: "typeCode required for an unregistered ip" };
      return { ok: true, req: { mode, meterId: body.meterId ?? undefined, ip: body.ip ?? undefined, unit: body.unit ?? undefined, typeCode: body.typeCode ?? undefined } };
  }
}

/** Staff only: a verified ems-bridge pass carrying a roster `name`. The viewer (sub "viewer", no name) is refused. */
export function staffGate(payload: Record<string, unknown> | null): { status: number; error: string } | null {
  if (!payload || payload.iss !== "ems-bridge") return { status: 401, error: "unauthorized: invalid pass" };
  if (payload.sub === "viewer") return { status: 403, error: "forbidden: viewer" };
  const name = typeof payload.name === "string" ? payload.name : "";
  if (!(ROSTER as string[]).includes(name)) return { status: 403, error: "forbidden: staff only" };
  return null;
}

/** The fields of an EMS meter row the app uses. Everything else (clients, tags, parents) is dropped. */
export function pickMeter(r: any) {
  if (!r || typeof r !== "object") return null;
  return {
    id: r.id ?? null,
    serialNumber: r.serialNumber ?? null,
    address: r.address ?? null,
    ipAddress: r.ipAddress ?? null,
    deviceNumber: r.deviceNumber ?? null,
    currentMultiplier: r.currentMultiplier ?? null,
    voltageMultiplier: r.voltageMultiplier ?? null,
    powerMultiplier: r.powerMultiplier ?? null,
    site: r.site ? { id: r.site.id ?? null, name: r.site.name ?? null } : null,
    type: r.type ? { code: r.type.code ?? null, key: r.type.key ?? null, name: r.type.name ?? null, powerMultiplier: r.type.powerMultiplier ?? null } : null,
    role: r.role ? { code: r.role.code ?? null } : null,
    lastTransmission: r.lastTransmission ? { callDate: r.lastTransmission.callDate ?? null, goodRow: r.lastTransmission.goodRow ?? null } : null,
  };
}

const unwrapList = (d: any): any[] => Array.isArray(d) ? d : (Array.isArray(d?.data) ? d.data : (Array.isArray(d?.items) ? d.items : []));
const unwrapOne = (d: any): any => (d && d.data && !Array.isArray(d.data)) ? d.data : d;

/** The EMS operation log, reduced to what the page shows. `responseData` passes through untouched. */
export function pickLog(l: any) {
  if (!l || typeof l !== "object") return null;
  return {
    id: l.id ?? null,
    operationCode: l.operationCode ?? null,
    status: l.status ?? null,
    responseData: l.responseData ?? null,
    errorMessage: l.errorMessage ?? null,
    requestParams: l.requestParams ?? null,
    createdAt: l.createdAt ?? null,
    completedAt: l.completedAt ?? null,
    executedBy: l.executedBy ? [l.executedBy.firstName, l.executedBy.lastName].filter(Boolean).join(" ") : null,
  };
}

/** The params override for a manual target: only keys that differ from the carrier's PG row. */
export function overrideParams(
  carrier: { ipAddress?: string | null; deviceNumber?: string | null; type?: { code?: number | null } | null },
  target: { ip?: string; unit?: number; typeCode?: number },
  op: "read" | "ping",
): Record<string, string | number> {
  const p: Record<string, string | number> = {};
  if (target.ip && target.ip !== carrier.ipAddress) p.meterIpAddress = target.ip;
  if (op === "ping") return p;
  const pgUnit = parseInt(String(carrier.deviceNumber ?? ""), 10) || 1;
  const unit = target.unit ?? 1;
  if (target.ip && unit !== pgUnit) p.meterDeviceId = unit;
  const tc = target.typeCode ?? carrier.type?.code ?? null;
  if (target.ip && tc != null && tc !== carrier.type?.code) p.meterModbusType = String(tc);
  return p;
}

/** Is `m` exactly the device the user aimed at (same IP, same unit)? Only then do its multipliers apply. */
export function isSameDevice(m: any, ip: string, unit: number): boolean {
  return !!m && m.ipAddress === ip && (parseInt(String(m.deviceNumber ?? ""), 10) || 1) === unit;
}

export interface Deps {
  fetch: (url: string, init: RequestInit, ms: number) => Promise<Response>;
  /** Verifies the Supabase bridge pass (HS256, JWT_SECRET). null = missing/invalid. */
  verifyPass: (pass: string) => Promise<Record<string, unknown> | null>;
  emsBase: string;
  appOrigin: string;
  /** Optional DEV_ORIGIN secret — a second exact-match origin (local testing). */
  devOrigin?: string;
  /** Server-side log sink for error detail (never sent to the browser). */
  log?: (msg: string, detail: string) => void;
  now?: () => number;
}

export const TIMEOUT = { meta: 20_000, read: 125_000, ping: 65_000 };

class EmsError extends Error { constructor(public status: number, public detail: string) { super(detail); } }

function originFor(req: Request, app: string, dev?: string): string {
  const o = req.headers.get("origin") || "";
  return o === app || (!!dev && o === dev) ? o : app;
}

/** Fixed error codes → the Hebrew sentence the browser gets. EMS/exception text never leaves the function. */
export const ERROR_TEXT: Record<string, string> = {
  "ems-session": "החיבור ל-EMS פג — צריך להתחבר מחדש",
  "ems-forbidden": "אין לך הרשאה לפעולות מונה ב-EMS",
  "timeout": "המונה לא ענה בזמן",
  "not-found": "המונה לא נמצא ב-EMS",
  "ems-bad-request": "EMS דחה את הבקשה",
  "no-ip": "למונה אין כתובת IP ב-EMS",
  "no-type-map": "סוג המונה ב-EMS לא נתמך בקורא המודבוס",
  "not-available": "הפעולה לא זמינה למונה הזה ב-EMS",
  "no-carrier": "לא נמצא ב-EMS מונה מודבוס שדרכו אפשר לקרוא",
  "ems-error": "שגיאה בתקשורת עם EMS",
};

/** A 400 from EMS → a fixed sub-code (matched on EMS's known messages; the text itself is dropped). */
export function badRequestCode(detail: string): string {
  if (/IP address/i.test(detail)) return "no-ip";
  // "No MODBUS meter type mapping…" (before 26.11) / "Meter type N is not supported by the MODBUS reader" (after).
  if (/type mapping|not supported by the MODBUS reader/i.test(detail)) return "no-type-map";
  if (/not available/i.test(detail)) return "not-available";
  return "ems-bad-request";
}

// Per-isolate cache of the all-Modbus-meters index (lookup mode), keyed by the EMS token —
// an EMS user only ever sees the meters EMS lets that token see.
const indexCache = new Map<string, { at: number; rows: any[] }>();
export function clearIndexCache() { indexCache.clear(); }

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const ORIGIN = originFor(req, deps.appOrigin, deps.devOrigin);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(ORIGIN) });
  if (req.method !== "POST") return json({ error: "POST only" }, 405, ORIGIN);

  let body: any = null;
  try { body = await req.json(); } catch { return json({ error: "invalid JSON" }, 400, ORIGIN); }
  const v = validate(body);
  if (!v.ok) return json({ error: v.error }, 400, ORIGIN);
  const token = typeof body.token === "string" ? body.token : "";
  if (!token || token.length > 4096) return json({ error: "unauthorized: EMS login required" }, 401, ORIGIN);

  const pass = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const gate = staffGate(pass ? await deps.verifyPass(pass) : null);
  if (gate) return json({ error: gate.error }, gate.status, ORIGIN);

  const base = deps.emsBase.replace(/\/+$/, "");
  const now = deps.now ?? Date.now;
  const auth = { Authorization: "Bearer " + token };

  async function ems(path: string, init: RequestInit, ms: number): Promise<any> {
    let r: Response;
    try {
      r = await deps.fetch(base + path, { ...init, headers: { ...auth, ...(init.headers || {}) } }, ms);
    } catch (e) {
      const aborted = (e as Error)?.name === "AbortError" || /abort/i.test(String(e));
      throw new EmsError(aborted ? 504 : 502, aborted ? "timeout" : "EMS unreachable");
    }
    const d = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = typeof d?.message === "string" ? d.message : Array.isArray(d?.message) ? d.message.join("; ") : "";
      throw new EmsError(r.status, msg || ("EMS " + r.status));
    }
    return d;
  }
  const get = (path: string) => ems(path, { method: "GET" }, TIMEOUT.meta);
  const TYPES = MODBUS_TYPE_CODES.join(",");

  /** `fresh` skips the 5-minute index cache (a meter created a minute ago is not in it). */
  async function allModbusMeters(fresh = false): Promise<{ rows: any[]; cached: boolean }> {
    const hit = indexCache.get(token);
    if (!fresh && hit && now() - hit.at < 5 * 60_000) return { rows: hit.rows, cached: true };
    const TAKE = 200;
    const first = await get(`/v1/meters?typeCodes=${TYPES}&take=${TAKE}&page=1`);
    const rows = unwrapList(first).map(pickMeter);
    const total = Number(first?.meta?.itemCount ?? first?.meta?.total ?? first?.meta?.count ?? NaN);
    const pages = Number.isFinite(total) ? Math.min(60, Math.ceil(total / TAKE)) : (rows.length === TAKE ? 60 : 1);
    for (let p = 2; p <= pages; p += 6) {
      const batch = [];
      for (let q = p; q < p + 6 && q <= pages; q++) batch.push(get(`/v1/meters?typeCodes=${TYPES}&take=${TAKE}&page=${q}`));
      const got = (await Promise.all(batch)).map((d) => unwrapList(d).map(pickMeter));
      for (const g of got) rows.push(...g);
      if (!Number.isFinite(total) && got.some((g) => g.length < TAKE)) break;
    }
    indexCache.set(token, { at: now(), rows });
    return { rows, cached: false };
  }

  /** The EMS site this caller's meter list is limited to (null = all sites). Never fails the lookup. */
  async function currentScope(): Promise<{ siteId: string; siteName: string | null } | null> {
    try {
      const me = unwrapOne(await get("/v1/users/me"));
      const cs = me?.currentSite;
      const id = typeof cs === "string" ? cs : (cs && typeof cs.id === "string" ? cs.id : "");
      if (!id) return null;
      let name: string | null = cs && typeof cs.name === "string" ? cs.name : null;
      if (!name && UUID.test(id)) {
        try { name = unwrapOne(await get(`/v1/sites/${id}`))?.name ?? null; } catch { name = null; }
      }
      return { siteId: id, siteName: name };
    } catch { return null; }
  }

  async function carrierFor(req: { meterId?: string; ip?: string }): Promise<any> {
    if (req.meterId) return pickMeter(unwrapOne(await get(`/v1/meters/${req.meterId}`)));
    // No EMS meter on that IP: any Modbus meter with an IPv4 carries the override (EMS needs a
    // meter row for the role check and the audit log — the recorded gap).
    const d = await get(`/v1/meters?typeCodes=${TYPES}&take=20&page=1`);
    const c = unwrapList(d).map(pickMeter).find((m) => m && isIPv4(m.ipAddress));
    if (!c) throw new EmsError(409, "no-carrier");
    return c;
  }

  try {
    const r = v.req;
    if (r.mode === "meters") {
      const out: any[] = [];
      for (let p = 1; p <= 10; p++) {
        const rows = unwrapList(await get(`/v1/meters?siteId=${r.siteId}&typeCodes=${TYPES}&take=200&page=${p}`));
        out.push(...rows.map(pickMeter));
        if (rows.length < 200) break;
      }
      return json({ meters: out }, 200, ORIGIN);
    }
    if (r.mode === "lookup") {
      // The user's explicit "search all sites": clear his EMS site (the only EMS mechanism), then search fresh.
      if (r.allSites) {
        await ems("/v1/sites/switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }, TIMEOUT.meta);
        indexCache.delete(token);
      }
      const onIp = (rows: any[]) => rows.filter((m) => m && m.ipAddress === r.ip);
      const first = await allModbusMeters(!!r.fresh || !!r.allSites);
      let rows = onIp(first.rows);
      if (!rows.length && first.cached) rows = onIp((await allModbusMeters(true)).rows);   // one fresh fetch on a cached miss
      if (rows.length) return json({ meters: rows }, 200, ORIGIN);
      return json({ meters: [], scope: await currentScope(), switched: !!r.allSites }, 200, ORIGIN);
    }
    if (r.mode === "history") {
      const d = await get(`/v1/meters/${r.meterId}/operations/history?take=5`);
      return json({ logs: unwrapList(d).map(pickLog) }, 200, ORIGIN);
    }
    // read / ping
    const carrier = await carrierFor(r);
    if (!carrier) return json({ error: "meter not found" }, 404, ORIGIN);
    const params = r.ip ? overrideParams(carrier, r, r.mode) : {};
    const opCode = r.mode === "read" ? "modbus_read" : "modbus_ping";
    const payload = Object.keys(params).length ? { params } : {};
    const log = unwrapOne(await ems(`/v1/meters/${carrier.id}/operations/${opCode}/execute`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    }, r.mode === "read" ? TIMEOUT.read : TIMEOUT.ping));
    // The meter context (multipliers) only when the device read IS that EMS meter.
    const unit = r.mode === "read" ? (r.unit ?? 1) : undefined;
    const same = !r.ip || (r.mode === "ping" ? carrier.ipAddress === r.ip : isSameDevice(carrier, r.ip, unit!));
    return json({
      meter: same ? carrier : null,
      override: Object.keys(params),
      log: pickLog(log),
    }, 200, ORIGIN);
  } catch (e) {
    const logErr = deps.log ?? ((m: string, d: string) => console.error("[field-ops] " + m, d));
    if (e instanceof EmsError) {
      const code = e.status === 401 ? "ems-session" : e.status === 403 ? "ems-forbidden" : e.status === 504 ? "timeout"
        : e.status === 404 ? "not-found" : e.status === 400 ? badRequestCode(e.detail) : e.status === 409 ? "no-carrier" : "ems-error";
      const status = [400, 401, 403, 404, 409, 504].includes(e.status) ? e.status : 502;
      logErr(code + " " + e.status, e.detail.slice(0, 300));
      return json({ error: code, message: ERROR_TEXT[code] }, status, ORIGIN);
    }
    logErr("ems-error", String((e as Error)?.message || e).slice(0, 300));
    return json({ error: "ems-error", message: ERROR_TEXT["ems-error"] }, 502, ORIGIN);
  }
}
