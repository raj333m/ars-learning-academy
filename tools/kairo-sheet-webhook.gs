/**
 * Kairo → Google Sheet bridge (free). Paste into the audit sheet: Extensions → Apps Script.
 * The Kairo server posts the full "Kairo users" and "Kairo feedback" tables; this replaces those two tabs.
 * ARS tabs (Candidates, Exam attempts, Certificates, Practice sittings, Sync log) are never touched.
 *
 * 1. Replace CHANGE-ME below with a long passphrase only you know.
 * 2. Deploy → New deployment → type "Web app" → Execute as: Me → Who has access: Anyone → Deploy → Authorize.
 * 3. In Vercel add SHEET_WEBHOOK_URL (the Web app URL ending in /exec) and SHEET_SECRET (the same passphrase).
 */
const SECRET = 'CHANGE-ME';
const ALLOWED = ['Kairo users', 'Kairo feedback'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (SECRET === 'CHANGE-ME' || body.secret !== SECRET) return out({ ok: false, error: 'bad secret' });
    const ss = SpreadsheetApp.getActiveSpreadsheet(), wrote = {};
    Object.keys(body.tabs || {}).forEach(name => {
      if (ALLOWED.indexOf(name) < 0) return;
      const t = body.tabs[name], width = t.header.length;
      const sh = ss.getSheetByName(name) || ss.insertSheet(name);
      sh.clearContents();
      const rows = [t.header].concat(t.rows).map(r => { const a = []; for (let i = 0; i < width; i++) a.push(r[i] == null ? '' : r[i]); return a; });
      sh.getRange(1, 1, rows.length, width).setValues(rows);
      sh.getRange(1, 1, 1, width).setFontWeight('bold').setBackground('#fde7d6');
      sh.setFrozenRows(1);
      wrote[name] = t.rows.length;
    });
    const note = ss.getSheetByName('Kairo users');
    if (note) note.getRange(1, 1).setNote('Last synced from Kairo: ' + (body.at || new Date()) + ' · ' + (body.trigger || ''));
    return out({ ok: true, wrote: wrote });
  } catch (err) {
    return out({ ok: false, error: String(err).slice(0, 200) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}
function doGet() { return out({ ok: true, service: 'kairo-sheet' }); }
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
