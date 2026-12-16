// ============================================================
//  כספי הבית — גשר בנק לטלפון (Termux באנדרואיד)
//  רץ על הטלפון שלך בלבד (127.0.0.1:17345). מתחבר לבנק/אשראי עם
//  israeli-bank-scrapers (אותו מנוע של כספיון) ושולח את התנועות ל-Worker.
//  פרטי הכניסה לבנק נשמרים רק בקובץ config.json שבתיקייה הזו.
// ============================================================
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createScraper, SCRAPERS } = require('israeli-bank-scrapers');

const PORT = 17345;
const VERSION = 7;
// הכרומיום של Termux. אין באנדרואיד ארגז חול ולא /dev/shm, לכן הדגלים האלה
const CHROME = process.env.KB_CHROME || '/data/data/com.termux/files/usr/bin/chromium-browser';
const CHROME_ARGS = ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--no-zygote'];
const LOG_FILE = path.join(__dirname, 'bridge.log');
const SHOT_FILE = path.join(__dirname, 'last-failure.png');
const CFG_FILE = path.join(__dirname, 'config.json');
const DEFAULTS = {
  workerUrl: 'https://opex.meny85502.workers.dev',
  importKey: '',
  allowedOrigin: 'https://meny0583285502.github.io',
  daysBack: 60,
  includePending: false,
  accounts: [],
  lastRun: null,
  schedule: '07:00, 13:00, 20:00', // שעות לעדכון אוטומטי (ריק = בלי)
  remote: true,                    // לאפשר עדכון מהטלפון (דרך האתר / האפליקציה)
};
const HE_NAMES = { leumi: 'בנק לאומי', hapoalim: 'בנק הפועלים', discount: 'בנק דיסקונט', mizrahi: 'מזרחי טפחות', mercantile: 'מרכנתיל',
  otsarHahayal: 'אוצר החייל', beinleumi: 'הבינלאומי', massad: 'מסד', yahav: 'יהב', union: 'איגוד', max: 'מקס', visaCal: 'כאל (ויזה)',
  isracard: 'ישראכרט', amex: 'אמריקן אקספרס', behatsdaa: 'בהצדעה', beyahadBishvilha: 'ביחד בשבילך', pagi: 'פאגי', oneZero: 'וואן זירו' };
const FIELD_HE = { username: 'שם משתמש', userCode: 'קוד משתמש', password: 'סיסמה', id: 'תעודת זהות', num: 'מספר', card6Digits: '6 ספרות אחרונות של הכרטיס',
  nationalID: 'תעודת זהות', email: 'אימייל', phoneNumber: 'טלפון', otpLongTermToken: 'טוקן OTP' };
const ERR_HE = { INVALID_PASSWORD: 'סיסמה או שם משתמש שגויים', CHANGE_PASSWORD: 'הבנק מבקש להחליף סיסמה — היכנס פעם אחת לאתר הבנק והחלף',
  ACCOUNT_BLOCKED: 'החשבון חסום', TIMEOUT: 'הבנק לא הגיב בזמן — נסה שוב', GENERIC: 'שגיאה כללית', GENERAL_ERROR: 'שגיאה כללית' };

let cfg = load();
let running = false;

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')) }; } catch { return { ...DEFAULTS }; }
}
function save() { fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 }); fs.chmodSync(CFG_FILE, 0o600); }
const log = (...a) => console.log(new Date().toLocaleString('he-IL'), ...a);

// ---------- scraping ----------
// ---------- התקדמות ----------
const STAGE = { START_SCRAPING: [0.05, 'מתחיל'], INITIALIZING: [0.1, 'פותח דפדפן'], LOGGING_IN: [0.2, 'מתחבר'], LOGIN_SUCCESS: [0.4, 'מושך תנועות'],
  LOGIN_FAILED: [1, 'ההתחברות נכשלה'], CHANGE_PASSWORD: [1, 'צריך להחליף סיסמה'], TERMINATING: [0.85, 'סוגר'], END_SCRAPING: [0.88, 'סיים למשוך'] };
let job = null; // { running, startedAt, accounts: {label: {frac, stage, at}}, results, finishedAt, error }
function setStage(label, frac, stage) { if (job && job.accounts[label]) Object.assign(job.accounts[label], { frac, stage, at: Date.now() }); }
function jobView() {
  if (!job) return { running: false };
  const accs = Object.entries(job.accounts).map(([label, a]) => {
    let f = a.frac;
    if (a.stage === 'מושך תנועות') f = Math.min(0.85, 0.4 + (Date.now() - a.at) / 1000 / 60 * 0.45); // אין אירוע בזמן המשיכה: מתקדם לאט עד 85%
    return { label, percent: Math.round(f * 100), stage: a.stage };
  });
  const percent = accs.length ? Math.round(accs.reduce((x, a) => x + a.percent, 0) / accs.length) : 0;
  return { running: job.running, startedAt: job.startedAt, seconds: Math.round(((job.finishedAt || Date.now()) - job.startedAt) / 1000), percent: job.running ? Math.min(99, percent) : 100, accounts: accs, results: job.running ? null : job.results, error: job.error || null };
}
async function scrapeAccount(acc) {
  const startDate = new Date(Date.now() - (Number(cfg.daysBack) || 60) * 864e5);
  const scraper = createScraper({ companyId: acc.companyId, startDate, combineInstallments: false, showBrowser: false, executablePath: CHROME, args: CHROME_ARGS, timeout: 90000, defaultTimeout: 90000, storeFailureScreenShotPath: SHOT_FILE, includeRawTransaction: true });
  log('מתחבר ל-' + acc.label);
  scraper.onProgress((cid, p) => { const st = STAGE[p && p.type]; if (st) setStage(acc.label, st[0], st[1]); });
  const res = await scraper.scrape(acc.credentials);
  setStage(acc.label, 0.92, 'שולח לאתר');
  if (!res.success) throw new Error(ERR_HE[res.errorType] || res.errorMessage || res.errorType || 'שגיאה');
  const accounts = (res.accounts || []).map(a => {
    const all = a.txns || [];
    return {
      accountNumber: a.accountNumber,
      savingsAccount: !!a.savingsAccount,
      balance: readBalance(a.balance, all),
      txns: all.filter(t => cfg.includePending || t.status !== 'pending').map(({ rawTransaction, ...t }) => t),
    };
  });
  const count = accounts.reduce((s, a) => s + a.txns.length, 0);
  const balances = accounts.filter(a => a.balance != null && !a.savingsAccount).map(a => a.balance);
  const perAcc = accounts.map(a => ({ account: String(a.accountNumber || ''), count: a.txns.length, all: (res.accounts.find(x => x.accountNumber === a.accountNumber)?.txns || []).length }));
  log(acc.label + ': נמשכו ' + count + ' תנועות (' + perAcc.map(x => `${x.account}: ${x.count}`).join(', ') + '), יתרה: ' + (balances.length ? balances.join(', ') : 'לא התקבלה'));
  const r = await fetch(cfg.workerUrl.replace(/\/+$/, '') + '/api/bank/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Import-Key': cfg.importKey },
    body: JSON.stringify({ [acc.companyId]: { accounts } }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('ה-Worker החזיר שגיאה: ' + (d.error || r.status));
  return { accounts: perAcc, scraped: count, added: d.added || 0, duplicates: d.duplicates || 0, balance: balances.length ? balances.reduce((x, y) => x + y, 0) : null, card: ['visaCal', 'max', 'isracard', 'amex'].includes(acc.companyId) };
}
// יתרה: מה שהבנק מחזיר, ואם הגיע כטקסט ("₪14,238.55") או לא הגיע, מנסים מהיתרה שרשומה בתנועה האחרונה
function readBalance(v, txns) {
  const num = x => { if (typeof x === 'number') return isFinite(x) ? x : null; if (typeof x !== 'string') return null; const n = parseFloat(x.replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : null; };
  const direct = num(v);
  let fromRaw = null;
  const sorted = txns.filter(t => t.rawTransaction && t.status !== 'pending').sort((a, b) => String(b.date).localeCompare(String(a.date)));
  for (const t of sorted) {
    const key = Object.keys(t.rawTransaction || {}).find(k => /balance|יתרה/i.test(k));
    if (key) { fromRaw = num(t.rawTransaction[key]); if (fromRaw != null) break; }
  }
  // הספרייה לפעמים קוראת "14,238.55" כ-14, אז אם היתרה מהתנועה האחרונה גדולה בהרבה, היא הנכונה
  if (fromRaw != null && (direct == null || Math.abs(direct) * 50 < Math.abs(fromRaw))) return fromRaw;
  return direct;
}

async function runAll(accountId) {
  if (running) throw new Error('עדכון כבר רץ כרגע');
  if (!cfg.importKey) throw new Error('לא הוגדר IMPORT_KEY בגשר');
  const list = cfg.accounts.filter(a => a.active !== false && (!accountId || a.id === accountId));
  if (!list.length) throw new Error('לא הוגדרו חשבונות בגשר');
  running = true;
  job = { running: true, startedAt: Date.now(), accounts: Object.fromEntries(list.map(a => [a.label, { frac: 0, stage: 'ממתין', at: Date.now() }])), results: null };
  const results = new Array(list.length);
  try {
    // בטלפון: חשבון אחד בכל פעם, כדי לא להעמיס על הזיכרון
    let next = 0;
    const worker = async () => { while (next < list.length) { const i = next++, acc = list[i];
      try { results[i] = { label: acc.label, ok: true, ...(await scrapeAccount(acc)) }; setStage(acc.label, 1, 'הסתיים'); }
      catch (e) { log(acc.label + ' נכשל:', e.message); results[i] = { label: acc.label, ok: false, error: e.message }; setStage(acc.label, 1, 'נכשל'); } } };
    await worker();
  } finally { running = false; job.running = false; job.finishedAt = Date.now(); job.results = results; }
  cfg.lastRun = { at: new Date().toISOString(), results }; save();
  refreshSummary().catch(e => log('חישוב הסיכום לווידג\'ט נכשל:', e.message));
  return results;
}
const W = p => cfg.workerUrl.replace(/\/+$/, '') + p;
const resultsText = rs => (rs || []).map(r => r.ok ? `✓ ${r.label}: חדשות ${r.added}` : `✗ ${r.label}: ${r.error}`).join(' · ');

// אחרי עדכון: פותחים את האתר בדפדפן נסתר לכמה שניות, כדי שיחשב את הסכומים וישמור אותם לווידג'ט בטלפון
async function refreshSummary() {
  if (!cfg.importKey || !cfg.allowedOrigin) return;
  let puppeteer; try { puppeteer = require('puppeteer'); } catch { return; }
  const r = await fetch(W('/api/bridge/token'), { method: 'POST', headers: { 'X-Import-Key': cfg.importKey } });
  const d = await r.json().catch(() => ({})); if (!d.token) return;
  const site = cfg.allowedOrigin.replace(/\/+$/, '') + (cfg.sitePath || '/OPEX/');
  const br = await puppeteer.launch({ headless: true, executablePath: CHROME, args: CHROME_ARGS, timeout: 90000 });
  try {
    const pg = await br.newPage();
    await pg.goto(site, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pg.evaluate(t => { localStorage.setItem('kb_token', t); localStorage.setItem('kb_last', String(Date.now())); localStorage.setItem('kb_view', 'home'); }, d.token);
    await pg.reload({ waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise(res => setTimeout(res, 6000));
    log('הסיכום לווידג\'ט עודכן');
  } finally { await br.close().catch(() => {}); }
}

// ---------- עדכון לפי שעון ----------
// הטלפון עלול "לישון" בדיוק בדקה של העדכון, לכן שעה שפוספסה מתבצעת גם עד שעתיים אחר כך
const startedAt = Date.now();
let lastSlot = 0;
function dueSlot(schedule, now, lastRunAt) {
  const times = String(schedule || '').split(/[,\s]+/).filter(t => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t));
  const slots = times.map(t => { const [h, m] = t.split(':').map(Number); const d = new Date(now); d.setHours(h, m, 0, 0); return d.getTime(); }).filter(t => t <= now && now - t < 2 * 36e5);
  const slot = Math.max(0, ...slots);
  return slot && slot > (lastRunAt || 0) ? slot : 0;
}
function scheduleTick() {
  if (running || !cfg.importKey || !cfg.accounts.length || Date.now() - startedAt < 15000) return;
  const slot = dueSlot(cfg.schedule, Date.now(), cfg.lastRun && Date.parse(cfg.lastRun.at));
  if (!slot || slot === lastSlot) return;
  lastSlot = slot; log('עדכון אוטומטי לפי שעון');
  runAll().catch(e => log('עדכון אוטומטי נכשל:', e.message));
}
setInterval(scheduleTick, 20000);

// ---------- עדכון מרחוק: שואלים את השרת כל חצי דקה אם ביקשו עדכון ----------
async function remoteTick() {
  if (!cfg.remote || !cfg.importKey || !cfg.workerUrl || running) return;
  try {
    const r = await fetch(W('/api/bridge/poll'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Import-Key': cfg.importKey },
      body: JSON.stringify({ version: VERSION, accounts: cfg.accounts.length, schedule: cfg.schedule, running, device: 'phone' }) });
    const d = await r.json().catch(() => ({}));
    if (!d.run) return;
    log('התקבלה בקשת עדכון מהאתר');
    let msg;
    try { msg = resultsText(await runAll()); } catch (e) { msg = 'נכשל: ' + e.message; }
    await fetch(W('/api/bridge/done'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Import-Key': cfg.importKey }, body: JSON.stringify({ msg }) }).catch(() => {});
  } catch (e) { /* אין אינטרנט כרגע */ }
}
setInterval(remoteTick, 30000); setTimeout(remoteTick, 3000);

// ---------- http ----------
function send(res, status, data, origin, type = 'application/json; charset=utf-8') {
  const h = { 'Content-Type': type, 'Cache-Control': 'no-store' };
  if (origin) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET,POST,OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Access-Control-Allow-Private-Network'] = 'true';
    h['Vary'] = 'Origin';
  }
  res.writeHead(status, h);
  res.end(typeof data === 'string' ? data : JSON.stringify(data));
}
function readBody(req) {
  return new Promise(r => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch { r({}); } }); });
}

const server = http.createServer(async (req, res) => {
  const host = (req.headers.host || '').toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return send(res, 403, { error: 'host' });
  const origin = req.headers.origin || '';
  const local = !origin || origin === `http://127.0.0.1:${PORT}` || origin === `http://localhost:${PORT}`;
  // משווים רק את הדומיין: גם "https://x.github.io/OPEX/" נחשב https://x.github.io
  const toOrigin = u => { try { return new URL(String(u || '').trim()).origin; } catch { return String(u || '').trim().replace(/\/+$/, ''); } };
  const app = origin && toOrigin(origin) === toOrigin(cfg.allowedOrigin);
  const corsOrigin = app ? origin : null;
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'OPTIONS') return send(res, app ? 204 : 403, '', corsOrigin);
  if (!local && !app) return send(res, 403, { error: 'origin not allowed' });

  try {
    // --- זמין גם לאתר כספי הבית ---
    if (p === '/api/status') {
      return send(res, 200, { ok: true, version: VERSION, device: 'phone', running, lastRun: cfg.lastRun, configured: !!cfg.importKey,
        accounts: cfg.accounts.map(a => ({ id: a.id, label: a.label, companyId: a.companyId, active: a.active !== false })) }, corsOrigin);
    }
    if (p === '/api/progress') return send(res, 200, jobView(), corsOrigin);
    if (p === '/api/scrape' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.async) { // מתחיל ברקע ומחזיר מיד; האתר שואל /api/progress
        if (running) return send(res, 200, { ok: true, started: false, already: true }, corsOrigin);
        runAll(b.accountId).catch(e => { job = { running: false, startedAt: Date.now(), finishedAt: Date.now(), accounts: {}, results: [], error: e.message }; });
        return send(res, 200, { ok: true, started: true }, corsOrigin);
      }
      try { return send(res, 200, { ok: true, results: await runAll(b.accountId) }, corsOrigin); }
      catch (e) { return send(res, 400, { error: e.message }, corsOrigin); }
    }
    // --- רק מדף ההגדרות המקומי ---
    if (!local) return send(res, 403, { error: 'local only' });
    if (p === '/' || p === '/index.html') return send(res, 200, SETUP_HTML, null, 'text/html; charset=utf-8');
    if (p === '/api/log') { let t = ''; try { t = fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-60).join('\n'); } catch {} return send(res, 200, { log: t, shot: fs.existsSync(SHOT_FILE) }); }
    if (p === '/api/shot') { // צילום המסך של הבנק מהפעם האחרונה שההתחברות נכשלה
      if (!fs.existsSync(SHOT_FILE)) return send(res, 404, { error: 'אין צילום' });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }); return res.end(fs.readFileSync(SHOT_FILE));
    }
    if (p === '/api/companies') {
      return send(res, 200, Object.entries(SCRAPERS).map(([id, s]) => ({ id, name: HE_NAMES[id] || s.name, fields: s.loginFields.map(f => ({ id: f, label: FIELD_HE[f] || f })) })));
    }
    if (p === '/api/config' && req.method === 'GET') {
      const { accounts, importKey, ...rest } = cfg;
      return send(res, 200, { ...rest, importKeySet: !!importKey, accounts: accounts.map(a => ({ id: a.id, label: a.label, companyId: a.companyId, active: a.active !== false })) });
    }
    if (p === '/api/config' && req.method === 'POST') {
      const b = await readBody(req);
      for (const k of ['workerUrl', 'allowedOrigin']) if (typeof b[k] === 'string' && b[k].trim()) cfg[k] = b[k].trim();
      if (typeof b.importKey === 'string' && b.importKey.trim()) cfg.importKey = b.importKey.trim();
      if (b.daysBack) cfg.daysBack = Math.min(365, Math.max(1, Number(b.daysBack) || 60));
      if (typeof b.includePending === 'boolean') cfg.includePending = b.includePending;
      if (typeof b.schedule === 'string') cfg.schedule = b.schedule.trim();
      if (typeof b.remote === 'boolean') cfg.remote = b.remote;
      save(); return send(res, 200, { ok: true });
    }
    if (p === '/api/accounts' && req.method === 'POST') {
      const b = await readBody(req);
      if (!SCRAPERS[b.companyId]) return send(res, 400, { error: 'חברה לא מוכרת' });
      const credentials = {};
      for (const f of SCRAPERS[b.companyId].loginFields) {
        if (!b.credentials || !String(b.credentials[f] || '').trim()) return send(res, 400, { error: 'חסר: ' + (FIELD_HE[f] || f) });
        credentials[f] = String(b.credentials[f]).trim();
      }
      cfg.accounts.push({ id: Date.now().toString(36), companyId: b.companyId, label: (b.label || HE_NAMES[b.companyId] || b.companyId).trim(), credentials, active: true });
      save(); return send(res, 200, { ok: true });
    }
    if (p === '/api/accounts/delete' && req.method === 'POST') {
      const b = await readBody(req);
      cfg.accounts = cfg.accounts.filter(a => a.id !== b.id); save(); return send(res, 200, { ok: true });
    }
    if (p === '/api/test-worker' && req.method === 'POST') {
      const r = await fetch(cfg.workerUrl.replace(/\/+$/, '') + '/api/bank/import', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Import-Key': cfg.importKey }, body: '[]' });
      const d = await r.json().catch(() => ({}));
      // 400 "לא נמצאו תנועות" = המפתח תקין; 401 = מפתח שגוי
      return send(res, 200, { ok: r.ok || r.status === 400, message: r.status === 401 ? 'מפתח IMPORT_KEY שגוי' : (r.ok || r.status === 400) ? 'החיבור ל-Worker תקין ✓' : (d.error || ('סטטוס ' + r.status)) });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: e.message }, corsOrigin); }
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') { console.log('הגשר כבר פועל (פורט ' + PORT + ').'); process.exit(0); }
  throw e;
});
server.listen(PORT, '127.0.0.1', () => log('גשר כספי הבית פועל: http://127.0.0.1:' + PORT));

// ---------- דף ההגדרות ----------
const SETUP_HTML = `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>גשר כספי הבית</title><style>
body{font-family:system-ui,Segoe UI,Arial;background:#f5f3ec;color:#1c2622;margin:0;padding:20px}
.w{max-width:620px;margin:auto}h1{color:#0f5c4c;font-size:24px}
.c{background:#fff;border-radius:14px;padding:16px;margin-bottom:14px;box-shadow:0 2px 10px rgba(0,0,0,.05)}
h2{font-size:17px;margin:0 0 10px}label{display:block;font-size:13px;color:#6b756f;margin:10px 0 4px}
input,select{width:100%;box-sizing:border-box;padding:10px;border:1px solid #e4e1d6;border-radius:9px;font:inherit}
button{background:#0f5c4c;color:#fff;border:0;border-radius:9px;padding:10px 16px;font:inherit;font-weight:700;cursor:pointer;margin-top:12px}
button.g{background:#e3efe9;color:#0f5c4c}button.d{background:#f8e7e2;color:#b3432e;margin:0}
.acc{display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #eee}
.m{font-size:13px;color:#6b756f}.ok{color:#2b7a3d}.er{color:#b3432e}.ck{display:flex;gap:8px;align-items:center;margin-top:10px}.ck input{width:auto}
#msg{white-space:pre-line}
</style></head><body><div class="w">
<h1>גשר כספי הבית</h1>
<p class="m">הגשר רץ על הטלפון הזה בלבד. פרטי הכניסה לבנק נשמרים רק בטלפון, באזור הפרטי של Termux, ולא נשלחים לשום מקום חוץ מאתר הבנק עצמו.</p>
<div class="c"><h2>1. חיבור לכספי הבית</h2>
<label>כתובת ה-Worker</label><input id="workerUrl">
<label>המפתח האישי (IMPORT_KEY). פקודת ההתקנה כבר מילאה אותו</label><input id="importKey" type="password" placeholder="">
<label>כתובת האתר שמורשה ללחוץ "עדכן" (GitHub Pages)</label><input id="allowedOrigin">
<label>כמה ימים אחורה למשוך</label><input id="daysBack" type="number" min="1" max="365">
<div class="ck"><input type="checkbox" id="includePending"><span>כלול גם עסקאות אשראי שעדיין בתהליך (לא מומלץ — עלול ליצור כפילויות)</span></div>
<button onclick="saveCfg()">שמור</button> <button class="g" onclick="testW()">בדוק חיבור ל-Worker</button>
</div>
<div class="c"><h2>2. חשבונות</h2><div id="accs"></div>
<label>הוספת חשבון</label><select id="co" onchange="fields()"></select>
<label>שם לתצוגה</label><input id="label" placeholder="למשל: לאומי עו״ש">
<div id="flds"></div><button onclick="addAcc()">הוסף חשבון</button></div>
<div class="c"><h2>3. עדכון אוטומטי</h2>
<label>שעות לעדכון אוטומטי כל יום (מופרדות בפסיק, למשל 07:00, 13:00, 20:00. ריק = בלי)</label><input id="schedule" placeholder="07:00, 13:00, 20:00" style="direction:ltr;text-align:right">
<div class="ck"><input type="checkbox" id="remote"><span>האזנה לרענון מרחוק (לחיצה על 🔄 באתר, מכל מכשיר, מעדכנת דרך הטלפון הזה)</span></div>
<p class="m">עובד כל עוד Termux פועל ברקע (רואים את ההתראה שלו למעלה).</p>
<button onclick="saveCfg()">שמור</button></div>
<div class="c"><h2>4. בדיקה</h2><button onclick="run()">עדכן עכשיו מכל החשבונות</button><div id="msg" class="m" style="margin-top:10px"></div></div>
<div class="c"><h2>5. אם משהו נכשל</h2><button class="g" onclick="showLog()">הצג יומן וצילום מסך של הבנק</button><div id="shot"></div><pre id="log" style="white-space:pre-wrap;font-size:12px;direction:rtl"></pre></div>
</div><script>
let COS=[];const $=i=>document.getElementById(i);
async function j(u,b){const r=await fetch(u,b?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}:{});return r.json();}
async function init(){COS=await j('/api/companies');$('co').innerHTML=COS.map(c=>'<option value="'+c.id+'"'+(c.id==='leumi'?' selected':'')+'>'+c.name+'</option>').join('');fields();
 const c=await j('/api/config');['workerUrl','allowedOrigin','daysBack'].forEach(k=>$(k).value=c[k]);$('includePending').checked=c.includePending;$('schedule').value=c.schedule||'';$('remote').checked=c.remote!==false;
 $('importKey').placeholder=c.importKeySet?'(שמור — השאר ריק כדי לא לשנות)':'הדבק כאן';
 $('accs').innerHTML=c.accounts.length?c.accounts.map(a=>'<div class="acc"><span>'+a.label+' <span class="m">('+a.companyId+')</span></span><button class="d" onclick="del(\\''+a.id+'\\')">מחק</button></div>').join(''):'<div class="m">אין עדיין חשבונות</div>';
 if(c.lastRun)$('msg').innerHTML='עדכון אחרון: '+new Date(c.lastRun.at).toLocaleString('he-IL')+'<br>'+fmt(c.lastRun.results);}
function fields(){const c=COS.find(x=>x.id===$('co').value);$('flds').innerHTML=c.fields.map(f=>'<label>'+f.label+'</label><input data-f="'+f.id+'" type="'+(/password/i.test(f.id)?'password':'text')+'" autocomplete="off">').join('');}
async function saveCfg(){await j('/api/config',{workerUrl:$('workerUrl').value,importKey:$('importKey').value,allowedOrigin:$('allowedOrigin').value,daysBack:$('daysBack').value,includePending:$('includePending').checked,schedule:$('schedule').value,remote:$('remote').checked});$('importKey').value='';alert('נשמר');init();}
async function testW(){const r=await j('/api/test-worker',{});alert(r.message);}
async function addAcc(){const cr={};document.querySelectorAll('#flds input').forEach(i=>cr[i.dataset.f]=i.value);const r=await j('/api/accounts',{companyId:$('co').value,label:$('label').value,credentials:cr});if(r.error)return alert(r.error);$('label').value='';fields();init();}
async function del(id){if(confirm('למחוק את החשבון?')){await j('/api/accounts/delete',{id});init();}}
async function showLog(){const d=await j('/api/log');$('log').textContent=d.log||'היומן ריק';$('shot').innerHTML=d.shot?'<p class="m">כך נראה אתר הבנק כשההתחברות נכשלה:</p><img src="/api/shot?'+Date.now()+'" style="width:100%;border:1px solid #ccc">':'';}
function fmt(rs){return (rs||[]).map(r=>r.ok?'<span class="ok">✓ '+r.label+': נמשכו '+r.scraped+', חדשות '+r.added+'</span>':'<span class="er">✗ '+r.label+': '+r.error+'</span>').join('<br>');}
async function run(){const r=await j('/api/scrape',{async:true});if(r.error){$('msg').textContent=r.error;return;}
 for(;;){await new Promise(x=>setTimeout(x,1500));let p;try{p=await j('/api/progress');}catch(e){continue;}
  if(p.running){$('msg').textContent='מעדכן… '+p.percent+'%\\n'+p.accounts.map(a=>a.label+': '+a.stage).join('\\n');continue;}
  $('msg').innerHTML=p.error?'<span class="er">'+p.error+'</span>':fmt(p.results);return;}}
init();
</script></body></html>`;
