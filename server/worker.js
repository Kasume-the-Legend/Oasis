// Oasis save server: a Cloudflare Worker + D1 database.
// It stores ONE encrypted blob per account. The game encrypts the save in the player's browser with a key made from
// their username + password, so this server never sees a password or a readable save.
// Setup: see server/README.md.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...CORS } });
const MAX_BLOB = 1900000;            // D1 rows hold up to 2 MB
const WINDOW = 15 * 60 * 1000, TRIES = 10;
const HEX64 = /^[0-9a-f]{64}$/;
async function sha256hex(s) { const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); }

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(req.url);
    const g = await gbm(req, env, url); if (g) return g; // Gundam Breaker Mobile server (bottom of file)
    if (req.method !== 'POST') return json({ ok: true, name: 'oasis-save' });
    let b; try { b = await req.json(); } catch (e) { return json({ error: 'Bad request.' }, 400); }
    // ---- friends: "last seen" presence. No login needed; it only stores a random player id and a time. ----
    if (url.pathname === '/ping' || url.pathname === '/seen') {
      const PID = /^[a-f0-9]{16,32}$/;
      if (url.pathname === '/ping') {
        const pid = String(b.pid || ''); if (!PID.test(pid)) return json({ error: 'Bad request.' }, 400);
        await env.DB.prepare('INSERT INTO presence (pid, t) VALUES (?, ?) ON CONFLICT(pid) DO UPDATE SET t = excluded.t').bind(pid, Date.now()).run();
        if (Math.random() < 0.01) await env.DB.prepare('DELETE FROM presence WHERE t < ?').bind(Date.now() - 30 * 86400000).run();
        return json({ ok: true });
      }
      const pids = (Array.isArray(b.pids) ? b.pids : []).map(String).filter((x) => PID.test(x)).slice(0, 100);
      if (!pids.length) return json({ t: {} });
      const rows = await env.DB.prepare('SELECT pid, t FROM presence WHERE pid IN (' + pids.map(() => '?').join(',') + ')').bind(...pids).all();
      const t = {}; for (const r of rows.results || []) t[r.pid] = r.t; return json({ t });
    }
    // ---- party invites to friends who are online in another room: dropped here, picked up within seconds, expire after 3 minutes ----
    if (url.pathname === '/pinv' || url.pathname === '/pinbox') {
      const PID = /^[a-f0-9]{16,32}$/;
      await env.DB.prepare('CREATE TABLE IF NOT EXISTS invites (to_pid TEXT, from_pid TEXT, code TEXT, by TEXT, t INTEGER)').run();
      if (url.pathname === '/pinv') {
        const to = String(b.to || ''), from = String(b.from || ''), code = String(b.code || '').toUpperCase(), by = String(b.by || '').replace(/[\u0000-\u001f<>]/g, '').slice(0, 16);
        if (!PID.test(to) || !PID.test(from) || !/^[A-Z0-9-]{8,24}$/.test(code)) return json({ error: 'Bad request.' }, 400);
        const n = await env.DB.prepare('SELECT COUNT(*) AS c FROM invites WHERE from_pid = ? AND t > ?').bind(from, Date.now() - 60000).first();
        if (n && n.c >= 10) return json({ error: 'Slow down.' }, 429);
        await env.DB.prepare('INSERT INTO invites (to_pid, from_pid, code, by, t) VALUES (?, ?, ?, ?, ?)').bind(to, from, code, by, Date.now()).run();
        return json({ ok: true });
      }
      const pid = String(b.pid || ''); if (!PID.test(pid)) return json({ error: 'Bad request.' }, 400);
      const rows = await env.DB.prepare('SELECT from_pid, code, by, t FROM invites WHERE to_pid = ? AND t > ? ORDER BY t DESC LIMIT 5').bind(pid, Date.now() - 180000).all();
      await env.DB.prepare('DELETE FROM invites WHERE to_pid = ? OR t < ?').bind(pid, Date.now() - 180000).run();
      return json({ inv: (rows.results || []).map((r) => ({ f: r.from_pid, c: r.code, by: r.by })) });
    }
    const id = String(b.id || ''), auth = String(b.auth || '');
    if (!HEX64.test(id) || !HEX64.test(auth)) return json({ error: 'Bad request.' }, 400);
    const a = await sha256hex('oasis-auth|' + auth), now = Date.now(), DB = env.DB;
    const rec = await DB.prepare('SELECT a, t, blob FROM saves WHERE id = ?').bind(id).first();
    const fl = await DB.prepare('SELECT n, t FROM fails WHERE id = ?').bind(id).first();
    if (fl && now - fl.t < WINDOW && fl.n >= TRIES) return json({ error: 'Too many wrong passwords. Try again in 15 minutes.' }, 429);
    if (rec && rec.a !== a) {
      const n = (fl && now - fl.t < WINDOW ? fl.n : 0) + 1;
      await DB.prepare('INSERT INTO fails (id, n, t) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET n = excluded.n, t = excluded.t').bind(id, n, now).run();
      return json({ error: 'Wrong username or password.' }, 401);
    }
    if (fl) await DB.prepare('DELETE FROM fails WHERE id = ?').bind(id).run();
    if (url.pathname === '/load') return rec ? json({ found: true, t: rec.t, blob: rec.blob }) : json({ found: false });
    if (url.pathname === '/save') {
      const blob = String(b.blob || '');
      if (!blob.startsWith('v1:') || blob.length > MAX_BLOB) return json({ error: 'Save too large or invalid.' }, 413);
      await DB.prepare('INSERT INTO saves (id, a, t, blob) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET t = excluded.t, blob = excluded.blob WHERE saves.a = excluded.a').bind(id, a, now, blob).run();
      return json({ ok: true, t: now });
    }
    if (url.pathname === '/delete') { await DB.prepare('DELETE FROM saves WHERE id = ? AND a = ?').bind(id, a).run(); return json({ ok: true }); }
    return json({ error: 'Not found.' }, 404);
  }
};

// =====================================================================================
// Gundam Breaker Mobile private server (personal use).
// The patched game (patch_apk.py) boots from this Worker's address instead of Bandai's.
// Only these paths belong to it: /network/*, /maintenance.json, /api/*, /dl/*, /gbm/log.
// Its tables start with gbm_ and are created automatically on first use.
//
// Boot flow (worked out from libGUNS.so v4.01.03):
//   GET /network/and/na_<ver>.json -> connection config     GET /maintenance.json -> {"Android_En":0}
//   /api/...  JSON (or msgpack), "Authorization: Bearer <token>", errors are {"code","msg"},
//   and every reply carries an "x-append-json" header with AssetVersion / TimeStamp / app version.
// =====================================================================================
const GBM_APP_VERSION = '4.01.03';
const GBM_ASSET_VERSION = 1; // bump when new game data (arcs, music) is uploaded so phones re-download
let gbmCompiled = null, gbmTablesReady = false;

async function gbm(req, env, url) {
  const p = url.pathname;
  if (!(p.startsWith('/network/') || p === '/maintenance.json' || p.startsWith('/api/') || p.startsWith('/dl/') || p === '/gbm/log')) return null;
  try {
    if (!gbmTablesReady) {
      await env.DB.batch([
        env.DB.prepare('CREATE TABLE IF NOT EXISTS gbm_users (token TEXT PRIMARY KEY, uuid TEXT UNIQUE, data TEXT NOT NULL)'),
        env.DB.prepare('CREATE TABLE IF NOT EXISTS gbm_calls (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER, method TEXT, path TEXT, name TEXT, handled INTEGER, body TEXT)'),
      ]);
      gbmTablesReady = true;
    }
    if (p.startsWith('/network/')) return gbmPlain(gbmConnection(url.host));
    if (p === '/maintenance.json') return gbmPlain({ Android_En: 0 });
    if (p === '/gbm/log') return gbmShowLog(env);
    if (p.startsWith('/dl/')) return gbmDownload(url, env);
    return await gbmApi(req, url, env);
  } catch (e) {
    return gbmPlain({ code: 500, msg: String((e && e.stack) || e) }, 500);
  }
}

function gbmConnection(host) {
  return {
    host, port: 443, secure: true, json: true,
    assets_bucket: host, assets_root_dir: '/dl', assets_secure: true,
    download_fqdn: host, webview_fqdn: host, maintenance_fqdn: host, maintenance_path: '/maintenance.json',
    fangage_mode: '', api_timeout: 30000, dl_timeout: 60000, download_check: false, crashinfo_interval: 0,
    webview_accountDelete: '', accountDelete_url_encrypt: false, enable_announce: false,
    announce_url_jp: '', announce_url_en: '', announce_url_ko: '', 'announce_url_zh-tw': '', 'announce_url_zh-hk': '', inquiry_url: '',
  };
}

async function gbmApi(req, url, env) {
  if (!gbmCompiled) {
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    gbmCompiled = GBM_ROUTES.map(([name, u]) => ({
      name, u, holes: (u.match(/%/g) || []).length,
      rx: new RegExp('^' + esc(u).replace(/%(llu|lu|ld|u|d|s)/g, '([^/]+)') + '/?$'),
    })).sort((a, b) => a.holes - b.holes || b.u.length - a.u.length);
  }
  const route = gbmCompiled.find((r) => r.rx.test(url.pathname));
  const params = route ? url.pathname.match(route.rx).slice(1) : [];
  let body = {};
  if (req.method !== 'GET' && req.method !== 'DELETE') {
    const text = await req.text();
    try { body = text ? JSON.parse(text) : {}; } catch (e) { body = { _raw: text.slice(0, 2000) }; }
  }
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const ctx = { env, body, params, token, user: token ? await gbmLoadUser(env, token) : null, save: false };
  const name = route ? route.name : 'Unknown';
  const handler = GBM_HANDLERS[name];
  const result = handler ? await handler(ctx) : {}; // not built yet: {} keeps most screens alive
  await env.DB.prepare('INSERT INTO gbm_calls (t, method, path, name, handled, body) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(Date.now(), req.method, url.pathname, name, handler ? 1 : 0, JSON.stringify(body).slice(0, 4000)).run();
  if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM gbm_calls WHERE t < ?').bind(Date.now() - 7 * 86400000).run();
  if (ctx.save && ctx.user) await gbmSaveUser(env, ctx.user);
  if (result && result.__error) return gbmReply(req, { code: result.__error, msg: result.msg || '' }, result.__error);
  return gbmReply(req, result == null ? {} : result, 200);
}

function gbmReply(req, data, status) {
  const now = Math.floor(Date.now() / 1000);
  const headers = { 'x-append-json': JSON.stringify({ AssetVersion: GBM_ASSET_VERSION, TimeStamp: now, LogoffTime: now, AndroidApplicationVersion: GBM_APP_VERSION, MaintenanceStatus_Android_En: 0 }) };
  if ((req.headers.get('accept') || '').includes('msgpack')) return new Response(gbmMsgpack(data), { status, headers: { ...headers, 'content-type': 'application/x-msgpack' } });
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'content-type': 'application/json; charset=utf-8' } });
}
const gbmPlain = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

async function gbmLoadUser(env, token) {
  const row = await env.DB.prepare('SELECT data FROM gbm_users WHERE token = ?').bind(token).first();
  return row ? JSON.parse(row.data) : null;
}
async function gbmSaveUser(env, user) {
  await env.DB.prepare('INSERT INTO gbm_users (token, uuid, data) VALUES (?, ?, ?) ON CONFLICT(token) DO UPDATE SET data = excluded.data').bind(user.token, user.uuid, JSON.stringify(user)).run();
}
async function gbmFindByUuid(env, uuid) {
  const row = await env.DB.prepare('SELECT data FROM gbm_users WHERE uuid = ?').bind(uuid).first();
  return row ? JSON.parse(row.data) : null;
}

async function gbmDownload(url, env) {
  if (!env.GBM_ASSETS) return new Response('no asset bucket bound yet', { status: 404 });
  const obj = await env.GBM_ASSETS.get(decodeURIComponent(url.pathname.slice(4)));
  if (!obj) return new Response('not found', { status: 404 });
  return new Response(obj.body, { headers: { 'content-length': String(obj.size) } });
}

async function gbmShowLog(env) {
  const { results } = await env.DB.prepare('SELECT * FROM gbm_calls ORDER BY t DESC LIMIT 200').all();
  const rows = (results || []).map((r) => `${new Date(r.t).toISOString()}  ${r.handled ? '  ' : '!!'} ${r.method.padEnd(6)} ${r.path}  (${r.name})  ${r.body}`);
  return new Response('Gundam Breaker Mobile calls, newest first.  !! = not built yet\n\n' + rows.join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

// ---- API handlers, keyed by the game's own API class names ----
const gbmNow = () => Math.floor(Date.now() / 1000);
function gbmNewUser(uuid) {
  const BIG = 999999, now = gbmNow();
  return {
    uuid, token: crypto.randomUUID().replace(/-/g, ''), tutorialValue: 0,
    profile: {
      uid: String(100000000 + Math.floor(Math.random() * 899999999)), name: 'Builder', comment: '', status: 0, lv: 100, mark: 0, exp: 0, enBonusExp: 0,
      energy: 999, maxEnergy: 999, energyRecStartedAt: now, iconId: 0, maxCost: 9999,
      gold: BIG, friendPoint: BIG, buildPoint: BIG, expertPoint: BIG, bonusExpertPoint: 0, collection: 0,
      energyTicket10: 99, energyTicket50: 99, energyTicket100: 99, gachaTicket: 99, skipTicket: 999,
      guildMultiTicket: 99, boxTicket: 99, colorTicket: 99, userTitleId: 0, numFriends: 0, maxFriends: 100,
      partSlot: 9999, itemSlot: 9999, gearSlot: 999, skinSlot: 999, colorSlot: 999, mysetSlot: 20, usingMysetSlot: 0,
      customSkinSlot: 99, creativeMissionSlot: 99, repeatedLoginCount: 1, lastLoginAt: now, lastPlayAt: now, lang: 1, photoNo: 0,
    },
  };
}
const GBM_NOT_LOGGED_IN = { __error: 401, msg: 'not logged in' };
const GBM_HANDLERS = {
  async LoginRegister(ctx) { // first launch
    const uuid = ctx.body.uuid || crypto.randomUUID();
    const user = (await gbmFindByUuid(ctx.env, uuid)) || gbmNewUser(uuid);
    await gbmSaveUser(ctx.env, user);
    return { uuid: user.uuid, token: user.token, user: user.profile };
  },
  async LoginDevice(ctx) { // later launches
    let user = ctx.body.uuid && (await gbmFindByUuid(ctx.env, ctx.body.uuid));
    if (!user) user = gbmNewUser(ctx.body.uuid || crypto.randomUUID());
    user.profile.lastLoginAt = gbmNow();
    await gbmSaveUser(ctx.env, user);
    return { token: user.token, user: user.profile };
  },
  async LoginHandle(ctx) { return ctx.user ? { token: ctx.user.token, user: ctx.user.profile } : GBM_NOT_LOGGED_IN; }, // SafetyNet: always passes
  async UsersGetMe(ctx) { return ctx.user ? ctx.user.profile : GBM_NOT_LOGGED_IN; },
  async UsersGet(ctx) { return ctx.user ? ctx.user.profile : GBM_NOT_LOGGED_IN; },
  async UsersGetMeProfile(ctx) { return ctx.user ? ctx.user.profile : GBM_NOT_LOGGED_IN; },
  async UsersPutMeName(ctx) {
    if (!ctx.user) return GBM_NOT_LOGGED_IN;
    if (ctx.body.name) ctx.user.profile.name = String(ctx.body.name).slice(0, 16);
    ctx.save = true; return ctx.user.profile;
  },
  async UsersPutMeComment(ctx) {
    if (!ctx.user) return GBM_NOT_LOGGED_IN;
    ctx.user.profile.comment = String(ctx.body.comment || '').slice(0, 64);
    ctx.save = true; return ctx.user.profile;
  },
  async TutorialGet(ctx) { return { value: ctx.user ? ctx.user.tutorialValue : 0 }; },
  async TutorialSet(ctx) {
    if (ctx.user) { ctx.user.tutorialValue = Number(ctx.body.value ?? ctx.user.tutorialValue); ctx.save = true; }
    return { value: ctx.user ? ctx.user.tutorialValue : 0 };
  },
  async TutorialSkip(ctx) { if (ctx.user) { ctx.user.tutorialValue = 9999; ctx.save = true; } return { value: 9999 }; },
  async HealthGet() { return { status: 'ok' }; },
  async ServerOptionsGetAll() { return []; },
  async PolicySet() { return {}; },
};

// ---- minimal MessagePack encoder (the game can ask for msgpack instead of JSON) ----
function gbmMsgpack(value) {
  const out = [];
  const u8 = (b) => out.push(b & 0xff);
  const be = (n, bytes) => { n = BigInt(n); for (let i = bytes - 1; i >= 0; i--) u8(Number((n >> BigInt(i * 8)) & 0xffn)); };
  const str = (s) => {
    const b = new TextEncoder().encode(s);
    if (b.length < 32) u8(0xa0 | b.length); else if (b.length < 0x100) { u8(0xd9); u8(b.length); }
    else if (b.length < 0x10000) { u8(0xda); be(b.length, 2); } else { u8(0xdb); be(b.length, 4); }
    for (const x of b) u8(x);
  };
  const walk = (v) => {
    if (v === null || v === undefined) return u8(0xc0);
    if (v === true) return u8(0xc3);
    if (v === false) return u8(0xc2);
    if (typeof v === 'string') return str(v);
    if (typeof v === 'number' && !Number.isInteger(v)) {
      u8(0xcb); const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, v); for (let i = 0; i < 8; i++) u8(dv.getUint8(i)); return;
    }
    if (typeof v === 'number' || typeof v === 'bigint') {
      const n = BigInt(v);
      if (n >= 0n) {
        if (n < 128n) return u8(Number(n));
        if (n < 0x100n) { u8(0xcc); return u8(Number(n)); }
        if (n < 0x10000n) { u8(0xcd); return be(n, 2); }
        if (n < 0x100000000n) { u8(0xce); return be(n, 4); }
        u8(0xcf); return be(n, 8);
      }
      if (n >= -32n) return u8(Number(n));
      if (n >= -0x80n) { u8(0xd0); return u8(Number(n)); }
      if (n >= -0x8000n) { u8(0xd1); return be(n & 0xffffn, 2); }
      if (n >= -0x80000000n) { u8(0xd2); return be(n & 0xffffffffn, 4); }
      u8(0xd3); return be(n & 0xffffffffffffffffn, 8);
    }
    if (Array.isArray(v)) {
      if (v.length < 16) u8(0x90 | v.length); else if (v.length < 0x10000) { u8(0xdc); be(v.length, 2); } else { u8(0xdd); be(v.length, 4); }
      return v.forEach(walk);
    }
    const keys = Object.keys(v);
    if (keys.length < 16) u8(0x80 | keys.length); else if (keys.length < 0x10000) { u8(0xde); be(keys.length, 2); } else { u8(0xdf); be(keys.length, 4); }
    for (const k of keys) { str(k); walk(v[k]); }
  };
  walk(value);
  return new Uint8Array(out);
}

// The game's 345 API calls: [API class name, URL pattern]. Unbuilt ones answer {} and show as !! on /gbm/log.
const GBM_ROUTES = [["UserBattleCircuitMissionsFinishAndRegister","/api/user_battle_circuit_missions/finish_and_register"],["UserGuildDailyMissionsGetOnlineEntryList","/api/user_guild_daily_missions/get_online_entry_list"],["UserMultiMissionsFindRoomByGuildId","/api/user_multi_missions/find_room_by_guild_id/%s"],["CreativeMissionsGetOrderMadeMissionsByPoint","/api/creative_missions/order_event/create_point"],["AccountMigrationConfirmFacebookSimple","/api/account_migration/facebook/confirm/simple"],["UserBattleCircuitMissionsGetComplete","/api/user_battle_circuit_missions/get_complete"],["AccountMigrationDeleteLinkFacebookSimple","/api/account_migration/facebook/delete/simple"],["UserMultiMissionsFindRoomByMission","/api/user_multi_missions/find_room_by_mission"],["UserBattleCircuitMissionsGetReward","/api/user_battle_circuit_missions/get_reward"],["AccountMigrationConfirmSimpleGoogle","/api/account_migration/google/confirm/simple"],["UserBingoAchievementBingoAccomplish","/api/user_bingo_achievement/bingo_accomplish"],["UserCustomColorPostEmissivePalette","/api/user_custom_color/post_emissive_palette"],["UserMultiMissionsJoinAsQuickGuest","/api/user_multi_missions/join_as_quick_guest"],["UserBattleCircuitMissionsGetBuild","/api/user_battle_circuit_missions/get_build"],["AccountMigrationDeleteLinkSimpleGoogle","/api/account_migration/google/delete/simple"],["AccountMigrationConfirmSimpleApple","/api/account_migration/apple/confirm/simple"],["UserCreativeMissionsOfficialFinish","/api/user_creative_missions/official/finish"],["UserDecksEditOperatorBaseMultiple","/api/user_decks/operator_base/edit/multiple"],["UserGuildDailyMissionsGetTopInfo","/api/user_guild_daily_missions/get_top_info"],["UserCreativeMissionsOfficialStart","/api/user_creative_missions/official/start"],["UserBattleCircuitMissionsGetInfo","/api/user_battle_circuit_missions/get_info"],["AccountMigrationDeleteLinkSimpleApple","/api/account_migration/apple/delete/simple"],["AccountMigrationConfirmSimpleBNID","/api/account_migration/bnid/confirm/simple"],["BuildersTrainingsLotteryBoostMark","/api/builders_trainings/lottery_boost_mark"],["CreativeMissionsGetOrderEventRanking","/api/creative_missions/order_event/ranking"],["UserBattleCircuitMissionsRegister","/api/user_battle_circuit_missions/register"],["UserBingoAchievementGetBingo","/api/user_bingo_achievement/bingo_get_list"],["AccountMigrationDeleteLinkSimpleBNID","/api/account_migration/bnid/delete/simple"],["UserCustomColorPostColorPalette","/api/user_custom_color/post_color_palette"],["UserEventMissionsAdventureFinish","/api/user_event_missions/adventure/finish"],["UserGuildDailyMissionsGetReward","/api/user_guild_daily_missions/get_reward"],["UserStoryMissionsAdventureFinish","/api/user_story_missions/adventure/finish"],["CollectionGetCollectionStoryTitleCompleteDataAll","/api/collection/story_title_complete/all"],["CreativeMissionsGetTrendOrderMadeMissions","/api/creative_missions/order_event/trend"],["UserBattleCircuitMissionsFinish","/api/user_battle_circuit_missions/finish"],["UserEventMissionsAdventureStart","/api/user_event_missions/adventure/start"],["UserMultiMissionsJoinByRoomId","/api/user_multi_missions/join_by_room_id"],["UserMultiMissionsPostInvitation","/api/user_multi_missions/post_invitation"],["UserStoryMissionsAdventureStart","/api/user_story_missions/adventure/start"],["UserTutorialMissionChaptersGetAll","/api/user_tutorial_mission_chapters/all"],["AccountMigrationExecuteMigrationFacebook","/api/account_migration/facebook/execute"],["AccountMigrationConfirmFacebook","/api/account_migration/facebook/confirm"],["DebugDeleteOnlineEntryServerCache","/api/debug/deleteOnlineEntryServerCache"],["CreativeMissionsGetOwnMissionBossEnemies","/api/creative_missions/own/boss_enemies"],["UserBattleCircuitMissionsStart","/api/user_battle_circuit_missions/start"],["UserCreativeMissionsTestFinish","/api/user_creative_missions/test/finish"],["AccountMigrationRegistLinkFacebook","/api/account_migration/facebook/create"],["AccountMigrationDeleteLinkFacebook","/api/account_migration/facebook/delete"],["DebugMemcachedClientAsyncSetGetTest","/api/Debug/MemcachedClientAsyncSetTest"],["CreativeMissionsGetNewOrderMadeMissions","/api/creative_missions/order_event/new"],["CreativeMissionsOrderMadeInfo","/api/creative_missions/order_event/top"],["UserAchievementGetAchievementGoalDetailStr","/api/user_achievement/get_goal_details"],["UserGuildAchievementGuildAchievementAccomplish","/api/user_guild_achievement/accomplish"],["UserStoryMissionsBattleFinish","/api/user_story_missions/battle/finish"],["UserBattleCircuitMissionsGetAll","/api/user_battle_circuit_missions/all"],["AccountMigrationExecuteMigrationGoogle","/api/account_migration/google/execute"],["AccountMigrationConfirmGoogle","/api/account_migration/google/confirm"],["DebugMemcachedClientSyncSetGetTest","/api/Debug/MemcachedClientSyncSetTest"],["DebugMemcachedClientReplaceTest","/api/Debug/MemcachedClientReplaceTest"],["CreativeMissionsGetLowClearRateMissions","/api/creative_missions/low_clear_rate"],["CreativeMissionsUpdateCapture","/api/creative_missions/update_capture"],["UserGuildDailyMissionsFinish","/api/user_guild_daily_missions/finish"],["UserItemsReduceGuildShopGradePoint","/api/user_items/reduce_shopgradepoint"],["UserStoryMissionsBattleStart","/api/user_story_missions/battle/start"],["UserDailyMissionChaptersGetAll","/api/user_daily_mission_chapters/all"],["UserMultiMissionChaptersGetAll","/api/user_multi_mission_chapters/all"],["UserEventMissionChaptersGetAll","/api/user_event_mission_chapters/all"],["AccountMigrationRegistLinkGoogle","/api/account_migration/google/create"],["AccountMigrationDeleteLinkGoogle","/api/account_migration/google/delete"],["AccountMigrationExecuteMigrationApple","/api/account_migration/apple/execute"],["AccountMigrationConfirmApple","/api/account_migration/apple/confirm"],["UserGuildDailyMissionsStart","/api/user_guild_daily_missions/start"],["UserGunplaEmblemsGetUserEmblemList","/api/user_gunpla_emblems/user_emblem"],["UserMultiMissionsCreateRoom","/api/user_multi_missions/create_room"],["UserMultiMissionsJoinRandom","/api/user_multi_missions/join_random"],["UserFreeMissionChaptersGetAll","/api/user_free_mission_chapters/all"],["AccountMigrationRegistLinkApple","/api/account_migration/apple/create"],["AccountMigrationDeleteLinkApple","/api/account_migration/apple/delete"],["AccountMigrationExecuteMigrationBNID","/api/account_migration/bnid/execute"],["AccountMigrationConfirmBNID","/api/account_migration/bnid/confirm"],["DebugSafetyNetOfflineVerify","/api/debug/safetynet/verify/offline"],["GuildAppointGuildSubLeader","/api/guild/member/appoint_subleader"],["GuildDismissGuildSubLeader","/api/guild/member/dismiss_subleader"],["PhotoContestGetPhotoGunpla","/api/photo_contest/get_photo_gunpla"],["PhotoGalleryGetPhotoGunpla","/api/photo_gallery/get_photo_gunpla"],["UserCustomColorGetPalettes","/api/user_custom_color/get_palettes"],["UserGunplasInitOnlineEntry","/api/user_gunplas/init_online_entry"],["AccountMigrationRegistLinkBNID","/api/account_migration/bnid/create"],["AccountMigrationDeleteLinkBNID","/api/account_migration/bnid/delete"],["DebugSafetyNetOnlineVerify","/api/debug/safetynet/verify/online"],["CreativeMissionsGetFollowUserMissions","/api/creative_missions/follow_user"],["CreativeMissionsGetOwnMissionEnemies","/api/creative_missions/own/enemies"],["CreativeMissionsRemoveLike","/api/creative_missions/remove_like"],["ShopsExpandCreativeMissionSlot","/api/shops/expand/creative_mission"],["UserCreativeMissionsFinish","/api/user_creative_missions/finish"],["UserDecksEditOperatorBase","/api/user_decks/operator_base/edit"],["UserGunplaColorsGetUserColorList","/api/user_gunpla_colors/user_color"],["UserTutorialMissionsFinish","/api/user_tutorial_missions/finish"],["UserCreativeMissionsStart","/api/user_creative_missions/start"],["DebugOnlineEntryServerCache","/api/Debug/OnlineEntryServerCache"],["CreativeMissionsGetHighRatedMissions","/api/creative_missions/high_rated"],["CreativeMissionsMissionSelectTop","/api/creative_missions/select_top"],["PhotoGalleryInitUserData","/api/photo_gallery/init_user_data"],["UserCustomColorGetColors","/api/user_custom_color/get_colors"],["UserCustomColorPostColor","/api/user_custom_color/post_color"],["UserDecksGetUserOperatorBaseAll","/api/user_decks/operator_base/all"],["UserGrowHangersUseTicket","/api/user_grow_hangers/use_ticket"],["UserTutorialMissionsStart","/api/user_tutorial_missions/start"],["BuildersTrainingsGetInfo","/api/builders_trainings/get_info"],["GuildAppointGuildLeader","/api/guild/member/appoint_leader"],["UserAchievementAccomplish","/api/user_achievement/accomplish"],["UserTutorialMissionsGetAll","/api/user_tutorial_missions/all"],["BuildersTrainingsExecute","/api/builders_trainings/execute"],["CreativeMissionsGetFavoriteMissions","/api/creative_missions/favorite"],["CreativeMissionsGetOfficialMissions","/api/creative_missions/official"],["PhotoContestGetHallOfFamePhotos","/api/photo_contest/hall_of_fame"],["UserArenaMissionsFinish","/api/user_arena_missions/finish"],["UserDailyMissionsFinish","/api/user_daily_missions/finish"],["UserEventMissionsFinish","/api/user_event_missions/finish"],["UserGrowHangersGainExp","/api/user_grow_hangers/gain_exp"],["UserMultiMissionsFinish","/api/user_multi_missions/finish"],["AccountMigrationExecuteMigration","/api/account_migration/execute"],["DebugCacheClear","/api/debug/cache/clear/{table}"],["DebugSerializationTester","/api/Debug/SerializationTester"],["DebugMemcachedClientTest","/api/Debug/MemcachedClientTest"],["DebugMemcachedClientGetTest","/api/Debug/MemcachedClientTest"],["GuildCancellJoinRequest","/api/guild/join/request_cancel"],["GuildGuildJoinAccept","/api/guild/join/request_accept"],["CreativeMissionsGetMissionEnemies","/api/creative_missions/enemies"],["PhotoContestRemoveVote","/api/photo_contest/remove_vote"],["PhotoGalleryGetFollowList","/api/photo_gallery/follow_list"],["PhotoGalleryRemoveLike","/api/photo_gallery/remove_like"],["ShopsExpandCustomColorSlot","/api/shops/expand/custom_color"],["UserArenaMissionsStart","/api/user_arena_missions/start"],["UserDailyMissionsStart","/api/user_daily_missions/start"],["UserEventMissionsStart","/api/user_event_missions/start"],["UserFreeMissionsFinish","/api/user_free_missions/finish"],["UserFriendBattleFinish","/api/user_friend_battle/finish"],["UserMultiMissionsStart","/api/user_multi_missions/start"],["UserMysetRegisterMyset","/api/user_myset/register_myset"],["UserPresentsGetPartRarity","/api/user_presents/part_rarity"],["UserWordGradeCalculateGradePoint","/api/user_word_grade/calculate"],["UserMultiMissionsGetAll","/api/user_multi_missions/all/"],["UserStoryMissionsGetAll","/api/user_story_missions/all/"],["AccountMigrationCreateCode","/api/account_migration/create"],["BonusAbilitySellCodes","/api/bonus_ability/sell_codes"],["DebugCreateEnemyCache","/api/debug/arena/create_enemy"],["PhotoContestGetHighRatedPhotos","/api/photo_contest/high_rated"],["PhotoGalleryGetFollowNewPhotos","/api/photo_gallery/follow_new"],["ShopsExpandCustomSkinSlot","/api/shops/expand/custom_skin"],["ShopsExchangeBlueprint","/api/shops/blueprint/exchange"],["UserDailyMissionsSkip","/api/user_daily_missions/skip"],["UserEventMissionsSkip","/api/user_event_missions/skip"],["UserFreeMissionsStart","/api/user_free_missions/start"],["UserFriendBattleStart","/api/user_friend_battle/start"],["UserGunplaBoxArtsGetAll","/api/user_gunpla_box_arts/all"],["UserDailyMissionsGetAll","/api/user_daily_missions/all"],["UserEventMissionsGetAll","/api/user_event_missions/all"],["CollectionGetCompleteAll","/api/collection/complete/all"],["GuildGetSelfJoinRequest","/api/guild/join/self_request"],["GuildGetGuildJoinRequest","/api/guild/join/request_list"],["GuildGuildJoinDeny","/api/guild/join/request_deny"],["CreativeMissionsGetTrendMissions","/api/creative_missions/trend"],["CreativeMissionsClose","/api/creative_missions/close"],["CreativeMissionsShareMission","/api/creative_missions/share"],["PhotoContestGetRecommendPhotos","/api/photo_contest/recommend"],["PhotoGalleryGetRecommendPhotos","/api/photo_gallery/recommend"],["UserAchievementGetNotice","/api/user_achievement/notice"],["UserFreeMissionsSkip","/api/user_free_missions/skip"],["UserGunplaEmblemsGetAll","/api/user_gunpla_emblems/all"],["UserPresentsGetAllOther","/api/user_presents/all/other"],["UserAchievementIssueNew","/api/user_achievement/issue"],["UserFreeMissionsGetAll","/api/user_free_missions/all"],["CustomAbilityEnhance","/api/custom_ability/enhance"],["CustomSkinSetEmblem","/api/custom_skin/set_emblem"],["DebugGetDummyObject","/api/debug/get_dummy_object"],["FriendRemoveFollowed","/api/friend/remove_followed"],["GuildSearchGuildByCondition","/api/guild/search/condition"],["CreativeMissionsEdit","/api/creative_missions/edit"],["CreativeMissionsOpen","/api/creative_missions/open"],["CreativeMissionsLike","/api/creative_missions/like"],["PhotoContestGetMyPhoto","/api/photo_contest/my_photo"],["PhotoGalleryGetFavoritePhotos","/api/photo_gallery/favorite"],["UserGuildAchievementGet","/api/user_guild_achievement"],["UserGunplaColorsGetAll","/api/user_gunpla_colors/all"],["UserImageSetProfile","/api/user_image/set_profile"],["UserPresentsGetAllParts","/api/user_presents/all/part"],["BonusAbilityEnchant","/api/bonus_ability/enchant"],["CollectionGetReward","/api/collection/get_reward"],["CustomSkinSetColor","/api/custom_skin/set_color"],["DebugCacheClearAll","/api/debug/cache/clear/all"],["DebugAddFollowed","/api/debug/friend/followed"],["GuildSearchGuildByGuildId","/api/guild/search/guild_id"],["CreativeMissionsGetOwnMissions","/api/creative_missions/own"],["CreativeMissionsGetNewMissions","/api/creative_missions/new"],["CreativeMissionsGetMissionsByTag","/api/creative_missions/tag"],["CreativeMissionsTop","/api/creative_missions/top"],["ShopsEnergyRecovery","/api/shops/energy_recovery"],["ShopsExpandPartSlot","/api/shops/expand/partsbox"],["UserGrowHangersGetAll","/api/user_grow_hangers/all"],["UserPresentsGetTakenHistory","/api/user_presents/history"],["UsersGetOnlineEntry","/api/Users/online_entry/%s"],["BoostmarksAwakeningBoostmark","/api/boostmarks/awakening"],["DebugAddUserGoods","/api/debug/add_user_goods"],["DebugThrowException","/api/Debug/ThrowException"],["FriendRemoveFollow","/api/friend/remove_follow"],["FriendGetFollowedList","/api/friend/followed_list"],["CreativeMissionsGetMissionsById","/api/creative_missions/id"],["PhotoContestRemove","/api/photo_contest/remove"],["PhotoContestReport","/api/photo_contest/report"],["PhotoContestReward","/api/photo_contest/reward"],["PhotoGalleryRemove","/api/photo_gallery/remove"],["PhotoGalleryGetOthersPhotosByAuthorId","/api/photo_gallery/others"],["PhotoGalleryReport","/api/photo_gallery/report"],["ShopsExpandItemSlot","/api/shops/expand/itembox"],["ShopsExpandGearSlot","/api/shops/expand/gearbox"],["ShopsExpandSkinSlot","/api/shops/expand/skinbox"],["UserImageSaveIcon","/api/user_image/icon/save"],["BonusAbilityGetCodes","/api/bonus_ability/codes"],["DebugForwardIpInfo","/api/Debug/ForwardIpInfo"],["DebugAddFollow","/api/debug/friend/follow"],["LoginRePaymentInfo","/api/Login/RePaymentInfo"],["PhotoContestGetTrendPhotos","/api/photo_contest/trend"],["PhotoGalleryGetTrendPhotos","/api/photo_gallery/trend"],["ProductcodesVerifyProductCode","/api/productcodes/verify"],["ShopsGetBlueprintShop","/api/shops/blueprint/all"],["ShopsVerifyGoogleReceipt","/api/shops/google/verify"],["UserGunplaEmblemsPost","/api/user_gunpla_emblems"],["UserPartsupdateFavoriteParts","/api/user_parts/favorite"],["cApiFangageRequestConsent","/api/v1/consent/request"],["EventsGetHomeBanners","/api/events/home_banner"],["ArenaUpdateEnemy","/api/arena/update_enemy"],["CustomAbilityGet","/api/custom_ability/all"],["CustomAbilitySet","/api/custom_ability/set"],["DebugRemoteIpInfo","/api/Debug/RemoteIpInfo"],["FriendGetFriendList","/api/friend/friend_list"],["FriendGetFollowList","/api/friend/follow_list"],["GuildGetGuildRankHistory","/api/guild/rank_history"],["GuildSendJoinRequest","/api/guild/join/request"],["GuildLeaveGuild","/api/guild/member/leave"],["PhotoContestPost","/api/photo_contest/post"],["PhotoContestVote","/api/photo_contest/vote"],["PhotoGalleryPost","/api/photo_gallery/post"],["PhotoGalleryLike","/api/photo_gallery/like"],["ServerOptionsGetAll","/api/server_options/get"],["ShopsVerifyAppReceipt","/api/shops/apple/verify"],["ShopsExpandMysetSlot","/api/shops/expand/myset"],["UserGunplaColorsPost","/api/user_gunpla_colors"],["UserJobGradeGet","/api/user_job_grade/get"],["UserPresentsTake","/api/user_presents/take"],["UserPresentsSell","/api/user_presents/sell"],["UserSkinsEnhance","/api/user_skins/enhance"],["TreasureBoxTake","/api/treasure_box/take"],["DebugLocalIpInfo","/api/Debug/LocalIpInfo"],["DebugInsertParts","/api/Debug/InsertParts"],["GuildKickGuildMember","/api/guild/member/kick"],["PhotoContestGetNewPhotos","/api/photo_contest/new"],["RankingGetOwnArena","/api/ranking/own_arena"],["UserGrowHangersPost","/api/user_grow_hangers"],["UserPresentsGetAll","/api/user_presents/all"],["UserGunplasGetAll","/api/user_gunplas/all"],["cApiFangageGetConsent","/api/v1/consent_infos"],["UserAchievementGet","/api/user_achievement"],["UserMissionTopGet","/api/user_mission_top"],["ArenaInitEnemy","/api/arena/init_enemy"],["GuildPostStampForGuildChat","/api/guild/chat/stamp"],["GuildPostFixedPhraseForGuildChat","/api/guild/chat/fixed"],["ShopsGetGunplaShop","/api/shops/gunpla/all"],["ShopsGetCourseShop","/api/shops/course/all"],["UsersGetMeProfile","/api/Users/me/profile"],["UsersPutMeComment","/api/Users/me/comment"],["BoostmarksSellBoostmark","/api/boostmarks/sell"],["BattleContinue","/api/battle/continue"],["CustomSkinGet","/api/custom_skin/all"],["GachasPurchase","/api/gachas/purchase"],["GuildPostTextForGuildChat","/api/guild/chat/text"],["PartsAwakeningPost","/api/parts_awakening"],["ShopsGetGuildShop","/api/shops/guild/all"],["UserImageSave","/api/user_image/save"],["UserItemsSell","/api/user_items/sell"],["UserPartsSell","/api/user_parts/sell"],["UserSkinsSell","/api/user_skins/sell"],["UserSkinsLock","/api/user_skins/lock"],["UserGearsLockGear","/api/user_gears/lock"],["UserGearsSellGears","/api/user_gears/sell"],["UsersGetPlayTime","/api/Users/playTime"],["BoostmarksGetAllBoostmark","/api/boostmarks/all"],["BoostmarksSetBoostmark","/api/boostmarks/set"],["EventFlagGet","/api/event_flag/get"],["EventFlagSet","/api/event_flag/set"],["GuildGetGuildChat","/api/guild/chat/get"],["LoginRegister","/api/Login/Register"],["SafetyNetGet","/api/safety_net/get"],["ShopsGeHaroShop","/api/shops/haro/all"],["ShopsGetItemShop","/api/shops/item/all"],["ShopsRegistBirthday","/api/shops/birthday"],["UserDecksGetAll","/api/user_decks/all"],["UserImageGetAll","/api/user_image/all"],["UserItemsGetAll","/api/user_items/all"],["UserMysetGetAll","/api/user_myset/all"],["UserPartsGetAll","/api/user_parts/all"],["UserRightGetAll","/api/user_right/all"],["UserSkinsGetAll","/api/user_skins/all"],["UserSkinsSet","/api/user_skins/set"],["UserTitleSet","/api/user_title/set"],["UsersSetPlayTime","/api/Users/playTime"],["UserGearsGetGears","/api/user_gears/all"],["UserGearsSetGears","/api/user_gears/set"],["NewMarkHome","/api/new_mark/home"],["TutorialSkip","/api/tutorial/skip"],["AlternateGetAllAlternationShop","/api/alternate/all"],["FriendFollow","/api/friend/follow"],["GuildGetGuildRankingDetailed","/api/guild/ranking"],["PartsBreakupPost","/api/parts_breakup"],["PartsEnhancePost","/api/parts_enhance"],["ShopsPreparePurchaseProduct","/api/shops/prepare"],["UsersPutMeName","/api/Users/me/name"],["GuildCreate","/api/guild/create"],["GuildUpdate","/api/guild/update"],["LoginDevice","/api/Login/Device"],["LoginHandle","/api/Login/Handle"],["ShopsUpdateShopProduct","/api/shops/update"],["TreasureBoxGet","/api/treasure_box"],["TutorialSet","/api/tutorial/set"],["TutorialGet","/api/tutorial/get"],["UserGunplasPost","/api/user_gunplas"],["CustomSkinPost","/api/custom_skin"],["LogEnquete","/api/log/enquete"],["OptionPost","/api/option/post"],["EventsGetAllEvents","/api/events/all"],["DebugPing","/api/Debug/Ping"],["GachasGetAll","/api/gachas/all"],["LogAction","/api/log/action"],["OptionGet","/api/option/get"],["PolicySet","/api/policy/set"],["UserDecksPost","/api/user_decks"],["ArenaTop","/api/arena/top"],["AlternatePost","/api/alternate"],["GuildGuildLogin","/api/guild/top"],["ShopsGetAllShop","/api/shops/all"],["ShopsBuyShopProduct","/api/shops/buy"],["GuildGetSelfGuildInfo","/api/guild/me"],["UsersGetMe","/api/Users/me"],["UsersGet","/api/Users/%s"],["HealthGet","/api/health"]];
