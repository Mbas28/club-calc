import { firebaseConfig } from '../config.js';
import * as L from './logic.js';
import * as C from './crypto.js';
import { createStore } from './store.js';

export const VERSION = '1.0.7';
const APP = 'School Club Calculator';
// Copyright years update themselves: 2026 until the year changes, then 2026–<this year>.
const COPY = (y => y > 2026 ? `2026–${y}` : '2026')(new Date().getFullYear());

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: k => { try { localStorage.removeItem(k); } catch {} },
};
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const footer = () => `<div class="foot">${APP} · v${VERSION} · © ${COPY} MB</div>`;
const ICON = {
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};

let store, key = null, S = null, unsub = null, pendingRender = false;
const typing = () => { const a = document.activeElement; return !!a && $('#app').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName); };
document.addEventListener('focusout', () => setTimeout(() => { if (pendingRender && !typing()) { pendingRender = false; render(); } }, 300));
let tab = 'cal', ym = L.monthKey(L.today());
let bankHols = loadBankHols();
const device = () => LS.get('cc.device') || 'This phone';

// ---------- boot ----------
boot();
async function boot() {
  registerSW();
  refreshBankHols();
  const m = location.hash.match(/c=([0-9A-Za-z-]+)/);
  if (m) { LS.set('cc.code', C.cleanCode(m[1])); history.replaceState(null, '', location.pathname + location.search); }
  try { store = await createStore(firebaseConfig); }
  catch (e) { console.error(e); return lockScreen(`<h2>Can't connect</h2><p class="muted">Check your internet connection, then reopen the app.</p>`); }
  if (store.demo) document.body.insertAdjacentHTML('beforeend', '<div class="demo-tag">DEMO · data on this phone only</div>');
  key = LS.get('cc.key');
  if (key) openFamily(); else welcome();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S) render(); });
}

// ---------- lock / onboarding ----------
function lockScreen(html) {
  document.body.classList.add('locked');
  $('#tabs').hidden = true;
  $('#app').innerHTML = `<div class="lock"><div class="logo"><img src="icons/icon-192.png" alt=""><h1>${APP}</h1></div>${html}${footer()}</div>`;
}

function iosHint() {
  if (!isIOS || standalone()) return '';
  const code = LS.get('cc.code');
  return `<div class="card small"><b>On iPhone, install first</b>
    <ol class="steps muted"><li>Tap <b>Share</b> ⬆︎ then <b>Add to Home Screen</b>.</li><li>Open <b>Club Calc</b> from your Home Screen and continue there.</li></ol>
    ${code ? `<p class="muted">Your family code is copied to the clipboard when you tap below. Paste it in the installed app.</p><button class="btn sm" data-act="copy-code">Copy family code</button>` : ''}
    <p class="muted tiny">The Home Screen app keeps its own storage, so set it up there or it will ask again.</p></div>`;
}

function welcome() {
  const code = LS.get('cc.code');
  if (code) return joinScreen();
  lockScreen(`${iosHint()}
    <div class="stack">
      <button class="btn primary block" data-act="go-create">Create new family</button>
      <button class="btn block" data-act="go-join">I have a family link or code</button>
      <button class="btn block" data-act="go-recover">Use recovery code</button>
    </div>`);
}

function joinScreen(msg = '') {
  const code = LS.get('cc.code') || '';
  lockScreen(`${iosHint()}
    <form id="joinForm">
      <label class="field"><span>Family code (or paste the whole link)</span><div class="row"><input id="jcode" class="grow" autocomplete="off" autocapitalize="characters" value="${esc(code ? C.fmtCode(code) : '')}" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"><button type="button" class="btn sm" id="jpaste" style="min-height:44px">Paste</button></div></label>
      <label class="field"><span>PIN</span><input id="jpin" class="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" placeholder="••••"></label>
      <div class="err" id="jerr">${esc(msg)}</div>
      <button class="btn primary block" type="submit">Unlock</button>
    </form>
    <div class="stack" style="margin-top:14px"><button class="btn block" data-act="back-welcome">Back</button></div>`);
  $('#jpaste').onclick = async () => { try { $('#jcode').value = (await navigator.clipboard.readText()).trim(); } catch { toast('Press and hold in the box, then tap Paste'); } };
  $('#joinForm').onsubmit = async e => {
    e.preventDefault();
    const raw = $('#jcode').value; const mm = raw.match(/c=([0-9A-Za-z-]+)/);
    const code = C.cleanCode(mm ? mm[1] : raw); const pin = $('#jpin').value.trim();
    if (!C.isCode(code)) return ($('#jerr').textContent = 'That family code doesn’t look right. It has 24 letters and numbers.');
    if (!/^\d{4,8}$/.test(pin)) return ($('#jerr').textContent = 'Enter your 4–8 digit PIN.');
    $('#jerr').textContent = 'Checking…';
    const k = await C.deriveKey(code, pin);
    let ok = false; try { ok = await store.exists(k); } catch (err) { console.warn(err); return ($('#jerr').textContent = 'Couldn’t reach the database. Check your connection and try again.'); }
    if (!ok) return ($('#jerr').textContent = 'Code or PIN doesn’t match.');
    LS.set('cc.code', code); LS.set('cc.key', k); key = k;
    afterUnlock();
  };
}

function createScreen() {
  lockScreen(`${iosHint()}
    <form id="cForm">
      <p class="muted small">Choose a PIN you and your partner will both use. Each phone asks for it once.</p>
      <label class="field"><span>New PIN (4–8 digits)</span><input id="p1" class="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      <label class="field"><span>Repeat PIN</span><input id="p2" class="pin" type="password" inputmode="numeric" maxlength="8" autocomplete="off"></label>
      <div class="err" id="cerr"></div>
      <button class="btn primary block" type="submit">Create</button>
    </form>
    <div class="stack" style="margin-top:14px"><button class="btn block" data-act="back-welcome">Back</button></div>`);
  $('#cForm').onsubmit = async e => {
    e.preventDefault();
    const p1 = $('#p1').value.trim(), p2 = $('#p2').value.trim();
    if (!/^\d{4,8}$/.test(p1)) return ($('#cerr').textContent = 'Use 4–8 digits.');
    if (p1 !== p2) return ($('#cerr').textContent = 'PINs don’t match.');
    $('#cerr').textContent = 'Creating…';
    const code = C.newCode(); const k = await C.deriveKey(code, p1);
    try { await store.createFamily(k, L.defaultSettings()); }
    catch (err) { console.warn(err); return ($('#cerr').textContent = 'Couldn’t reach the database. Check your connection and try again.'); }
    LS.set('cc.code', code); LS.set('cc.key', k); key = k;
    savedCodesScreen(code, k, true);
  };
}

function savedCodesScreen(code, k, fresh) {
  const link = familyLink(code);
  lockScreen(`<div class="stack">
    <h2>${fresh ? 'Save these now' : 'Your codes'}</h2>
    <p class="muted small"><b>Family link:</b> send this to your partner. They open it once, add the app to their Home Screen and enter the PIN.</p>
    <div class="code small">${esc(link)}</div>
    <div class="row"><button class="btn sm" data-act="share-link">Share link</button><button class="btn sm" data-act="copy" data-v="${esc(link)}">Copy</button></div>
    <p class="muted small"><b>Recovery code:</b> opens your data if you ever forget the PIN. Save it in your notes or password manager.</p>
    <div class="code">${C.fmtRecovery(k)}</div>
    <button class="btn sm" data-act="copy" data-v="${C.fmtRecovery(k)}">Copy recovery code</button>
    <button class="btn primary block" data-act="done-codes">I’ve saved them</button></div>`);
}

function recoverScreen() {
  lockScreen(`<form id="rForm">
      <label class="field"><span>Recovery code</span><input id="rc" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX-…"></label>
      <div class="err" id="rerr"></div>
      <button class="btn primary block" type="submit">Open</button>
    </form>
    <div class="stack" style="margin-top:14px"><button class="btn block" data-act="back-welcome">Back</button></div>`);
  $('#rForm').onsubmit = async e => {
    e.preventDefault();
    const k = C.cleanRecovery($('#rc').value);
    if (!C.isRecovery(k)) return ($('#rerr').textContent = 'A recovery code has 32 letters and numbers.');
    $('#rerr').textContent = 'Checking…';
    if (!(await store.exists(k))) return ($('#rerr').textContent = 'No data found for that code.');
    LS.set('cc.key', k); LS.del('cc.code'); key = k;
    afterUnlock('Opened with your recovery code. Set a new PIN in Settings → Security.');
  };
}

function deviceScreen(next) {
  lockScreen(`<form id="dForm">
    <label class="field"><span>Name this phone (shown in sync)</span><input id="dn" placeholder="Mo’s iPhone" autocomplete="off"></label>
    <button class="btn primary block" type="submit">Continue</button></form>`);
  $('#dForm').onsubmit = e => { e.preventDefault(); LS.set('cc.device', $('#dn').value.trim() || 'My phone'); next(); };
}

function afterUnlock(msg) {
  const go = () => { openFamily(); if (msg) setTimeout(() => toast(msg), 600); };
  if (!LS.get('cc.device')) deviceScreen(go); else go();
}

const familyLink = code => `${location.origin}${location.pathname}#c=${C.fmtCode(code)}`;

// ---------- main ----------
function openFamily() {
  if (unsub) unsub();
  $('#app').innerHTML = `<div class="boot"><img src="icons/icon-192.png" alt="" width="72" height="72"><p>Syncing…</p></div>`;
  unsub = store.listen(key, st => {
    const up = L.settingsUpgrade(st.settings);
    if (up) { store.saveSettings(key, up).catch(syncErr); return; }
    S = st;
    if (typing()) { pendingRender = true; return; }
    render();
  }, () => {
    // Family doc gone: PIN was changed on another phone (or data deleted).
    if (unsub) unsub(); unsub = null; S = null; LS.del('cc.key'); key = null;
    LS.get('cc.code') ? joinScreen('The PIN was changed on another phone. Enter the new PIN.') : welcome();
  }, err => {
    console.warn(err);
    toast('Sync problem: ' + (err.code || 'check connection'));
  });
}

function render() {
  if (!S) return;
  document.body.classList.remove('locked');
  $('#tabs').hidden = false;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('sel', b.dataset.tab === tab));
  const html = tab === 'cal' ? viewCalendar() : tab === 'money' ? viewMoney() : viewSettings();
  $('#app').innerHTML = html + footer();
}

const kids = () => S.settings.children;
const clubName = k => S.settings.clubs[k].name || L.CLUB_SHORT[k];
const priceTxt = (c, d) => { const p = L.priceEntry(c, d); return `${L.money(p.pence)} one · ${L.money(L.pairPence(p))} both`; };
const kidNames = ids => ids.map(id => kids().find(c => c.id === id)?.name || id).join(' & ');
const balText = p => p >= 0 ? `<span class="ok">In credit</span>` : `<span class="bad">You owe</span>`;

// ---------- calendar ----------
function viewCalendar() {
  const now = L.today();
  const chips = L.CLUBS.map(k => {
    const b = L.balance(S, k);
    return `<button class="chip" data-act="pay" data-k="${k}"><div class="lbl"><span class="dot ${k}"></span>${esc(L.CLUB_SHORT[k])}<span class="chip-pay">${b < 0 ? 'Settle' : '+ Pay'}</span></div>
      <div class="amt ${b < 0 ? 'bad' : ''}">${b < 0 ? '−' : ''}${L.money(b)}</div><div class="st">${balText(b)}</div></button>`;
  }).join('');
  let banners = '';
  for (const k of L.CLUBS) {
    const c = S.settings.clubs[k]; const b = L.balance(S, k);
    if (!c.prices?.some(p => p.pence > 0)) banners += `<div class="banner"><span class="grow">Set the ${esc(clubName(k))} prices.</span><button data-act="tab" data-tab="settings">Settings</button></div>`;
    else if (L.hasActivity(S, k) && b < (c.low ?? 0)) banners += `<div class="banner bad"><span class="dot ${k}"></span><span class="grow">${esc(clubName(k))}: ${b < 0 ? `you owe ${L.money(b)}` : `only ${L.money(b)} credit left`}</span><button data-act="pay" data-k="${k}">Pay</button></div>`;
  }
  const missed = L.missedCount(S, bankHols, ym, kids(), now);
  if (missed) banners += `<div class="banner warn"><span class="grow">${missed} planned session${missed > 1 ? 's' : ''} this month not confirmed. Tap the dashed boxes with a dot that did happen.</span></div>`;
  const ref = S.settings.lastBackup || S.settings.createdAt || Date.now();
  if (Date.now() - ref > 30 * 864e5) banners += `<div class="banner"><span class="grow">It’s been a month since your last backup.</span><button data-act="export">Back up</button></div>`;

  const todayGhosts = ym === L.monthKey(now) && L.weekdayIdx(now) >= 0
    ? kids().flatMap(c => L.CLUBS.filter(k => L.toggleState(S, bankHols, now, c.id, k, now) === 'ghost')) : [];
  const confirmBtn = todayGhosts.length ? `<button class="btn confirm-today" data-act="confirm-today">Confirm today’s ${todayGhosts.length} planned session${todayGhosts.length > 1 ? 's' : ''}</button>` : '';

  const weeks = L.monthWeeks(ym).map(w => `<div class="week">${w.map(d => d ? cell(d, now) : '<div class="cell empty"></div>').join('')}</div>`).join('');
  const k0 = kids();
  return `<div class="top"><button class="icon-btn" data-act="m-prev" aria-label="Previous month">${ICON.left}</button>
      <h1 data-act="m-today">${L.fmtMonth(ym)}</h1>
      <button class="icon-btn" data-act="m-next" aria-label="Next month">${ICON.right}</button></div>
    <div class="chips">${chips}</div>${banners}${confirmBtn}
    <div class="cal-head"><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div></div>${weeks}
    <div class="legend"><span><i class="sw bf"></i>Breakfast</span><span><i class="sw as"></i>After-school</span>
      <span><i class="sw gh"></i>Planned (not charged)</span><span><i class="sw ms"></i>Not confirmed</span></div>
    <div class="legend"><span>Top row ${esc(k0[0]?.name)} · bottom row ${esc(k0[1]?.name)}</span></div>`;
}

function cell(d, now) {
  const hol = L.holidayLabel(S.settings, bankHols, d);
  const cls = ['cell', d === now && 'today', d > now && 'future', hol && 'hol'].filter(Boolean).join(' ');
  const ini = L.initials(kids());
  const tg = kids().map(c => L.CLUBS.map(k => {
    const st = L.beforeStart(S, k, d) ? 'pre' : L.toggleState(S, bankHols, d, c.id, k, now);
    return `<button class="t ${k} ${st}" data-t="${d}|${c.id}|${k}" aria-label="${esc(c.name)} ${L.CLUB_SHORT[k]} ${d} ${st}">${esc(ini[c.id])}</button>`;
  }).join('')).join('');
  return `<div class="${cls}"><div class="dn"><span>${Number(d.slice(8))}</span>${hol ? `<span class="hl">${esc(hol)}</span>` : ''}</div><div class="tg">${tg}</div></div>`;
}

function tap(d, c, k) {
  const now = L.today();
  if (L.beforeStart(S, k, d)) return toast(`${clubName(k)} starts ${L.fmtDate(S.settings.clubs[k].opening.date)}. Change the start date in Settings → Clubs.`);
  const id = L.tickId(d, c, k);
  const prev = S.ticks.get(id) || null;
  const st = L.toggleState(S, bankHols, d, c, k, now);
  const name = kids().find(x => x.id === c)?.name;
  let data, msg;
  if (d > now) { // future: plan or un-plan; never charged
    const plan = st !== 'ghost';
    data = { d, c, k, on: false, plan, by: device(), at: Date.now() };
    msg = plan ? 'planned' : 'plan removed';
  } else {
    const on = st !== 'on';
    data = { d, c, k, on, plan: false, by: device(), at: Date.now() };
    msg = on ? 'ticked' : 'unticked';
  }
  store.setTick(key, id, data).catch(syncErr);
  toast(`${name} · ${L.CLUB_SHORT[k]} · ${L.fmtDate(d)} ${msg}`, () => {
    (prev ? store.setTick(key, id, prev) : store.delTick(key, id)).catch(syncErr);
  });
}

function confirmToday() {
  const now = L.today(); const done = [];
  for (const c of kids()) for (const k of L.CLUBS) if (L.toggleState(S, bankHols, now, c.id, k, now) === 'ghost') {
    const id = L.tickId(now, c.id, k); done.push(id);
    store.setTick(key, id, { d: now, c: c.id, k, on: true, by: device(), at: Date.now() }).catch(syncErr);
  }
  toast(`${done.length} session${done.length > 1 ? 's' : ''} confirmed`, () => done.forEach(id => store.delTick(key, id).catch(syncErr)));
}

// ---------- money ----------
function viewMoney() {
  const now = L.today(); const ymNow = L.monthKey(now);
  return `<div class="top"><h1>Money</h1></div>` + L.CLUBS.map(k => {
    const c = S.settings.clubs[k]; const b = L.balance(S, k);
    const st = L.statement(S, k, ymNow);
    const recent = [...L.entries(S, k)].reverse().slice(0, 8);
    return `<section class="card club-${k}">
      <div class="row between"><h2>${esc(clubName(k))}</h2><span class="muted small">${priceTxt(c, now)}</span></div>
      <div class="big ${b < 0 ? 'bad' : ''}" style="margin-top:8px">${b < 0 ? '−' : ''}${L.money(b)}</div>
      <div class="small">${balText(b)} <span class="muted">· this month ${st.sessions.length} day${st.sessions.length === 1 ? '' : 's'} = ${L.money(st.sessTotal)}</span></div>
      <div class="btns"><button class="btn primary" data-act="pay" data-k="${k}">${b < 0 ? `Settle ${L.money(b)}` : 'Add payment'}</button>
        <button class="btn" data-act="statement" data-k="${k}">Statement</button>
        <button class="btn wide" data-act="match" data-k="${k}">Set balance</button></div>
      ${recent.length ? `<div class="list">${recent.map(e => `<div class="li"><div class="grow"><div>${e.type === 'adj' ? 'Adjustment' : 'Payment'}${e.note ? ` · <span class="muted">${esc(e.note)}</span>` : ''}</div>
        <div class="muted tiny">${L.fmtDate(e.date)} · ${esc(e.by || '')}</div></div>
        <div class="amt ${e.pence < 0 ? 'bad' : 'ok'}">${e.pence < 0 ? '−' : '+'}${L.money(e.pence)}</div>
        <button class="x" data-act="del-entry" data-id="${esc(e.id)}" aria-label="Delete">${ICON.x}</button></div>`).join('')}</div>` : `<p class="muted small" style="margin:12px 0 0">No payments yet.</p>`}
    </section>`;
  }).join('');
}

function paySheet(k) {
  const b = L.balance(S, k); const owe = b < 0 ? -b : 0;
  const quick = [...(owe ? [['settle', owe]] : []), ['add', 1000], ['add', 2000], ['add', 5000]];
  sheet(`<h2>${esc(clubName(k))}</h2>
    <p class="small" style="margin:4px 0 12px">${b < 0 ? `<span class="bad">You owe ${L.money(b)}</span>` : `<span class="ok">${L.money(b)} in credit</span>`}</p>
    ${owe ? `<button class="btn primary block" id="settleBtn" type="button">Settle ${L.money(owe)}</button>
      <p class="muted tiny" style="margin:6px 2px 14px">Records a payment of exactly what you owe. Change the date below first if you paid earlier.</p>` : ''}
    <form id="payF">
      <label class="field"><span>${owe ? 'Or pay a different amount (£)' : 'Add credit or payment (£)'}</span><input id="pa" inputmode="decimal" placeholder="20.00" autocomplete="off"></label>
      <div class="row wrap" style="gap:6px;margin:-2px 0 10px">${quick.filter(q => q[0] === 'add').map(q => `<button type="button" class="btn sm" data-q="${q[1]}">${L.money(q[1])}</button>`).join('')}</div>
      <div class="two"><label class="field"><span>Date paid</span><input id="pd" type="date" value="${L.today()}" max="${L.today()}"></label>
      <label class="field"><span>Note (optional)</span><input id="pn" placeholder="ParentPay" autocomplete="off"></label></div>
      <div class="err" id="perr"></div>
      <button class="btn ${owe ? '' : 'primary'} block" type="submit">Save payment</button></form>
    <div class="list" style="margin-top:16px"><button class="li" style="width:100%;text-align:left" data-act="match" data-k="${k}"><span class="grow"><b>Set balance</b><div class="muted tiny">Enter the balance the school has now (credit or owed)</div></span><span class="muted">›</span></button></div>`);
  const save = (p, note, force) => {
    const d = $('#pd').value;
    if (!d) return ($('#perr').textContent = 'Pick a date.');
    const start = S.settings.clubs[k].opening?.date;
    if (start && d < start && !force) {
      $('#perr').innerHTML = `That’s before this club’s start date (${L.fmtDate(start)}), so it wouldn’t count. <button type="button" class="btn sm" id="moveStart" style="margin-top:6px">Move start date to ${L.fmtDate(d)} and save</button>`;
      $('#moveStart').onclick = () => { patch({ clubs: { [k]: { opening: { ...S.settings.clubs[k].opening, date: d } } } }); save(p, note, true); };
      return;
    }
    store.addEntry(key, { club: k, date: d, pence: p, type: 'pay', note: note || $('#pn').value.trim(), by: device(), at: Date.now() }).catch(syncErr);
    closeSheet(); toast(`${clubName(k)}: payment of ${L.money(p)} saved`);
  };
  $('#payF').querySelectorAll('[data-q]').forEach(btn => btn.onclick = () => { $('#pa').value = (btn.dataset.q / 100).toFixed(2); });
  if (owe) $('#settleBtn').onclick = () => save(owe, $('#pn').value.trim() || 'Settled');
  $('#payF').onsubmit = e => {
    e.preventDefault();
    const p = L.parsePounds($('#pa').value);
    if (!p) return ($('#perr').textContent = 'Enter an amount like 20 or 20.50.');
    save(p);
  };
}

function matchSheet(k) {
  const cur = L.balance(S, k);
  sheet(`<h2>Set balance · ${esc(clubName(k))}</h2>
    <p class="muted small">The app shows ${cur < 0 ? `you owe ${L.money(cur)}` : `${L.money(cur)} in credit`} for ${esc(clubName(k))}. Enter the balance the school has now. The app adds a labelled adjustment so it matches; your ticks and payments stay as they are.</p>
    <form id="mF">
      <div class="seg" id="mseg" style="margin-bottom:10px"><button type="button" data-v="1" class="sel">In credit</button><button type="button" data-v="-1">I owe</button></div>
      <label class="field"><span>School’s figure (£)</span><input id="ma" inputmode="decimal" placeholder="0.00" autocomplete="off"></label>
      <div class="err" id="merr"></div>
      <button class="btn primary block" type="submit">Add adjustment</button></form>`);
  let sign = 1;
  $('#mseg').onclick = e => { const b = e.target.closest('button'); if (!b) return; sign = +b.dataset.v; $('#mseg').querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); };
  $('#mF').onsubmit = e => {
    e.preventDefault();
    const p = L.parsePounds($('#ma').value);
    if (p === null) return ($('#merr').textContent = 'Enter an amount like 12.50 (or 0).');
    const diff = sign * p - cur;
    if (diff === 0) { closeSheet(); return toast('Already matches the school'); }
    store.addEntry(key, { club: k, date: L.today(), pence: diff, type: 'adj', note: 'Balance set', by: device(), at: Date.now() }).catch(syncErr);
    closeSheet(); toast(`Adjustment of ${diff < 0 ? '−' : '+'}${L.money(diff)} added`);
  };
}

function statementSheet(k, m = L.monthKey(L.today())) {
  const st = L.statement(S, k, m);
  const name = id => esc(kids().find(c => c.id === id)?.name || id);
  const close = st.closing;
  sheet(`<div class="row between"><button class="icon-btn" data-act="st-prev" data-k="${k}" data-m="${m}">${ICON.left}</button>
      <div style="text-align:center"><h2>${esc(clubName(k))}</h2><div class="muted small">${L.fmtMonth(m)}</div></div>
      <button class="icon-btn" data-act="st-next" data-k="${k}" data-m="${m}">${ICON.right}</button></div>
    <div class="list">
      <div class="li"><span class="grow muted">Balance at start of month</span><span class="amt">${st.opening < 0 ? '−' : ''}${L.money(st.opening)}</span></div>
      ${st.openingIn ? `<div class="li"><span class="grow">Opening balance (${L.fmtDate(st.openingIn.date)})</span><span class="amt">${st.openingIn.pence < 0 ? '−' : '+'}${L.money(st.openingIn.pence)}</span></div>` : ''}
      ${st.sessions.map(s => `<div class="li"><span class="grow">${L.fmtDate(s.d)} · ${esc(kidNames(s.kids))}</span><span class="amt">−${L.money(s.pence)}</span></div>`).join('')}
      ${st.entries.map(e => `<div class="li"><span class="grow">${L.fmtDate(e.date)} · ${e.type === 'adj' ? 'Adjustment' : 'Payment'}${e.note ? ` (${esc(e.note)})` : ''}</span><span class="amt ${e.pence < 0 ? 'bad' : 'ok'}">${e.pence < 0 ? '−' : '+'}${L.money(e.pence)}</span></div>`).join('')}
      <div class="li"><span class="grow muted">${st.sessions.length} days</span><span class="amt">−${L.money(st.sessTotal)}</span></div>
      <div class="li"><span class="grow"><b>End of month</b></span><span class="amt ${close < 0 ? 'bad' : 'ok'}">${close < 0 ? 'Owe ' : 'Credit '}${L.money(close)}</span></div>
    </div>
    <div class="btns"><button class="btn primary" data-act="st-image" data-k="${k}" data-m="${m}">Share as image</button><button class="btn" data-act="st-share" data-k="${k}" data-m="${m}">Share as text</button><button class="btn wide" data-act="st-print" data-k="${k}" data-m="${m}">Print or save PDF</button></div>`);
}

function statementText(k, m) {
  const st = L.statement(S, k, m);
  const name = id => kids().find(c => c.id === id)?.name || id;
  const sg = p => `${p < 0 ? '-' : ''}${L.money(p)}`;
  const lines = [`${clubName(k)} · ${L.fmtMonth(m)}`, `${kids().map(c => c.name).join(' & ')}`, '',
    `Balance at start: ${st.opening < 0 ? 'owed ' : 'credit '}${L.money(st.opening)}`];
  if (st.openingIn) lines.push(`Opening balance ${L.fmtDate(st.openingIn.date)}: ${sg(st.openingIn.pence)}`);
  if (st.sessions.length) { lines.push('', 'Sessions:'); st.sessions.forEach(s => lines.push(`${L.fmtDate(s.d)}  ${kidNames(s.kids)}  ${L.money(s.pence)}`)); }
  if (st.entries.length) { lines.push('', 'Payments:'); st.entries.forEach(e => lines.push(`${L.fmtDate(e.date)}  ${e.type === 'adj' ? 'Adjustment' : 'Payment'}${e.note ? ` (${e.note})` : ''}  ${sg(e.pence)}`)); }
  lines.push('', `Days: ${st.sessions.length} = ${L.money(st.sessTotal)}`, `End of month: ${st.closing < 0 ? 'owed ' : 'credit '}${L.money(st.closing)}`);
  return lines.join('\n');
}

// Draws the statement on a canvas and shares it as a PNG (works from the iPhone Home Screen app).
async function shareStatementImage(k, m) {
  const st = L.statement(S, k, m);
  const rows = [['Balance at start of month', `${st.opening < 0 ? '−' : ''}${L.money(st.opening)}`, 0]];
  if (st.openingIn) rows.push([`${L.fmtDate(st.openingIn.date)} · Opening balance`, `${st.openingIn.pence < 0 ? '−' : '+'}${L.money(st.openingIn.pence)}`, 0]);
  st.sessions.forEach(x => rows.push([`${L.fmtDate(x.d)} · ${kidNames(x.kids)}`, `−${L.money(x.pence)}`, 0]));
  st.entries.forEach(e => rows.push([`${L.fmtDate(e.date)} · ${e.type === 'adj' ? 'Adjustment' : 'Payment'}${e.note ? ` (${e.note})` : ''}`, `${e.pence < 0 ? '−' : '+'}${L.money(e.pence)}`, e.pence < 0 ? -1 : 1]));
  rows.push([`${st.sessions.length} days attended`, `−${L.money(st.sessTotal)}`, 0]);
  const W = 1080, P = 64, RH = 64, H = 300 + rows.length * RH + 200;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'); const F = '-apple-system, "Segoe UI", Roboto, sans-serif';
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = k === 'bf' ? '#f2a93b' : '#8f86f0'; g.fillRect(0, 0, W, 14);
  g.fillStyle = '#111'; g.font = `700 52px ${F}`; g.fillText(clubName(k), P, 110);
  g.fillStyle = '#555'; g.font = `400 34px ${F}`; g.fillText(`${L.fmtMonth(m)} · ${kidNames(kids().map(c => c.id))}`, P, 165);
  let y = 250;
  g.font = `400 32px ${F}`;
  for (const [label, amt, tone] of rows) {
    g.fillStyle = '#e6e6e6'; g.fillRect(P, y - 44, W - 2 * P, 2);
    g.fillStyle = '#222'; g.textAlign = 'left'; g.fillText(label.length > 44 ? label.slice(0, 43) + '…' : label, P, y);
    g.fillStyle = tone > 0 ? '#1d8a55' : tone < 0 ? '#c0392b' : '#222'; g.textAlign = 'right'; g.fillText(amt, W - P, y);
    y += RH;
  }
  g.fillStyle = '#111'; g.fillRect(P, y - 44, W - 2 * P, 3);
  g.font = `700 40px ${F}`; g.textAlign = 'left'; g.fillText('End of month', P, y + 14);
  g.textAlign = 'right'; g.fillStyle = st.closing < 0 ? '#c0392b' : '#1d8a55';
  g.fillText(`${st.closing < 0 ? 'Owed ' : 'Credit '}${L.money(st.closing)}`, W - P, y + 14);
  g.fillStyle = '#999'; g.font = `400 24px ${F}`; g.textAlign = 'center';
  g.fillText(`${APP} · v${VERSION} · © ${COPY} MB`, W / 2, H - 50);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const name = `${clubName(k).replace(/[^A-Za-z0-9 -]/g, '')} ${m}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: `${clubName(k)} statement` });
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function printStatement(k, m) {
  const st = L.statement(S, k, m);
  const name = id => esc(kids().find(c => c.id === id)?.name || id);
  const sg = p => `${p < 0 ? '−' : ''}${L.money(p)}`;
  $('#print').innerHTML = `<h2>${esc(clubName(k))} statement · ${L.fmtMonth(m)}</h2><p>${esc(kids().map(c => c.name).join(' & '))}</p>
    <table><tr><th>Date</th><th>Item</th><th class="r">Amount</th></tr>
    <tr><td></td><td>Balance at start of month</td><td class="r">${sg(st.opening)}</td></tr>
    ${st.openingIn ? `<tr><td>${L.fmtDate(st.openingIn.date)}</td><td>Opening balance</td><td class="r">${sg(st.openingIn.pence)}</td></tr>` : ''}
    ${st.sessions.map(s => `<tr><td>${L.fmtDate(s.d)}</td><td>${esc(kidNames(s.kids))}</td><td class="r">−${L.money(s.pence)}</td></tr>`).join('')}
    ${st.entries.map(e => `<tr><td>${L.fmtDate(e.date)}</td><td>${e.type === 'adj' ? 'Adjustment' : 'Payment'} ${esc(e.note || '')}</td><td class="r">${sg(e.pence)}</td></tr>`).join('')}
    <tr><th></th><th>End of month (${st.closing < 0 ? 'owed' : 'in credit'})</th><th class="r">${L.money(st.closing)}</th></tr></table>
    <p style="font-size:9pt;color:#666">${APP} · v${VERSION} · © ${COPY} MB</p>`;
  setTimeout(() => window.print(), 50);
}

// ---------- settings ----------
function viewSettings() {
  const s = S.settings;
  const kidsHtml = s.children.map((c, i) => `<label class="field"><span>Child ${i + 1} (${i === 0 ? 'top' : 'bottom'} row)</span><input data-set="child" data-i="${i}" value="${esc(c.name)}" autocomplete="off"></label>`).join('');
  const clubHtml = L.CLUBS.map(k => {
    const c = s.clubs[k];
    const prices = [...c.prices].sort((a, b) => a.from.localeCompare(b.from));
    const op = c.opening || { date: L.today(), pence: 0 };
    return `<div class="card club-${k}"><label class="field"><span>Name</span><input data-set="club-name" data-k="${k}" value="${esc(c.name)}"></label>
      <div class="field"><span>Price per day</span>
        ${prices.map((p, i) => `<div class="li"><span class="grow">From ${L.fmtDate(p.from, { day: 'numeric', month: 'short', year: 'numeric' })}<div class="muted tiny">1 child · both children</div></span><span class="amt">${L.money(p.pence)} · ${L.money(L.pairPence(p))}</span>
          <button class="x" data-act="edit-price" data-k="${k}" data-from="${p.from}" aria-label="Edit">✎</button>${prices.length > 1 ? `<button class="x" data-act="del-price" data-k="${k}" data-from="${p.from}" aria-label="Remove">${ICON.x}</button>` : ''}</div>`).join('')}
        <button class="btn sm" data-act="add-price" data-k="${k}">${prices.some(p => p.pence > 0) ? 'Price change from a date…' : 'Set price'}</button></div>
      <div class="field"><span>Opening balance (what the school held when you started)</span>
        <div class="two"><input type="date" data-set="op-date" data-k="${k}" value="${op.date}">
        <input inputmode="decimal" data-set="op-amt" data-k="${k}" value="${(Math.abs(op.pence) / 100).toFixed(2)}"></div>
        <div class="seg" style="margin-top:6px"><button data-act="op-sign" data-k="${k}" data-v="1" class="${L.isOwed(op) ? '' : 'sel'}">In credit</button><button data-act="op-sign" data-k="${k}" data-v="-1" class="${L.isOwed(op) ? 'sel' : ''}">I owed</button></div>
        <p class="muted tiny" style="margin:6px 2px 0">Sessions and payments before this date are ignored.</p></div>
      <label class="field"><span>Warn me when credit is below (£)</span><input inputmode="decimal" data-set="low" data-k="${k}" value="${((c.low ?? 0) / 100).toFixed(2)}"></label></div>`;
  }).join('');
  const days = ['M', 'T', 'W', 'T', 'F'];
  const curPat = L.currentPattern(s);
  const pat = `<div class="card"><div class="pat"><span></span>${days.map(d => `<span class="h">${d}</span>`).join('')}
    ${s.children.flatMap(c => L.CLUBS.map(k => `<span class="small">${esc(c.name)} <span class="dot ${k}"></span></span>${days.map((_, i) =>
      `<button class="t ${k} ${curPat?.[c.id]?.[k]?.[i] ? 'on' : ''}" data-act="pat" data-c="${c.id}" data-k="${k}" data-i="${i}">${curPat?.[c.id]?.[k]?.[i] ? '✓' : ''}</button>`).join('')}`)).join('')}
    </div><p class="muted tiny" style="margin:8px 2px 0">Shown as dashed planned boxes on the calendar. They only count once you tap to confirm. Changes apply from today onwards.</p></div>`;
  const hols = (s.holidays || []).slice().sort((a, b) => a.from.localeCompare(b.from));
  const holHtml = `<div class="card">${hols.length ? hols.map(h => `<div class="li"><div class="grow">${esc(h.label || 'Holiday')}<div class="muted tiny">${L.fmtDate(h.from)} – ${L.fmtDate(h.to)}</div></div>
      <button class="x" data-act="del-hol" data-id="${esc(h.id)}" aria-label="Remove">${ICON.x}</button></div>`).join('') : '<p class="muted small" style="margin:0 0 8px">No holidays added.</p>'}
    <button class="btn sm" data-act="add-hol">Add holiday or INSET day</button>
    <p class="muted tiny" style="margin:8px 2px 0">UK bank holidays are added automatically (${bankHols.length} loaded).</p></div>`;
  const code = LS.get('cc.code');
  return `<div class="top"><h1>Settings</h1></div>
    <div class="sec-title">Children</div><div class="card">${kidsHtml}</div>
    <div class="sec-title">Clubs</div>${clubHtml}
    <div class="sec-title">Default weekly pattern</div>${pat}
    <div class="sec-title">Holidays</div>${holHtml}
    <div class="sec-title">This phone</div><div class="card">
      <label class="field"><span>Phone name</span><input data-set="device" value="${esc(device())}"></label>
      <button class="btn sm danger" data-act="forget">Forget this phone</button></div>
    <div class="sec-title">Security</div><div class="card stack">
      ${code ? `<button class="btn block" data-act="show-codes">Family link and recovery code</button>` : `<p class="muted small">This phone was opened with the recovery code. Change the PIN to create a new family link.</p>`}
      <button class="btn block" data-act="change-pin">Change PIN</button>
      <p class="muted tiny" style="margin:0">Changing the PIN moves your data to a new key. Every other phone will ask for the new PIN${code ? '' : ' and a new link'}.</p></div>
    <div class="sec-title">Backup</div><div class="card stack">
      <p class="muted small" style="margin:0">Last backup: ${s.lastBackup ? new Date(s.lastBackup).toLocaleDateString('en-GB') : 'never'}</p>
      <div class="two"><button class="btn" data-act="export">Export backup</button><button class="btn" data-act="import">Import backup</button></div></div>`;
}

function saveSetting(el) {
  const k = el.dataset.k; const s = S.settings; const v = el.value;
  switch (el.dataset.set) {
    case 'child': { const ch = s.children.map(c => ({ ...c })); ch[+el.dataset.i].name = v.trim() || ch[+el.dataset.i].name; return patch({ children: ch }); }
    case 'club-name': return patch({ clubs: { [k]: { name: v.trim() || L.CLUB_SHORT[k] } } });
    case 'op-date': if (v) return patch({ clubs: { [k]: { opening: { ...s.clubs[k].opening, date: v } } } }); return;
    case 'op-amt': { const p = L.parsePounds(v); if (p === null) return toast('Enter an amount like 12.50'); const sign = L.isOwed(s.clubs[k].opening) ? -1 : 1; return patch({ clubs: { [k]: { opening: { ...s.clubs[k].opening, pence: sign * p } } } }); }
    case 'low': { const p = L.parsePounds(v); if (p === null) return toast('Enter an amount like 5.00'); return patch({ clubs: { [k]: { low: p } } }); }
    case 'device': LS.set('cc.device', v.trim() || 'My phone'); return;
  }
}
const patch = p => store.saveSettings(key, p).catch(syncErr);

function priceSheet(k, editFrom) {
  const c = S.settings.clubs[k]; const existing = editFrom ? c.prices.find(p => p.from === editFrom) : null;
  const v = p => p ? (p / 100).toFixed(2) : '';
  sheet(`<h2>${existing ? 'Edit price' : 'New price'} · ${esc(clubName(k))}</h2>
    <form id="prF" style="margin-top:12px"><div class="two">
      <label class="field"><span>1 child (£)</span><input id="prA" inputmode="decimal" value="${existing ? v(existing.pence) : ''}" placeholder="2.00"></label>
      <label class="field"><span>Both children (£)</span><input id="prB" inputmode="decimal" value="${existing ? v(L.pairPence(existing)) : ''}" placeholder="3.00"></label></div>
      <label class="field"><span>Applies from</span><input id="prD" type="date" value="${existing ? existing.from : L.today()}"></label>
      <p class="muted tiny">Days on or after this date use these prices. Earlier days keep the old prices.</p>
      <div class="err" id="prE"></div><button class="btn primary block" type="submit">Save prices</button></form>`);
  $('#prF').onsubmit = e => {
    e.preventDefault();
    const one = L.parsePounds($('#prA').value), pair = L.parsePounds($('#prB').value), d = $('#prD').value;
    if (!one) return ($('#prE').textContent = 'Enter the 1-child price, like 2.00.');
    if (!pair) return ($('#prE').textContent = 'Enter the both-children price, like 3.00.');
    if (!d) return ($('#prE').textContent = 'Pick a date.');
    const prices = c.prices.filter(x => x.from !== d && (!existing || x.from !== existing.from));
    prices.push({ from: d, pence: one, pair });
    patch({ clubs: { [k]: { prices } } }); closeSheet();
  };
}

function holSheet() {
  sheet(`<h2>Add holiday</h2><form id="hF" style="margin-top:12px">
    <label class="field"><span>Label</span><input id="hl" placeholder="Christmas holidays" autocomplete="off"></label>
    <div class="two"><label class="field"><span>From</span><input id="hf" type="date" value="${L.today()}"></label>
    <label class="field"><span>To</span><input id="ht" type="date" value="${L.today()}"></label></div>
    <div class="err" id="hE"></div><button class="btn primary block" type="submit">Add</button></form>`);
  $('#hf').onchange = () => { if ($('#ht').value < $('#hf').value) $('#ht').value = $('#hf').value; };
  $('#hF').onsubmit = e => {
    e.preventDefault();
    const from = $('#hf').value, to = $('#ht').value;
    if (!from || !to || to < from) return ($('#hE').textContent = 'Check the dates.');
    patch({ holidays: [...(S.settings.holidays || []), { id: Date.now().toString(36), from, to, label: $('#hl').value.trim() || 'Holiday' }] });
    closeSheet();
  };
}

function changePinSheet() {
  sheet(`<h2>Change PIN</h2><form id="cpF" style="margin-top:12px">
    <label class="field"><span>New PIN (4–8 digits)</span><input id="cp1" class="pin" type="password" inputmode="numeric" maxlength="8"></label>
    <label class="field"><span>Repeat new PIN</span><input id="cp2" class="pin" type="password" inputmode="numeric" maxlength="8"></label>
    <div class="err" id="cpE"></div><button class="btn primary block" type="submit">Change PIN</button></form>`);
  $('#cpF').onsubmit = async e => {
    e.preventDefault();
    const a = $('#cp1').value.trim(), b = $('#cp2').value.trim();
    if (!/^\d{4,8}$/.test(a)) return ($('#cpE').textContent = 'Use 4–8 digits.');
    if (a !== b) return ($('#cpE').textContent = 'PINs don’t match.');
    if (!navigator.onLine) return ($('#cpE').textContent = 'You need to be online to change the PIN.');
    $('#cpE').textContent = 'Moving your data…';
    const code = LS.get('cc.code') || C.newCode();
    const nk = await C.deriveKey(code, a);
    if (nk === key) return ($('#cpE').textContent = 'That’s the current PIN.');
    const old = key;
    if (unsub) { unsub(); unsub = null; }
    try { await store.migrate(old, nk); }
    catch (err) { console.warn(err); openFamily(); return ($('#cpE').textContent = 'Couldn’t finish. Your data is unchanged; try again.'); }
    LS.set('cc.code', code); LS.set('cc.key', nk); key = nk;
    closeSheet(); savedCodesScreen(code, nk, true);
  };
}

async function exportBackup() {
  const d = await store.dump(key);
  const data = { app: 'clubcalc', version: VERSION, exportedAt: new Date().toISOString(), ...d };
  const name = `club-calc-backup-${L.today()}.json`;
  const file = new File([JSON.stringify(data, null, 1)], name, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Club Calc backup' });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  } catch (e) { if (e.name === 'AbortError') return; throw e; }
  patch({ lastBackup: Date.now() });
  toast('Backup exported');
}

function importBackup() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    let data; try { data = JSON.parse(await f.text()); } catch { return toast('That file isn’t a backup.'); }
    if (data.app !== 'clubcalc' || !data.settings || !Array.isArray(data.ticks) || !Array.isArray(data.entries)) return toast('That file isn’t a Club Calc backup.');
    confirmSheet(`Replace all data with the backup from ${esc((data.exportedAt || '').slice(0, 10))}? This affects both phones.`, 'Replace', async () => {
      await store.restore(key, data, true); toast('Backup imported');
    });
  };
  inp.click();
}

// ---------- sheets, toast ----------
function sheet(html) { $('#toast').hidden = true; const w = $('#sheet'); w.innerHTML = `<div class="sheet"><div class="grab"></div>${html}</div>`; w.hidden = false; }
function closeSheet() { const w = $('#sheet'); w.hidden = true; w.innerHTML = ''; }
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
function confirmSheet(msg, label, fn, danger = true) {
  sheet(`<p style="margin:4px 0 16px">${msg}</p><div class="btns"><button class="btn" data-act="close">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cfOk">${esc(label)}</button></div>`);
  $('#cfOk').onclick = async () => { closeSheet(); try { await fn(); } catch (e) { syncErr(e); } };
}
let toastT;
function toast(msg, undo) {
  const t = $('#toast'); clearTimeout(toastT);
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undoBtn">Undo</button>' : ''}`; t.hidden = false;
  if (undo) $('#undoBtn').onclick = () => { undo(); t.hidden = true; };
  toastT = setTimeout(() => { t.hidden = true; }, undo ? 5000 : 2600);
}
function syncErr(e) { console.warn(e); toast('Couldn’t save. ' + (e?.code === 'permission-denied' ? 'Access denied.' : 'Check your connection.')); }

async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy failed: press and hold to copy'); } }

// ---------- events ----------
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-t]');
  if (t) { const [d, c, k] = t.dataset.t.split('|'); return tap(d, c, k); }
  const tb = e.target.closest('#tabs button');
  if (tb) { tab = tb.dataset.tab; render(); return scrollTo(0, 0); }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const { act, k } = a.dataset;
  switch (act) {
    case 'go-create': return createScreen();
    case 'go-join': return joinScreen();
    case 'go-recover': return recoverScreen();
    case 'back-welcome': LS.del('cc.code'); return welcome();
    case 'copy-code': return copy(C.fmtCode(LS.get('cc.code') || ''));
    case 'copy': return copy(a.dataset.v);
    case 'share-link': { const link = familyLink(LS.get('cc.code')); if (navigator.share) { try { await navigator.share({ title: 'Club Calc family link', text: 'Open this link, add Club Calc to your Home Screen, then enter our PIN:', url: link }); } catch {} } else copy(link); return; }
    case 'done-codes': return afterUnlock();
    case 'tab': tab = a.dataset.tab; render(); return scrollTo(0, 0);
    case 'm-prev': ym = L.prevMonth(ym); return render();
    case 'm-next': ym = L.nextMonth(ym); return render();
    case 'm-today': ym = L.monthKey(L.today()); return render();
    case 'confirm-today': return confirmToday();
    case 'pay': return paySheet(k);
    case 'match': return matchSheet(k);
    case 'statement': return statementSheet(k);
    case 'st-prev': return statementSheet(k, L.prevMonth(a.dataset.m));
    case 'st-next': return statementSheet(k, L.nextMonth(a.dataset.m));
    case 'st-share': { const txt = statementText(k, a.dataset.m); if (navigator.share) { try { await navigator.share({ title: `${clubName(k)} statement`, text: txt }); } catch {} } else copy(txt); return; }
    case 'st-print': return printStatement(k, a.dataset.m);
    case 'st-image': try { await shareStatementImage(k, a.dataset.m); } catch (err) { if (err?.name !== 'AbortError') toast('Couldn’t create the image.'); } return;
    case 'del-entry': { const en = S.entries.find(x => x.id === a.dataset.id); if (!en) return;
      return confirmSheet(`Delete this ${en.type === 'adj' ? 'adjustment' : 'payment'} of ${L.money(en.pence)} on ${L.fmtDate(en.date)}?`, 'Delete', () => store.delEntry(key, en.id)); }
    case 'add-price': return priceSheet(k);
    case 'edit-price': return priceSheet(k, a.dataset.from);
    case 'del-price': return confirmSheet('Remove this price? Sessions from that date will use the previous price.', 'Remove', () =>
      patch({ clubs: { [k]: { prices: S.settings.clubs[k].prices.filter(p => p.from !== a.dataset.from) } } }));
    case 'op-sign': { const op = S.settings.clubs[k].opening; const owed = a.dataset.v === '-1';
      return patch({ clubs: { [k]: { opening: { ...op, owed, pence: Math.abs(op.pence || 0) * (owed ? -1 : 1) } } } }); }
    case 'pat': {
      const p = JSON.parse(JSON.stringify(L.currentPattern(S.settings)));
      p[a.dataset.c] ??= {}; p[a.dataset.c][k] ??= [0, 0, 0, 0, 0];
      const arr = p[a.dataset.c][k]; arr[+a.dataset.i] = arr[+a.dataset.i] ? 0 : 1;
      return patch({ patterns: L.setPattern(S.settings, p) }); }
    case 'add-hol': return holSheet();
    case 'del-hol': return patch({ holidays: S.settings.holidays.filter(h => h.id !== a.dataset.id) });
    case 'forget': return confirmSheet('Forget this phone? You’ll need the family link and PIN to open the app here again. Your data stays safe.', 'Forget', () => {
      if (unsub) unsub(); unsub = null; S = null; key = null; LS.del('cc.key'); welcome(); });
    case 'show-codes': return savedCodesScreen(LS.get('cc.code'), key, false);
    case 'change-pin': return changePinSheet();
    case 'export': try { await exportBackup(); } catch (err) { syncErr(err); } return;
    case 'import': return importBackup();
    case 'close': return closeSheet();
  }
});
document.addEventListener('change', e => { const el = e.target.closest('[data-set]'); if (el) saveSetting(el); });

// ---------- bank holidays ----------
function loadBankHols() {
  try { const c = JSON.parse(LS.get('cc.bankhols')); if (c?.list?.length) return c.list; } catch {}
  return L.BANK_HOLS_FALLBACK;
}
async function refreshBankHols() {
  try {
    const c = JSON.parse(LS.get('cc.bankhols') || 'null');
    if (c && Date.now() - c.at < 7 * 864e5) return;
    const r = await fetch('https://www.gov.uk/bank-holidays.json');
    const j = await r.json();
    const list = j['england-and-wales'].events.map(x => ({ date: x.date, title: x.title }));
    if (list.length) { LS.set('cc.bankhols', JSON.stringify({ at: Date.now(), list })); bankHols = list; if (S) render(); }
  } catch { /* offline: keep cached/fallback */ }
}

// ---------- service worker / updates ----------
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const show = () => { if (reg.waiting && navigator.serviceWorker.controller) { $('#update').hidden = false; } };
    show();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') show(); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    $('#updateBtn').onclick = () => reg.waiting?.postMessage('skip');
  }).catch(e => console.warn('sw', e));
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
