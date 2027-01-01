// Pure calculation logic for School Club Calculator. No DOM, no Firebase.
export const CLUBS = ['bf', 'as'];
export const CLUB_SHORT = { bf: 'Breakfast', as: 'After-school' };

const pad = n => String(n).padStart(2, '0');
export const ymd = dt => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
export const today = () => ymd(new Date());
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const weekdayIdx = s => { const g = parseYmd(s).getDay(); return g >= 1 && g <= 5 ? g - 1 : -1; };
export const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const monthKey = s => s.slice(0, 7);
export const monthStart = ym => `${ym}-01`;
export const nextMonth = ym => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`; };
export const prevMonth = ym => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`; };

const GBP = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
export const money = pence => GBP.format(Math.abs(Math.round(pence)) / 100);
export function parsePounds(str) {
  const s = String(str ?? '').replace(/[£,\s]/g, '');
  if (!/^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}
export const fmtDate = (s, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  parseYmd(s).toLocaleDateString('en-GB', opts);
export const fmtMonth = ym => parseYmd(monthStart(ym)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

// Weeks of a month, Mon–Fri only. Each week = array of 5 (ymd string or null).
export function monthWeeks(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  const weeks = []; let week = null; let prevCol = 99;
  for (let d = 1; d <= last; d++) {
    const s = `${ym}-${pad(d)}`; const col = weekdayIdx(s);
    if (col < 0) continue;
    if (!week || col <= prevCol) { week = [null, null, null, null, null]; weeks.push(week); }
    week[col] = s; prevCol = col;
  }
  return weeks;
}

export const tickId = (d, c, k) => `${d}_${c}_${k}`;

// Price for a club on a date for n children attending that day (1 = single, 2+ = sibling price).
export function priceEntry(club, d) {
  const prices = [...(club.prices || [])].sort((a, b) => a.from.localeCompare(b.from));
  if (!prices.length) return { from: d, pence: 0, pair: 0 };
  let p = prices[0];
  for (const x of prices) if (x.from <= d) p = x;
  return p;
}
export const pairPence = p => (p.pair ?? p.pence * 2);
export function priceOn(club, d, n = 1) {
  if (n <= 0) return 0;
  const p = priceEntry(club, d);
  return n >= 2 ? pairPence(p) : p.pence;
}

export function holidayLabel(settings, bankHols, d) {
  for (const h of settings.holidays || []) if (d >= h.from && d <= h.to) return h.label || 'Holiday';
  const b = bankHols.find(x => x.date === d);
  return b ? 'Bank hol' : null;
}

// State of one toggle: 'on' | 'off' | 'ghost' | 'missed' | 'none'
export function toggleState(S, bankHols, d, c, k, now = today()) {
  const t = S.ticks.get(tickId(d, c, k));
  if (t) return t.on ? 'on' : t.plan ? (d < now ? 'missed' : 'ghost') : 'off';
  const pat = patternOn(S.settings, d)?.[c]?.[k];
  const wi = weekdayIdx(d);
  const club = S.settings.clubs[k];
  if (pat && wi >= 0 && pat[wi] && !holidayLabel(S.settings, bankHols, d) && d >= (club.opening?.date || '0000')) {
    return d < now ? 'missed' : 'ghost';
  }
  return 'none';
}

// Weekly pattern history: each change applies from the day it was made, never backwards.
export function patternOn(settings, d) {
  const hist = settings.patterns || [];
  let p = null;
  for (const h of hist) if (h.from <= d) p = h.p;
  return p;
}
export function currentPattern(settings) {
  const hist = settings.patterns || [];
  return hist.length ? hist[hist.length - 1].p : (settings.pattern || {});
}
export function setPattern(settings, p, now = today()) {
  const hist = [...(settings.patterns || [])].filter(h => h.from < now);
  hist.push({ from: now, p });
  return hist;
}
export const isOwed = op => op ? (op.owed ?? (op.pence < 0)) : false;
export function beforeStart(S, k, d) { return d < (S.settings.clubs[k].opening?.date || '0000'); }
export function hasActivity(S, k) {
  return !!(S.settings.clubs[k].opening?.pence || entries(S, k).length || sessions(S, k).length);
}
export function initials(children) {
  const first = children.map(c => (c.name || '?').slice(0, 1).toUpperCase());
  if (new Set(first).size === first.length) return Object.fromEntries(children.map((c, i) => [c.id, first[i]]));
  // Same first letter: use a number in the name if there is one ("Child 1" → C1), else two letters.
  const two = children.map((c, i) => { const n = (c.name || '').match(/\d+/); return n ? first[i] + n[0] : (c.name || '??').slice(0, 2); });
  return Object.fromEntries(children.map((c, i) => [c.id, two[i]]));
}

// Charges = one line per day per club: which children attended, and the price for that many.
// Only confirmed ticks on/after the opening date and up to today count.
export function sessions(S, k, from = null, to = null, now = today()) {
  const club = S.settings.clubs[k];
  const open = club.opening?.date || '0000-00-00';
  const days = new Map();
  for (const t of S.ticks.values()) {
    if (!t.on || t.k !== k || t.d < open || t.d > now) continue;
    if (from && t.d < from) continue;
    if (to && t.d >= to) continue;
    if (!days.has(t.d)) days.set(t.d, []);
    days.get(t.d).push(t.c);
  }
  const order = (S.settings.children || []).map(c => c.id);
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, kids]) => {
    kids.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return { d, kids, pence: priceOn(club, d, kids.length) };
  });
}

export function entries(S, k, from = null, to = null) {
  const open = S.settings.clubs[k].opening?.date || '0000-00-00';
  return S.entries
    .filter(e => e.club === k && e.date >= open && (!from || e.date >= from) && (!to || e.date < to))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.at || 0) - (b.at || 0));
}

// Balance in pence: positive = in credit, negative = owe. `before` = exclusive cutoff date.
export function balance(S, k, before = null, now = today()) {
  const club = S.settings.clubs[k];
  let b = 0;
  if (club.opening && (!before || club.opening.date < before)) b += club.opening.pence || 0;
  for (const e of entries(S, k, null, before)) b += e.pence;
  for (const s of sessions(S, k, null, before, now)) b -= s.pence;
  return b;
}

export function statement(S, k, ym, now = today()) {
  const from = monthStart(ym), to = monthStart(nextMonth(ym));
  const club = S.settings.clubs[k];
  const openingIn = club.opening && club.opening.pence && club.opening.date >= from && club.opening.date < to;
  const opening = balance(S, k, from, now);
  const sess = sessions(S, k, from, to, now);
  const ents = entries(S, k, from, to);
  const sessTotal = sess.reduce((a, s) => a + s.pence, 0);
  const entTotal = ents.reduce((a, e) => a + e.pence, 0);
  const closing = opening + (openingIn ? club.opening.pence : 0) + entTotal - sessTotal;
  return { opening, openingIn: openingIn ? club.opening : null, sessions: sess, entries: ents, sessTotal, entTotal, closing };
}

export function missedCount(S, bankHols, ym, children, now = today()) {
  let n = 0;
  for (const w of monthWeeks(ym)) for (const d of w) if (d)
    for (const c of children) for (const k of CLUBS) if (toggleState(S, bankHols, d, c.id, k, now) === 'missed') n++;
  return n;
}

export function defaultSettings(now = today()) {
  const start = monthStart(monthKey(now));
  const club = (name, one, pair) => ({ name, prices: [{ from: start, pence: one, pair }], opening: { date: start, pence: 0 }, low: 500 });
  const zero = () => [0, 0, 0, 0, 0];
  return {
    app: 'clubcalc', createdAt: Date.now(), lastBackup: null,
    children: [{ id: 'k', name: 'Child 1' }, { id: 'y', name: 'Child 2' }],
    clubs: { bf: club('Breakfast Club', 200, 300), as: club('After-school Club', 1000, 1800) }, pricing: 2,
    patterns: [{ from: now, p: { k: { bf: zero(), as: zero() }, y: { bf: zero(), as: zero() } } }],
    holidays: [],
  };
}

// England & Wales bank holidays fallback (gov.uk list refreshes this at runtime).
export const BANK_HOLS_FALLBACK = [
  '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-04', '2026-05-25', '2026-08-31', '2026-12-25', '2026-12-28',
  '2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28',
].map(date => ({ date }));

// Upgrade older families: pattern history (v1.0.6) and one-child / both-children prices (v1.0.1).
export function settingsUpgrade(settings, now = today()) {
  const up = {};
  if (!settings.patterns) up.patterns = [{ from: now, p: settings.pattern || {} }];
  const pr = pricingUpgrade(settings);
  if (pr) Object.assign(up, pr);
  return Object.keys(up).length ? up : null;
}
export function pricingUpgrade(settings) {
  if (settings.pricing === 2) return null;
  const defaults = { bf: [200, 300], as: [1000, 1800] };
  const clubs = {};
  for (const k of CLUBS) {
    const ps = settings.clubs?.[k]?.prices || [];
    clubs[k] = { prices: ps.every(p => !p.pence)
      ? [{ from: ps[0]?.from || monthStart(monthKey(today())), pence: defaults[k][0], pair: defaults[k][1] }]
      : ps.map(p => ({ ...p, pair: p.pair ?? p.pence * 2 })) };
  }
  return { pricing: 2, clubs };
}
