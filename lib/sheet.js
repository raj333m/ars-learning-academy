// Kairo → the same Google Sheet ARS uses ("BA Interview Preparation – Candidate Audit Register").
// The server rebuilds two tabs, "Kairo users" and "Kairo feedback", and posts them to a small Google Apps Script
// web app bound to that sheet (free; runs under the sheet owner's Google account).
// Env: SHEET_WEBHOOK_URL (the Apps Script /exec URL), SHEET_SECRET (same passphrase as in the script).
//
// Same retention policy as ARS:
//  - a person's rows stay in the sheet for 7 business days (Mon–Fri, India + UK holidays) from registration, then drop out at the next sync;
//  - a person's details and progress are deleted 10 days after they register (they can register again);
//  - feedback is kept to improve the app, but the name and email on it are removed at that point.
import { getDoc, setDoc, delDoc, listDocs, treeDocs } from './store.js';
import { ADMIN_PHONES, digits } from './core.js';

const clean = v => String(v || '').trim().replace(/^["']|["']$/g, '').replace(/^\w+\s*=\s*/, '').replace(/^["']|["']$/g, '');
const URL_ = clean(process.env.SHEET_WEBHOOK_URL), SECRET = clean(process.env.SHEET_SECRET);
export const sheetReady = () => !!(URL_ && SECRET);

const SHEET_KEEP_BUSINESS_DAYS = 7, APP_KEEP_DAYS = 10;
const HOLIDAYS = new Set([
  '2026-01-26', '2026-03-04', '2026-03-21', '2026-03-26', '2026-03-31', '2026-04-03', '2026-05-01', '2026-05-27', '2026-06-26', '2026-08-15', '2026-08-26', '2026-09-04', '2026-10-02', '2026-10-20', '2026-11-08', '2026-11-24', '2026-12-25',
  '2027-01-26', '2027-03-10', '2027-03-23', '2027-03-26', '2027-04-15', '2027-04-19', '2027-05-17', '2027-05-20', '2027-06-16', '2027-08-15', '2027-08-25', '2027-10-02', '2027-10-09', '2027-10-29', '2027-11-14', '2027-12-25',
  '2026-01-01', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-28',
  '2027-01-01', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
]);
const IST = t => new Date(t + 5.5 * 3600e3);   // business days counted on Indian calendar dates
const dayKey = d => d.toISOString().slice(0, 10);
const isWorkingDay = d => { const w = d.getUTCDay(); return w !== 0 && w !== 6 && !HOLIDAYS.has(dayKey(d)); };
function addBusinessDays(t, n) { const d = IST(t); let added = 0; while (added < n) { d.setUTCDate(d.getUTCDate() + 1); if (isWorkingDay(d)) added++; } return d.getTime() - 5.5 * 3600e3; }
export const sheetRemoveOn = p => (p && p.registeredAt ? addBusinessDays(p.registeredAt, SHEET_KEEP_BUSINESS_DAYS) : 0);
export const appExpireOn = p => (p && p.registeredAt ? p.registeredAt + APP_KEEP_DAYS * 864e5 : 0);
const ts = t => t ? new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
const list = v => (Array.isArray(v) ? v.filter(Boolean).join(', ') : String(v || ''));

const isAdminPhone = ph => ADMIN_PHONES.includes(digits(ph));

/* Delete everything for one person (same scope as ARS's wipeUser, plus Kairo's own records). */
export async function wipeUser(uid) {
  const paths = new Set([`attempts/${uid}`, `certs/${uid}`, `help/${uid}`, `phones/${uid}`, `likes/${uid}`, `requests/${uid}`,
    `ksearches/${uid}`, `kschedules/${uid}`, `kusage/${uid}`, `kfeedback/${uid}`]);
  for (const pre of [`attempts/${uid}/`, `data/users/${uid}/`]) for (const p of await treeDocs(pre)) paths.add(p);
  const arr = [...paths];
  for (let i = 0; i < arr.length; i += 20) await Promise.all(arr.slice(i, i + 20).map(p => delDoc(p).catch(() => {})));
  const f = await getDoc(`feedback/${uid}`);   // feedback stays, without name and email
  if (f && Array.isArray(f.items)) await setDoc(`feedback/${uid}`, { items: f.items.map(x => ({ ...x, name: '', email: '', contact: false })) });
}

export async function buildKairo({ purge = true } = {}) {
  const now = Date.now(), people = await listDocs('attempts');
  const users = [['Candidate ID', 'Name', 'Email', 'WhatsApp', 'Total exp (yrs)', 'Registered', 'Consent given', 'First Kairo visit', 'Last Kairo visit', 'Journey stage', 'Resume uploaded', 'Resume file', 'Profile headline', 'Years on resume', 'Target designations', 'Cities', 'Salary target', 'Work mode', 'Notice period', 'Matches found', 'Best match %', 'Saved', 'Applied', 'Apply clicks', 'Questions asked to Kairo', 'Feedback given', 'Latest rating /5', 'Removed from sheet on']];
  const fb = [['Candidate ID', 'Name', 'Email', 'Submitted', 'Experience /5', 'Experience', 'Used', 'Liked', 'Liked (own words)', 'Feedback type', 'Where', 'Comments', 'Would recommend /10', 'OK to contact']];
  const STAGES = ['Visited', 'Uploaded resume', 'Resume checked', 'Questions answered', 'Saw matches', 'Applied'];
  const FACES = ['Poor', 'Okay', 'Good', 'Great', 'Loved it'];
  let purged = 0;
  for (const { id: uid, data: v } of people) {
    const p = (v && v.profile) || {};
    if (!p.registeredAt) continue;
    if (purge && now >= appExpireOn(p) && !isAdminPhone(p.phone)) { await wipeUser(uid); purged++; continue; }
    const inSheet = now < sheetRemoveOn(p);
    const [kp, use, fdoc, ms] = await Promise.all([getDoc(`data/users/${uid}/profile`), getDoc(`kusage/${uid}`), getDoc(`feedback/${uid}`), listDocs(`data/users/${uid}/profile/matches`).catch(() => [])]);
    const items = ((fdoc && fdoc.items) || []).filter(x => x && x.module === 'Kairo');
    if (inSheet) for (const x of items) fb.push(Object.assign([uid, x.name || '', x.email || '', ts(x.at), x.rating || '', x.rating ? FACES[x.rating - 1] : '', list(x.used), list(x.liked), x.likedText || '', x.kind || '', x.where || '', x.text || '', x.nps >= 0 ? x.nps : '', x.contact ? 'Yes' : 'No'], { __t: x.at || 0 }));
    if (!kp && !use) continue;                      // registered, but never used Kairo
    if (!inSheet) continue;
    const k = kp || {}, pr = k.prefs || {}, sc = k.scan || {}, u = use || {}, mm = ms.map(d => d.data || {});
    const last = items[items.length - 1];
    users.push(Object.assign([uid, p.name || '', p.email || '', p.phone || '', p.totalExp ?? '', ts(p.registeredAt), ts(p.consentAt || p.registeredAt), ts(u.firstSeen), ts(u.lastSeen), STAGES[u.stage || 0] || '', k.resumeText ? 'Yes' : 'No', k.fileName || '', sc.headline || u.headline || '', sc.years ?? u.years ?? '',
      list(pr.roles), list(pr.locations), pr.salary || '', pr.workMode || '', pr.notice || '', mm.length || '', u.bestMatch ?? (mm.length ? Math.max(...mm.map(m => m.match || 0)) : ''),
      mm.filter(m => m.status === 'Saved').length, mm.filter(m => ['Applied', 'Interview', 'Offer'].includes(m.status)).length, u.applyClicks || 0, u.helpAsks || 0, items.length, last && last.rating ? last.rating : '', ts(sheetRemoveOn(p))], { __t: p.registeredAt || 0 }));
  }
  const newest = (rows, col) => [rows[0], ...rows.slice(1).sort((a, b) => (b.__t || 0) - (a.__t || 0))].map(r => { delete r.__t; return r; });
  return { tabs: { 'Kairo users': newest(users), 'Kairo feedback': newest(fb) }, purged };
}

/* Rebuild and push. Throttled so busy moments don't hammer the sheet; `force` (registration / feedback) shortens the wait. */
export async function syncSheet(trigger = 'Activity', force = false) {
  if (!sheetReady()) return { ok: false, reason: 'not_configured' };
  const st = (await getDoc('sys/sheet')) || {};
  if (Date.now() - (st.lastAt || 0) < (force ? 1500 : 20000)) return { ok: true, skipped: true };
  await setDoc('sys/sheet', { ...st, lastAt: Date.now() });
  const { tabs, purged } = await buildKairo();
  const payload = { secret: SECRET, tabs: Object.fromEntries(Object.entries(tabs).map(([n, rows]) => [n, { header: rows[0], rows: rows.slice(1).map(r => r.map(c => (c == null ? '' : typeof c === 'number' ? c : String(c)))) }])), trigger, at: ts(Date.now()) };
  const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), redirect: 'follow' });
  let out = {}; try { out = JSON.parse(await r.text()); } catch {}
  if (!r.ok || !out.ok) { await setDoc('sys/sheet', { ...st, lastAt: 0, lastError: String(out.error || r.status) }); return { ok: false, reason: out.error || 'http_' + r.status }; }
  await setDoc('sys/sheet', { lastAt: Date.now(), lastOkAt: Date.now(), wrote: out.wrote || null, purged });
  return { ok: true, wrote: out.wrote, purged };
}
