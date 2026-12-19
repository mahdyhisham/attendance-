const OT_FACTOR_LABEL = 'Overtime with factor (x1.5)';
const MN = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const r2 = n => Math.round(n * 100) / 100;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

let recs = [], cur = null, P = null, editing = null, pendingDel = null;

/* ---------- helpers ---------- */
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const dmy = iso => iso.split('-').reverse().join('-');
const fmt12 = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${pad(h % 12 || 12)}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };
// A month runs from the 26th to the 25th of the next month; it is named after the month it ends in.
const per = iso => { let [y, m, d] = iso.split('-').map(Number); if (d >= 26) { m++; if (m > 12) { m = 1; y++; } } return { y, m }; };
const sname = p => `${MN[p.m-1]} ${p.y}`;
const plabel = p => { let pm = p.m - 1, py = p.y; if (!pm) { pm = 12; py--; } return `26 ${MN[pm-1].slice(0,3)} ${py} – 25 ${MN[p.m-1].slice(0,3)} ${p.y}`; };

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

/* ---------- rendering ---------- */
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
      : `<td colspan="4"><span class="tag">${{annual:'Annual leave', dayoff:'Day off', unpaid:'Unpaid'}[r.type]}</span></td>`;
    return `<tr><td>${i+1}</td><td>${dmy(r.date)}</td><td>${r.day}${perm}</td>${cells}` +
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

function resetForm() {
  editing = null;
  $('start').value = $('end').value = '';
  $('perm').checked = false;
  $('bCancel').classList.add('hidden');
}

/* ---------- actions ---------- */
async function entry(type) {
  const date = $('date').value;
  if (!date) return say('m2', 'Choose a date.', true);
  const body = { code: cur.code, name: cur.name, date, type, perm: $('perm').checked, oldDate: editing };
  if (type === 'work') {
    body.from = $('start').value; body.to = $('end').value;
    if (!body.from || !body.to) return say('m2', 'Enter both start and end time.', true);
  }
  try {
    await api('/api/save', body);
    P = per(date);
    say('m2', `Saved ${dmy(date)} to Excel.`);
    resetForm();
    render();
  } catch (e) { say('m2', e.message, true); }
}

async function refresh() {
  try { await api('/api/records'); render(); say('m1', ''); }
  catch (e) { say('m1', e.message, true); }
}

$('code').onblur = () => {
  const c = $('code').value.trim(), r = recs.find(x => x.code === c);
  if (r && !$('name').value.trim()) $('name').value = r.name;
};

$('bLogin').onclick = async () => {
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
};

$('bSave').onclick = () => entry('work');
document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => entry(b.dataset.t));
$('bCancel').onclick = () => { resetForm(); say('m2', ''); };
$('pPrev').onclick = () => { P = P.m === 1 ? { y: P.y - 1, m: 12 } : { y: P.y, m: P.m - 1 }; render(); };
$('pNext').onclick = () => { P = P.m === 12 ? { y: P.y + 1, m: 1 } : { y: P.y, m: P.m + 1 }; render(); };

$('tb').onclick = async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.e) {
    const r = recs.find(x => x.code === cur.code && x.date === b.dataset.e);
    editing = r.date;
    $('date').value = r.date; $('start').value = r.from || ''; $('end').value = r.to || ''; $('perm').checked = !!r.perm;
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
