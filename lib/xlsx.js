/* ============================================================
   A small, dependency-free .xlsx writer.

   Enough of the Office Open XML format for well-formatted reports:
   named cell styles (fonts, fills, borders, number formats, wrap),
   frozen panes, auto-filters, merged cells, column widths, row
   heights and clickable hyperlinks. Strings are written inline, so
   there is no shared-string table to keep in step. The zip is built
   here too (deflate via the browser's CompressionStream when present,
   stored otherwise).
   ============================================================ */

const BRAND = 'FFEC612A';

/* ---------- styles ---------- */

const FONTS = [
  '<font><sz val="10"/><color rgb="FF14181D"/><name val="Calibri"/><family val="2"/></font>',          // 0 body
  '<font><b/><sz val="10"/><color rgb="FF14181D"/><name val="Calibri"/><family val="2"/></font>',      // 1 bold
  '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>',      // 2 bold white
  '<font><b/><sz val="16"/><color rgb="FF14181D"/><name val="Calibri"/><family val="2"/></font>',      // 3 title
  '<font><u/><sz val="10"/><color rgb="FF1A5FB4"/><name val="Calibri"/><family val="2"/></font>',      // 4 link
  '<font><sz val="11"/><color rgb="FFE8A317"/><name val="Segoe UI Symbol"/><family val="2"/></font>', // 5 stars
  '<font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font>',          // 6 muted
  '<font><b/><sz val="11"/><color rgb="FF14181D"/><name val="Calibri"/><family val="2"/></font>',      // 7 section
  '<font><b/><sz val="10"/><color rgb="FF2E7D46"/><name val="Calibri"/><family val="2"/></font>',      // 8 green bold
  '<font><b/><sz val="10"/><color rgb="FF9A6512"/><name val="Calibri"/><family val="2"/></font>',      // 9 amber bold
  '<font><b/><sz val="10"/><color rgb="FFB03A2E"/><name val="Calibri"/><family val="2"/></font>',      // 10 red bold
  '<font><i/><sz val="9"/><color rgb="FFEC612A"/><name val="Calibri"/><family val="2"/></font>'         // 11 signature
];

const solid = (rgb) => '<fill><patternFill patternType="solid"><fgColor rgb="' + rgb + '"/><bgColor indexed="64"/></patternFill></fill>';
const FILLS = [
  '<fill><patternFill patternType="none"/></fill>',
  '<fill><patternFill patternType="gray125"/></fill>',
  solid(BRAND),       // 2 header
  solid('FF14181D'),  // 3 dark band
  solid('FF2F5D9E'),  // 4 blue band
  solid('FF2E9E4F'),  // 5 green band
  solid('FFF3F4F6'),  // 6 label grey
  solid('FFE7F5EC'),  // 7 ok
  solid('FFFBF3E2'),  // 8 warn
  solid('FFFBEAE8'),  // 9 bad
  solid('FFFDF1EC'),  // 10 brand tint
  solid('FF7A4FB0')   // 11 purple band
];

const BORDERS = [
  '<border><left/><right/><top/><bottom/><diagonal/></border>',
  '<border><left style="thin"><color rgb="FFDADDE2"/></left><right style="thin"><color rgb="FFDADDE2"/></right>' +
    '<top style="thin"><color rgb="FFDADDE2"/></top><bottom style="thin"><color rgb="FFDADDE2"/></bottom><diagonal/></border>'
];

const NUMFMTS = { 164: '0.0%', 165: '0.0', 166: 'yyyy-mm-dd hh:mm' };

// name -> [fontId, fillId, borderId, numFmtId, alignment]
const top = (h, wrap) => '<alignment vertical="top"' + (h ? ' horizontal="' + h + '"' : '') + (wrap ? ' wrapText="1"' : '') + '/>';
const STYLE_DEFS = {
  default: [0, 0, 0, 0, ''],
  title: [3, 0, 0, 0, '<alignment vertical="center"/>'],
  subtitle: [6, 0, 0, 0, '<alignment vertical="center"/>'],
  section: [7, 0, 0, 0, '<alignment vertical="bottom"/>'],
  head: [2, 2, 1, 0, '<alignment vertical="center" horizontal="center" wrapText="1"/>'],
  headLeft: [2, 2, 1, 0, '<alignment vertical="center" horizontal="left" wrapText="1"/>'],
  bandDark: [2, 3, 1, 0, '<alignment vertical="center" horizontal="center"/>'],
  bandBlue: [2, 4, 1, 0, '<alignment vertical="center" horizontal="center"/>'],
  bandGreen: [2, 5, 1, 0, '<alignment vertical="center" horizontal="center"/>'],
  bandPurple: [2, 11, 1, 0, '<alignment vertical="center" horizontal="center"/>'],
  bandBrand: [2, 2, 1, 0, '<alignment vertical="center" horizontal="center"/>'],
  label: [1, 6, 1, 0, top('left', true)],
  text: [0, 0, 1, 0, top('left', false)],
  wrap: [0, 0, 1, 0, top('left', true)],
  center: [0, 0, 1, 0, top('center', false)],
  muted: [6, 0, 1, 0, top('left', false)],
  int: [0, 0, 1, 3, top('right', false)],
  dec1: [0, 0, 1, 165, top('right', false)],
  pct: [0, 0, 1, 164, top('right', false)],
  link: [4, 0, 1, 0, top('left', false)],
  linkWrap: [4, 0, 1, 0, top('left', true)],
  stars: [5, 0, 1, 0, top('left', false)],
  yes: [8, 0, 1, 0, top('center', false)],
  bold: [1, 0, 1, 0, top('left', false)],
  boldInt: [1, 0, 1, 3, top('right', false)],
  ok: [8, 7, 1, 0, top('center', false)],
  warn: [9, 8, 1, 0, top('center', false)],
  bad: [10, 9, 1, 0, top('center', false)],
  idle: [6, 6, 1, 0, top('center', false)],
  tint: [0, 10, 1, 0, top('left', true)],
  sig: [11, 0, 0, 0, '<alignment vertical="center"/>']
};
const STYLE_NAMES = Object.keys(STYLE_DEFS);
const STYLE_ID = Object.fromEntries(STYLE_NAMES.map((n, i) => [n, i]));

function stylesXml() {
  const xfs = STYLE_NAMES.map((n) => {
    const [f, fi, b, nf, al] = STYLE_DEFS[n];
    return '<xf numFmtId="' + nf + '" fontId="' + f + '" fillId="' + fi + '" borderId="' + b + '" xfId="0"' +
      (nf ? ' applyNumberFormat="1"' : '') + ' applyFont="1"' + (fi ? ' applyFill="1"' : '') +
      (b ? ' applyBorder="1"' : '') + (al ? ' applyAlignment="1">' + al + '</xf>' : '/>');
  });
  const nf = Object.entries(NUMFMTS).map(([id, code]) => '<numFmt numFmtId="' + id + '" formatCode="' + xmlAttr(code) + '"/>');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="' + nf.length + '">' + nf.join('') + '</numFmts>' +
    '<fonts count="' + FONTS.length + '">' + FONTS.join('') + '</fonts>' +
    '<fills count="' + FILLS.length + '">' + FILLS.join('') + '</fills>' +
    '<borders count="' + BORDERS.length + '">' + BORDERS.join('') + '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';
}

/* ---------- xml helpers ---------- */

// Characters XML 1.0 forbids (control codes, lone surrogates) are dropped —
// one stray byte in a review would otherwise make Excel refuse the file.
function cleanXml(s) {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '$1');
}
function xmlText(s) {
  return cleanXml(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function xmlAttr(s) {
  return xmlText(s).replace(/"/g, '&quot;').replace(/\r?\n/g, '&#10;');
}

export function colName(i) { // 0 -> A
  let s = '';
  i += 1;
  while (i > 0) {
    const m = (i - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

export function sheetSafeName(name, taken) {
  let base = String(name || 'Sheet').replace(/[\[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet';
  let n = base;
  let k = 2;
  while (taken.has(n.toLowerCase())) { n = base.slice(0, 28) + ' ' + k++; }
  taken.add(n.toLowerCase());
  return n;
}

const MAX_CELL = 32767;

/* ---------- worksheet ---------- */

class Sheet {
  constructor(name) {
    this.name = name;
    this.rows = [];        // { cells: [], height }
    this.cols = [];        // widths in characters
    this.merges = [];
    this.links = [];       // { ref, url, tip }
    this.freeze = null;    // { row, col }  — rows/cols ABOVE/LEFT of this stay put
    this.filter = null;    // 'A2:W100'
    this.tab = null;
    this.landscape = true;
  }

  setCols(widths) { this.cols = widths.slice(); return this; }

  /* cells: array of values or { v, s, link, tip }. Returns the row index (0-based). */
  addRow(cells, opts) {
    this.rows.push({ cells: cells || [], height: opts && opts.height ? opts.height : null });
    return this.rows.length - 1;
  }

  blank(n) { for (let i = 0; i < (n || 1); i++) this.addRow([]); }

  merge(r1, c1, r2, c2) { this.merges.push(colName(c1) + (r1 + 1) + ':' + colName(c2) + (r2 + 1)); }

  // Wrapped-text rows are sized from their content so long reviews read
  // well in Excel, Numbers, LibreOffice and Google Sheets alike.
  autoHeights(fromRow, wrapCols, lineHeight) {
    const lh = lineHeight || 13;
    for (let r = fromRow; r < this.rows.length; r++) {
      const row = this.rows[r];
      if (row.height) continue;
      let lines = 1;
      for (const c of wrapCols) {
        const cell = row.cells[c];
        const v = cell && typeof cell === 'object' ? cell.v : cell;
        if (v === null || v === undefined || v === '') continue;
        const width = Math.max(8, (this.cols[c] || 10) * 1.2);
        let n = 0;
        String(v).split('\n').forEach((part) => { n += Math.max(1, Math.ceil(part.length / width)); });
        lines = Math.max(lines, n);
      }
      if (lines > 1) row.height = Math.min(409, Math.ceil(lines * lh + 4));
    }
  }

  xml() {
    const out = [];
    out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">');
    out.push('<sheetPr>' + (this.tab ? '<tabColor rgb="' + this.tab + '"/>' : '') +
      (this.filter ? '<pageSetUpPr fitToPage="1"/>' : '') + '</sheetPr>');

    let view = '<sheetViews><sheetView workbookViewId="0" zoomScale="100"' + (this.isFirst ? ' tabSelected="1"' : '') + '>';
    if (this.freeze && (this.freeze.row || this.freeze.col)) {
      const ref = colName(this.freeze.col || 0) + ((this.freeze.row || 0) + 1);
      const pane = this.freeze.row && this.freeze.col ? 'bottomRight' : (this.freeze.row ? 'bottomLeft' : 'topRight');
      view += '<pane' + (this.freeze.col ? ' xSplit="' + this.freeze.col + '"' : '') +
        (this.freeze.row ? ' ySplit="' + this.freeze.row + '"' : '') +
        ' topLeftCell="' + ref + '" activePane="' + pane + '" state="frozen"/>' +
        '<selection pane="' + pane + '" activeCell="' + ref + '" sqref="' + ref + '"/>';
    }
    out.push(view + '</sheetView></sheetViews>');
    out.push('<sheetFormatPr defaultRowHeight="15"/>');

    if (this.cols.length) {
      out.push('<cols>' + this.cols.map((w, i) =>
        '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (w || 10) + '" customWidth="1"/>').join('') + '</cols>');
    }

    out.push('<sheetData>');
    this.rows.forEach((row, r) => {
      const rn = r + 1;
      const attrs = ' r="' + rn + '"' + (row.height ? ' ht="' + row.height + '" customHeight="1"' : '');
      if (!row.cells.length) { out.push('<row' + attrs + '/>'); return; }
      const cells = [];
      row.cells.forEach((cell, c) => {
        if (cell === undefined) return;
        const obj = cell !== null && typeof cell === 'object' ? cell : { v: cell };
        const ref = colName(c) + rn;
        const s = STYLE_ID[obj.s || 'text'] !== undefined ? STYLE_ID[obj.s || 'text'] : 0;
        let v = obj.v;
        if (obj.link) this.links.push({ ref, url: obj.link, tip: obj.tip || '' });
        if (v === null || v === undefined || v === '') {
          cells.push('<c r="' + ref + '" s="' + s + '"/>');
        } else if (typeof v === 'number' && isFinite(v)) {
          cells.push('<c r="' + ref + '" s="' + s + '"><v>' + v + '</v></c>');
        } else if (typeof v === 'boolean') {
          cells.push('<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t>' + (v ? 'Yes' : 'No') + '</t></is></c>');
        } else {
          let str = String(v);
          if (str.length > MAX_CELL) str = str.slice(0, MAX_CELL - 20) + ' …[cut at Excel limit]';
          cells.push('<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + xmlText(str) + '</t></is></c>');
        }
      });
      out.push('<row' + attrs + '>' + cells.join('') + '</row>');
    });
    out.push('</sheetData>');

    if (this.filter) out.push('<autoFilter ref="' + this.filter + '"/>');
    if (this.merges.length) {
      out.push('<mergeCells count="' + this.merges.length + '">' +
        this.merges.map((m) => '<mergeCell ref="' + m + '"/>').join('') + '</mergeCells>');
    }
    if (this.links.length) {
      out.push('<hyperlinks>' + this.links.map((l, i) =>
        '<hyperlink ref="' + l.ref + '" r:id="rIdL' + (i + 1) + '"' + (l.tip ? ' tooltip="' + xmlAttr(l.tip) + '"' : '') + '/>').join('') +
        '</hyperlinks>');
    }
    out.push('<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>');
    out.push('<pageSetup orientation="' + (this.landscape ? 'landscape' : 'portrait') + '" fitToWidth="1" fitToHeight="0"/>');
    out.push('</worksheet>');
    return out.join('');
  }

  relsXml() {
    if (!this.links.length) return null;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      this.links.map((l, i) =>
        '<Relationship Id="rIdL' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" ' +
        'Target="' + xmlAttr(l.url) + '" TargetMode="External"/>').join('') +
      '</Relationships>';
  }
}

/* ---------- workbook ---------- */

export class Workbook {
  constructor(props) {
    this.sheets = [];
    this.names = new Set();
    this.props = props || {};
  }

  addSheet(name) {
    const s = new Sheet(sheetSafeName(name, this.names));
    if (!this.sheets.length) s.isFirst = true;
    this.sheets.push(s);
    return s;
  }

  files() {
    const sheets = this.sheets;
    const files = [];
    sheets.forEach((s) => { s.links = []; });
    const sheetXml = sheets.map((s) => s.xml()); // fills s.links
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

    files.push(['[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>']);

    files.push(['_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>']);

    files.push(['docProps/core.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
      'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      '<dc:title>' + xmlText(this.props.title || '') + '</dc:title>' +
      '<dc:creator>' + xmlText(this.props.author || 'Google Review Scraper') + '</dc:creator>' +
      '<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created>' +
      '<dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified>' +
      '</cp:coreProperties>']);

    files.push(['docProps/app.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Google Review Scraper</Application></Properties>']);

    files.push(['xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000" activeTab="0"/></bookViews>' +
      '<sheets>' + sheets.map((s, i) => '<sheet name="' + xmlAttr(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' +
      (sheets.some((s) => s.filter) ? '<definedNames>' + sheets.map((s, i) => s.filter
        ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlText(s.name.replace(/'/g, "''")) + '\'!' +
          s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2') + '</definedName>' : '').join('') + '</definedNames>' : '') +
      '</workbook>']);

    files.push(['xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
      '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>']);

    files.push(['xl/styles.xml', stylesXml()]);
    sheets.forEach((s, i) => {
      files.push(['xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml[i]]);
      const rels = s.relsXml();
      if (rels) files.push(['xl/worksheets/_rels/sheet' + (i + 1) + '.xml.rels', rels]);
    });
    return files;
  }

  async toBytes() {
    return zip(this.files());
  }
}

/* ---------- zip ---------- */

let CRC_TABLE = null;
function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(cs);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    return null;
  }
}

async function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

  for (const [name, content] of files) {
    const nameBytes = enc.encode(name);
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const crc = crc32(data);
    const packed = await deflate(data);
    const method = packed ? 8 : 0;
    const body = packed || data;

    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);
    head.setUint16(8, method, true);
    head.setUint16(10, dosTime, true);
    head.setUint16(12, dosDate, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, body.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, nameBytes.length, true);
    head.setUint16(28, 0, true);
    parts.push(new Uint8Array(head.buffer), nameBytes, body);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, method, true);
    cd.setUint16(12, dosTime, true);
    cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, body.length, true);
    cd.setUint32(24, data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);

    offset += 30 + nameBytes.length + body.length;
  }

  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);

  const all = parts.concat(central, [new Uint8Array(end.buffer)]);
  const total = all.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of all) { out.set(p, pos); pos += p.length; }
  return out;
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
