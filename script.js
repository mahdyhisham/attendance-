/* ---------- settings ---------- */
const PS = 25;                                   // work month starts on the 25th and ends on the 24th
const DEFAULT_START = '11:00', DEFAULT_END = '19:00';   // defaults: 11 AM to 7 PM
const OT_FACTOR_LABEL = 'Overtime with factor (x1.5)';

const MN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const r2 = n => Math.round(n * 100) / 100;

let recs = [], cur = null, P = null, editing = null, pendingDel = null;
const times = { start: DEFAULT_START, end: DEFAULT_END };

/* ---------- helpers ---------- */
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const dmy = iso => iso.split('-').reverse().join('-');
const fmt12 = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${pad(h % 12 || 12)}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };
const nextDay = iso => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + 1)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth()+1)}-${pad(t.getUTCDate())}`; };
// A work month runs from the 25th to the 24th of the next month and is named after the month it ends in.
const per = iso => { let [y, m, d] = iso.split('-').map(Number); if (d >= PS) { m++; if (m > 12) { m = 1; y++; } } return { y, m }; };
const sname = p => `${MN[p.m-1]} ${p.y}`;
const plabel = p => { let pm = p.m - 1, py = p.y; if (!pm) { pm = 12; py--; } return `${PS} ${MN[pm-1].slice(0,3)} ${py} – ${PS-1} ${MN[p.m-1].slice(0,3)} ${p.y}`; };
const store = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }
};

function say(id, text, err) { const e = $(id); e.textContent = text || ''; e.className = 'msg' + (err ? ' err' : ''); }

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  } catch (e) {
    throw new Error('Cannot reach the server. Start it with start.bat and open http://127.0.0.1:8000');
  }
  let j = {};
  try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || 'Server error');
  recs = j.records || recs;
  return j;
}

/* ---------- table ---------- */
const LEAVE = { annual: 'Annual leave', dayoff: 'Day off', unpaid: 'Unpaid' };
function render() {
  if (!cur) return;
  const list = recs.filter(r => r.code === cur.code && per(r.date).y === P.y && per(r.date).m === P.m)
                   .sort((a, b) => a.date.localeCompare(b.date));
  $('plabel').textContent = `${sname(P)} · ${plabel(P)}`;
  $('tb').innerHTML = list.map((r, i) => {
    const work = r.type === 'work';
    const perm = r.perm ? '<span class="tag perm">Permission</span>' : '';
    const cells = work
      ? `<td>${fmt12(r.from)}</td><td>${fmt12(r.to)}</td><td>${r2(r.hours)} h</td><td class="${r.ot > 0 ? 'ot' : ''}">${r2(r.ot)} h</td>`
      : `<td colspan="4"><span class="tag ${r.type}">${LEAVE[r.type]}</span></td>`;
    return `<tr class="${work ? '' : r.type}"><td>${i+1}</td><td>${dmy(r.date)}</td><td>${r.day}${perm}</td>${cells}` +
      `<td class="act"><button data-e="${r.date}">Edit</button>` +
      `<button class="del" data-d="${r.date}">${pendingDel === r.date ? 'Sure?' : 'Delete'}</button></td></tr>`;
  }).join('') || '<tr><td colspan="8" class="sub">No records in this period yet.</td></tr>';

  const worked = list.filter(r => r.type === 'work');
  const sum = k => r2(list.reduce((s, r) => s + r[k], 0));
  $('tot').innerHTML =
    `<span>Days worked: <b>${worked.length}</b></span>` +
    `<span>Total hours: <b>${sum('hours')}</b></span>` +
    `<span>Overtime: <b>${sum('ot')} h</b></span>` +
    `<span>${OT_FACTOR_LABEL}: <b class="ot">${sum('otx')} h</b></span>`;
}

/* ---------- clock picker ---------- */
const tp = { which: 'start', h: 11, m: 0, ap: 'AM', mode: 'h' };
let dragging = false;

function setTime(which, t) { times[which] = t; $(which).textContent = '🕒  ' + fmt12(t); }

function openClock(which) {
  const [H, M] = times[which].split(':').map(Number);
  Object.assign(tp, { which, h: H % 12 || 12, m: M, ap: H < 12 ? 'AM' : 'PM', mode: 'h' });
  $('tpTitle').textContent = which === 'start' ? 'Start time' : 'End time';
  $('tpModal').classList.remove('hidden');
  drawClock();
}
const closeClock = () => $('tpModal').classList.add('hidden');

function drawClock() {
  $('tpH').textContent = pad(tp.h);
  $('tpM').textContent = pad(tp.m);
  $('tpH').classList.toggle('on', tp.mode === 'h');
  $('tpM').classList.toggle('on', tp.mode === 'm');
  $('tpAM').classList.toggle('on', tp.ap === 'AM');
  $('tpPM').classList.toggle('on', tp.ap === 'PM');

  const pt = (deg, r) => { const a = deg * Math.PI / 180; return [120 + r * Math.sin(a), 120 - r * Math.cos(a)]; };
  const isH = tp.mode === 'h';
  const deg = isH ? (tp.h % 12) * 30 : tp.m * 6;
  const [hx, hy] = pt(deg, 84);
  let s = '<circle cx="120" cy="120" r="114" class="face"/>';
  if (!isH) for (let i = 0; i < 60; i++) {
    const [x1, y1] = pt(i * 6, 110), [x2, y2] = pt(i * 6, i % 5 ? 106 : 102);
    s += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="tick"/>`;
  }
  s += `<line x1="120" y1="120" x2="${hx}" y2="${hy}" class="hand"/>`;
  for (let i = 1; i <= 12; i++) {
    const [x, y] = pt(i * 30, 84), label = isH ? i : pad((i % 12) * 5);
    s += `<text x="${x}" y="${y}" class="num">${label}</text>`;
  }
  s += `<circle cx="${hx}" cy="${hy}" r="19" class="bub"/><text x="${hx}" y="${hy}" class="num sel">${isH ? tp.h : pad(tp.m)}</text>`;
  s += '<circle cx="120" cy="120" r="4" class="hub"/>';
  $('tpDial').innerHTML = s;
}

function dialPick(e) {
  const r = $('tpDial').getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 240 - 120, y = (e.clientY - r.top) / r.height * 240 - 120;
  let a = Math.atan2(x, -y) * 180 / Math.PI; if (a < 0) a += 360;
  if (tp.mode === 'h') tp.h = Math.round(a / 30) % 12 || 12;
  else tp.m = Math.round(a / 6) % 60;
  drawClock();
}
$('tpDial').onpointerdown = e => { dragging = true; $('tpDial').setPointerCapture(e.pointerId); dialPick(e); };
$('tpDial').onpointermove = e => { if (dragging) dialPick(e); };
$('tpDial').onpointerup = () => { if (!dragging) return; dragging = false; if (tp.mode === 'h') { tp.mode = 'm'; drawClock(); } };
$('tpH').onclick = () => { tp.mode = 'h'; drawClock(); };
$('tpM').onclick = () => { tp.mode = 'm'; drawClock(); };
$('tpAM').onclick = () => { tp.ap = 'AM'; drawClock(); };
$('tpPM').onclick = () => { tp.ap = 'PM'; drawClock(); };
$('tpOk').onclick = () => { setTime(tp.which, `${pad(tp.h % 12 + (tp.ap === 'PM' ? 12 : 0))}:${pad(tp.m)}`); closeClock(); };
$('tpCancel').onclick = closeClock;
$('tpModal').onclick = e => { if (e.target === $('tpModal')) closeClock(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeClock(); });
document.querySelectorAll('[data-clock]').forEach(b => b.onclick = () => openClock(b.dataset.clock));

/* ---------- form ---------- */
function resetForm() {
  editing = null;
  setTime('start', DEFAULT_START);
  setTime('end', DEFAULT_END);
  $('perm').checked = false;
  $('bCancel').classList.add('hidden');
}

async function entry(type) {
  const date = $('date').value;
  if (!date) return say('m2', 'Choose a date.', true);
  const wasEditing = editing !== null;
  const body = { code: cur.code, name: cur.name, date, type, perm: $('perm').checked, oldDate: editing };
  if (type === 'work') { body.from = times.start; body.to = times.end; }
  try {
    await api('/api/save', body);
    // after a normal save go to the next day; after an edit go to the day after the latest record
    let next = nextDay(date);
    if (wasEditing) {
      const mine = recs.filter(r => r.code === cur.code).map(r => r.date).sort();
      if (mine.length) next = nextDay(mine[mine.length - 1]);
    }
    P = per(date);
    resetForm();
    $('date').value = next;
    say('m2', `Saved ${dmy(date)} to Excel. Next day: ${dmy(next)}`);
    render();
  } catch (e) { say('m2', e.message, true); }
}

async function refresh() {
  try { await api('/api/records'); render(); say('m1', ''); }
  catch (e) { say('m1', e.message, true); }
}

async function login() {
  const name = $('name').value.trim(), code = $('code').value.trim();
  if (!name || !code) return say('m1', 'Please enter both the employee name and code.', true);
  try { await api('/api/records'); } catch (e) { return say('m1', e.message, true); }
  say('m1', '');
  cur = { name, code };
  $('date').value = todayIso();
  P = per(todayIso());
  resetForm();
  $('welcome').textContent = `Welcome ${name} 😊`;
  $('main').classList.remove('hidden');
  render();
}

/* ---------- events ---------- */
// name and code are remembered and stay as the default until you change them
$('name').value = store.get('att-name');
$('code').value = store.get('att-code');
$('name').oninput = () => store.set('att-name', $('name').value);
$('code').oninput = () => store.set('att-code', $('code').value);
$('code').onblur = () => {
  const c = $('code').value.trim(), r = recs.find(x => x.code === c);
  if (r && !$('name').value.trim()) { $('name').value = r.name; store.set('att-name', r.name); }
};
$('bLogin').onclick = login;
$('bSave').onclick = () => entry('work');
document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => entry(b.dataset.t));
$('bCancel').onclick = () => { resetForm(); $('date').value = todayIso(); say('m2', ''); };
$('date').onchange = () => { if ($('date').value) { P = per($('date').value); render(); } };
$('pPrev').onclick = () => { P = P.m === 1 ? { y: P.y - 1, m: 12 } : { y: P.y, m: P.m - 1 }; render(); };
$('pNext').onclick = () => { P = P.m === 12 ? { y: P.y + 1, m: 1 } : { y: P.y, m: P.m + 1 }; render(); };

$('tb').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.e) {
    const r = recs.find(x => x.code === cur.code && x.date === b.dataset.e);
    editing = r.date;
    $('date').value = r.date;
    setTime('start', r.from || DEFAULT_START);
    setTime('end', r.to || DEFAULT_END);
    $('perm').checked = !!r.perm;
    $('bCancel').classList.remove('hidden');
    say('m2', `Editing ${dmy(r.date)} – change the values and press Save.`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  if (b.dataset.d) {
    const d = b.dataset.d;
    if (pendingDel === d) {
      pendingDel = null;
      try { await api('/api/delete', { code: cur.code, date: d }); say('m2', `Deleted ${dmy(d)}.`); }
      catch (err) { say('m2', err.message, true); }
    } else pendingDel = d;
    render();
  }
};

// If you edit the Excel file by hand, the page picks the changes up when you come back to it.
window.addEventListener('focus', () => { if (cur) refresh(); });

/* ---------- start ---------- */
resetForm();
if ($('name').value.trim() && $('code').value.trim()) login();   // reopen straight into the saved employee
