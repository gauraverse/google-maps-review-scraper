import sys, os, shutil, tempfile, openpyxl
tmp = tempfile.mkdtemp()
d = sys.argv[1]
ok = True
def need(c, m):
    global ok
    if not c:
        ok = False; print('  xlsx FAIL', m)
books = {}
for f in os.listdir(d):
    p = os.path.join(d, f)
    with open(p, 'rb') as fh:
        if fh.read(2) != b'PK': continue
    q = os.path.join(tmp, f + '.xlsx'); shutil.copy(p, q)
    wb = openpyxl.load_workbook(q)
    books[wb.sheetnames[0] + ':' + str(wb[wb.sheetnames[0]]['A1'].value)] = wb
print('  workbooks:', sorted(books))
a = books.get('Summary:Sunrise Dental')
need(a is not None, 'Sunrise Dental workbook present')
if a:
    need(a.sheetnames == ['Summary', 'Reviews', 'Photos'], 'sheets ' + str(a.sheetnames))
    ws = a['Reviews']
    heads = [c.value for c in ws[2]]
    need(ws.max_row == 59, 'reviews rows %d' % ws.max_row)
    need(ws.freeze_panes == 'D3' and ws.auto_filter.ref.startswith('A2:'), 'freeze/filter')
    col = {h: i + 1 for i, h in enumerate(heads)}
    r3 = {h: ws.cell(3, col[h]) for h in heads}
    need(r3['Reviewer'].value == 'Author A-0', 'first reviewer')
    need(r3['LG level'].value == 3 and r3['LG points'].value == 1000, 'level/points numeric')
    need(r3['Likes'].value == 3 and isinstance(r3['Likes'].value, int), 'likes numeric')
    need(r3['Owner reply'].value == 'Thanks from the owner for review 0.\n\nSupport Team,\nSunrise Dental Team' and r3['Owner reply'].alignment.wrap_text, 'reply with line breaks, wrapped')
    need(r3['Profile'].hyperlink and r3['Profile'].hyperlink.target.endswith('/contrib/500000'), 'profile hyperlink')
    need(r3['Photo links (all on Photos sheet)'].hyperlink is not None, 'photo hyperlink')
    need(r3['Stars'].value.startswith('★'), 'stars')
    ph = a['Photos']
    need(ph.max_row == 21 and ph['G2'].hyperlink.target.endswith('=s1600'), 'photos sheet %d' % ph.max_row)
    sm = a['Summary']
    vals = {sm.cell(r, 1).value: sm.cell(r, 2).value for r in range(1, sm.max_row + 1)}
    need(vals.get('Reviews captured') == 57 and vals.get('Owner replied to') == 15, 'summary figures')
    last = sm.cell(sm.max_row, 1)
    need('Gaurav' in str(last.value) and last.hyperlink.target == 'https://tools.gauraverse.com/', 'signature link')
b = [wb for k, wb in books.items() if k.startswith('Businesses:')]
need(len(b) >= 1, 'batch workbook present')
if b:
    ws = b[0]['Businesses']
    need(ws.max_row >= 4 + 6, 'batch rows %d' % ws.max_row)
print('  XLSX OK' if ok else '  XLSX FAILED')
