"""Attendance Tracker - local server.
Serves the website and uses Attendance.xlsx (same folder) as the permanent database.
Run:  python server.py   (or double-click start.bat)
"""
import datetime as dt
import json
import os
import re
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font

BASE = os.path.dirname(os.path.abspath(__file__))
DB = os.path.join(BASE, 'Attendance.xlsx')
PORT = 8000

# ---- Settings you may want to change ----
NORMAL_HOURS = 8        # required hours on a normal day
THURSDAY_HOURS = 6      # required hours on Thursday
OT_FACTOR = 1.5         # overtime multiplier
PERIOD_START_DAY = 25   # a month runs from the 25th to the 24th of the next month
# -----------------------------------------

MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
          'August', 'September', 'October', 'November', 'December']
SHEET_RE = re.compile(r'^(%s) \d{4}$' % '|'.join(MONTHS))
LABEL = {'annual': 'Annual leave', 'dayoff': 'راحة اسبوعية', 'unpaid': 'unpaid'}
HEAD = ['Code', 'Name', 'Date', 'Day', 'From', 'To', 'Total Hours',
        'Required Hours', 'Overtime', 'Overtime x%s' % OT_FACTOR, 'Type']
WIDTHS = [10, 26, 13, 12, 14, 14, 12, 15, 10, 14, 10]
PERM_SHEET = 'Permissions'
PHEAD = ['Code', 'Name', 'Date', 'Day', 'Month Sheet']
LOCK = threading.Lock()


# ---------- helpers ----------
def sheet_for(d):
    y, m = d.year, d.month
    if d.day >= PERIOD_START_DAY:
        m += 1
        if m > 12:
            m, y = 1, y + 1
    return '%s %d' % (MONTHS[m - 1], y)


def required_hours(d):
    return THURSDAY_HOURS if d.weekday() == 3 else NORMAL_HOURS  # Monday=0 ... Thursday=3


def to_min(t):
    h, m = t.split(':')
    return int(h) * 60 + int(m)


def parse_time(v):
    if v is None or v == '':
        return None
    if isinstance(v, dt.datetime):
        v = v.time()
    if isinstance(v, dt.time):
        return '%02d:%02d' % (v.hour, v.minute)
    if isinstance(v, (int, float)) and 0 <= v < 1:
        t = round(v * 1440)
        return '%02d:%02d' % (t // 60 % 24, t % 60)
    m = re.search(r'(\d{1,2}):(\d{2})\s*([AaPp][Mm])?', str(v))
    if not m:
        return None
    h = int(m.group(1))
    if m.group(3):
        h = h % 12 + (12 if m.group(3).lower() == 'pm' else 0)
    return '%02d:%s' % (h, m.group(2))


def parse_date(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    s = str(v or '').strip()
    m = re.match(r'(\d{1,2})/(\d{1,2})/(\d{4})', s)
    if m:
        return dt.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    try:
        return dt.date.fromisoformat(s[:10])
    except ValueError:
        return None


def norm_code(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip() if v is not None else ''


def enrich(r):
    d = dt.date.fromisoformat(r['date'])
    work = r['type'] == 'work' and r['from'] and r['to']
    h = round(((to_min(r['to']) - to_min(r['from'])) % 1440) / 60, 2) if work else 0
    req = required_hours(d) if work else 0
    ot = max(0, round(h - req, 2)) if work else 0
    r.update(day=d.strftime('%A'), hours=h, required=req, ot=ot,
             otx=round(ot * OT_FACTOR, 2), sheet=sheet_for(d))
    return r


# ---------- Excel read / write ----------
def open_wb():
    if not os.path.exists(DB):
        wb = Workbook()
        wb.remove(wb.active)
        wb.create_sheet(PERM_SHEET).append(PHEAD)
        wb.save(DB)
    return load_workbook(DB)


def load_all(wb):
    perms = set()
    if PERM_SHEET in wb.sheetnames:
        for row in wb[PERM_SHEET].iter_rows(min_row=2, values_only=True):
            d = parse_date(row[2]) if len(row) > 2 else None
            if row and row[0] is not None and d:
                perms.add((norm_code(row[0]), d.isoformat()))
    recs = []
    for ws in wb.worksheets:
        if not SHEET_RE.match(ws.title):
            continue
        head = [str(c.value).strip() if c.value is not None else '' for c in ws[1]]
        ix = {n: i for i, n in enumerate(head)}
        if 'Code' not in ix or 'Date' not in ix:
            continue
        for row in ws.iter_rows(min_row=2, values_only=True):
            get = lambda n: row[ix[n]] if n in ix and ix[n] < len(row) else None
            d = parse_date(get('Date'))
            code = norm_code(get('Code'))
            if not d or not code:
                continue
            frm = get('From')
            typ = str(get('Type') or '').lower()
            if typ not in ('work', 'annual', 'dayoff', 'unpaid'):
                s = str(frm or '')
                typ = ('unpaid' if 'unpaid' in s.lower() else 'dayoff' if 'راحة' in s
                       else 'annual' if 'annual' in s.lower() else 'work')
            work = typ == 'work'
            recs.append({'code': code, 'name': str(get('Name') or ''), 'date': d.isoformat(),
                         'from': parse_time(frm) if work else None,
                         'to': parse_time(get('To')) if work else None,
                         'type': typ, 'perm': (code, d.isoformat()) in perms})
    return recs


def write_sheet(ws, head, rows, widths):
    ws.delete_rows(1, ws.max_row + 1)
    ws.append(head)
    for c in ws[1]:
        c.font = Font(bold=True)
    ws.freeze_panes = 'A2'
    for i, w in enumerate(widths):
        ws.column_dimensions[chr(65 + i)].width = w
    for r in rows:
        ws.append(r)


def save_all(wb, recs):
    recs = sorted((enrich(r) for r in recs), key=lambda r: (r['code'], r['date']))
    names = {r['sheet'] for r in recs} | {s for s in wb.sheetnames if SHEET_RE.match(s)}
    for nm in names:
        ws = wb[nm] if nm in wb.sheetnames else wb.create_sheet(nm)
        rows = []
        for r in (x for x in recs if x['sheet'] == nm):
            d = dt.date.fromisoformat(r['date'])
            code = int(r['code']) if r['code'].isdigit() and not r['code'].startswith('0') else r['code']
            if r['type'] == 'work':
                f, t = r['from'].split(':'), r['to'].split(':')
                rows.append([code, r['name'], d, r['day'], dt.time(int(f[0]), int(f[1])),
                             dt.time(int(t[0]), int(t[1])), r['hours'], r['required'],
                             r['ot'], r['otx'], 'work'])
            else:
                rows.append([code, r['name'], d, r['day'], LABEL[r['type']], '', 0, 0, 0, 0, r['type']])
        write_sheet(ws, HEAD, rows, WIDTHS)
        for row in ws.iter_rows(min_row=2):
            row[2].number_format = 'dd/mm/yyyy'
            row[4].number_format = row[5].number_format = 'h:mm AM/PM'
    pws = wb[PERM_SHEET] if PERM_SHEET in wb.sheetnames else wb.create_sheet(PERM_SHEET)
    write_sheet(pws, PHEAD, [[int(r['code']) if r['code'].isdigit() else r['code'], r['name'],
                              dt.date.fromisoformat(r['date']), r['day'], r['sheet']]
                             for r in recs if r['perm']], [10, 26, 13, 12, 18])
    for row in pws.iter_rows(min_row=2):
        row[2].number_format = 'dd/mm/yyyy'
    tmp = DB + '.tmp'
    wb.save(tmp)
    os.replace(tmp, DB)
    return recs


# ---------- operations ----------
def op_records(recs, body):
    return recs, False


def op_save(recs, b):
    code, name = str(b.get('code', '')).strip(), str(b.get('name', '')).strip()
    if not code or not name:
        raise ValueError('Name and code are required.')
    d = dt.date.fromisoformat(b['date'])
    typ = b.get('type')
    if typ not in ('work', 'annual', 'dayoff', 'unpaid'):
        raise ValueError('Unknown entry type.')
    fr = to = None
    if typ == 'work':
        fr, to = parse_time(b.get('from')), parse_time(b.get('to'))
        if not fr or not to:
            raise ValueError('Start and end time are required.')
    drop = {d.isoformat(), b.get('oldDate')}
    recs[:] = [r for r in recs if not (r['code'] == code and r['date'] in drop)]
    recs.append({'code': code, 'name': name, 'date': d.isoformat(), 'from': fr, 'to': to,
                 'type': typ, 'perm': bool(b.get('perm'))})
    return recs, True


def op_delete(recs, b):
    code, date = str(b.get('code', '')).strip(), b.get('date')
    recs[:] = [r for r in recs if not (r['code'] == code and r['date'] == date)]
    return recs, True


OPS = {'/api/records': op_records, '/api/save': op_save, '/api/delete': op_delete}


def run(op, body):
    with LOCK:
        wb = open_wb()
        recs = load_all(wb)
        recs, changed = op(recs, body)
        recs = save_all(wb, recs) if changed else sorted((enrich(r) for r in recs),
                                                         key=lambda r: (r['code'], r['date']))
        return {'records': recs}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=BASE, **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def reply(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_api(self, body):
        op = OPS.get(self.path.split('?')[0])
        if not op:
            return self.reply({'error': 'Not found'}, 404)
        try:
            self.reply(run(op, body))
        except PermissionError:
            self.reply({'error': 'Attendance.xlsx is open in Excel. Close it and try again.'}, 500)
        except (ValueError, KeyError) as e:
            self.reply({'error': str(e)}, 400)
        except Exception as e:  # noqa
            self.reply({'error': 'Server error: %s' % e}, 500)

    def do_GET(self):
        if self.path.startswith('/api/'):
            return self.handle_api({})
        if self.path.split('?')[0].lower() in ('/attendance.xlsx', '/server.py'):
            return self.send_error(403)
        super().do_GET()

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        try:
            body = json.loads(self.rfile.read(n) or b'{}')
        except ValueError:
            return self.reply({'error': 'Bad request'}, 400)
        self.handle_api(body)


if __name__ == '__main__':
    open_wb()
    url = 'http://127.0.0.1:%d/' % PORT
    print('Attendance Tracker running at', url)
    print('Database file:', DB)
    print('Keep this window open while you use the site. Press Ctrl+C to stop.')
    threading.Timer(1, lambda: webbrowser.open(url)).start()
    try:
        srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    except OSError:
        print('\nPort %d is already in use. An OLD copy of the server is still running.' % PORT)
        print('Close the other black window (or restart the PC), then start again.')
        input('Press Enter to close...')
        raise SystemExit(1)
    srv.serve_forever()
