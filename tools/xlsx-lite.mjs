import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

export function colToIndex(col) {
  let n = 0;
  for (const ch of String(col).toUpperCase()) {
    if (ch < 'A' || ch > 'Z') throw new Error(`invalid column: ${col}`);
    n = n * 26 + ch.charCodeAt(0) - 64;
  }
  return n;
}

export function indexToCol(index) {
  let n = Number(index);
  if (!Number.isInteger(n) || n < 1) throw new Error(`invalid column index: ${index}`);
  let out = '';
  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

export function addr(col, row) {
  const c = typeof col === 'number' ? indexToCol(col) : String(col).toUpperCase();
  return `${c}${row}`;
}

export function readWorkbook(filePath) {
  const zipEntries = readZip(filePath);
  const getText = (name) => {
    const data = zipEntries.get(normZipPath(name));
    return data ? data.toString('utf8') : '';
  };

  const workbookXml = getText('xl/workbook.xml');
  if (!workbookXml) throw new Error('missing xl/workbook.xml');
  const workbookRels = parseRelationships(getText('xl/_rels/workbook.xml.rels'));
  const sharedStrings = parseSharedStrings(getText('xl/sharedStrings.xml'));
  const sheets = new Map();
  const sheetNames = [];

  for (const sheet of parseWorkbookSheets(workbookXml)) {
    const target = workbookRels.get(sheet.rid);
    if (!target) throw new Error(`missing workbook relationship for ${sheet.name} (${sheet.rid})`);
    const sheetPath = resolvePartPath('xl/workbook.xml', target);
    const xml = getText(sheetPath);
    if (!xml) throw new Error(`missing worksheet XML for ${sheet.name}: ${sheetPath}`);
    const relPath = relsPathFor(sheetPath);
    const rels = parseRelationships(getText(relPath));
    const parsed = parseWorksheet(xml, sharedStrings, rels);
    sheets.set(sheet.name, parsed);
    sheetNames.push(sheet.name);
  }

  return {
    sheetNames,
    sheet(name) {
      const sheet = sheets.get(name);
      if (!sheet) throw new Error(`unknown sheet: ${name}`);
      return sheet;
    },
  };
}

function readZip(filePath) {
  const buf = fs.readFileSync(filePath);
  const eocdAt = findEocd(buf);
  const entryCount = buf.readUInt16LE(eocdAt + 10);
  const centralSize = buf.readUInt32LE(eocdAt + 12);
  let offset = buf.readUInt32LE(eocdAt + 16);
  const end = offset + centralSize;
  const entries = new Map();

  for (let i = 0; i < entryCount; i += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== SIG_CENTRAL) {
      throw new Error(`invalid ZIP central directory at offset ${offset}`);
    }
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    entries.set(normZipPath(name), readLocalEntry(buf, name, method, compressedSize, uncompressedSize, localOffset));
    offset += 46 + nameLen + extraLen + commentLen;
  }

  if (offset !== end) throw new Error('ZIP central directory length mismatch');
  return entries;
}

function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let offset = buf.length - 22; offset >= min; offset -= 1) {
    if (buf.readUInt32LE(offset) === SIG_EOCD) return offset;
  }
  throw new Error('not an .xlsx ZIP file: missing end-of-central-directory record');
}

function readLocalEntry(buf, name, method, compressedSize, uncompressedSize, offset) {
  if (offset + 30 > buf.length || buf.readUInt32LE(offset) !== SIG_LOCAL) {
    throw new Error(`invalid ZIP local header for ${name}`);
  }
  const nameLen = buf.readUInt16LE(offset + 26);
  const extraLen = buf.readUInt16LE(offset + 28);
  const dataAt = offset + 30 + nameLen + extraLen;
  const compressed = buf.subarray(dataAt, dataAt + compressedSize);

  if (method === 0) {
    if (compressed.length !== uncompressedSize) throw new Error(`stored ZIP entry has wrong size: ${name}`);
    return Buffer.from(compressed);
  }
  if (method === 8) {
    const data = zlib.inflateRawSync(compressed);
    if (data.length !== uncompressedSize) throw new Error(`inflated ZIP entry has wrong size: ${name}`);
    return data;
  }
  throw new Error(`unsupported ZIP compression method ${method} for ${name}`);
}

function parseWorkbookSheets(xml) {
  const out = [];
  const re = /<sheet\b([^>]*)\/?>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (attrs.name && attrs['r:id']) out.push({ name: xmlDecode(attrs.name), rid: attrs['r:id'] });
  }
  return out;
}

function parseRelationships(xml) {
  const rels = new Map();
  const re = /<Relationship\b([^>]*)\/?>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = parseAttrs(m[1]);
    if (attrs.Id && attrs.Target) rels.set(attrs.Id, xmlDecode(attrs.Target));
  }
  return rels;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const strings = [];
  const re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) strings.push(textRuns(m[1]));
  return strings;
}

function parseWorksheet(xml, sharedStrings, rels) {
  const cells = new Map();
  const hyperlinks = new Map();
  const merges = [];
  const sheetData = firstMatch(xml, /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/) ?? '';
  const cellRe = /<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let m;

  while ((m = cellRe.exec(sheetData))) {
    const attrs = parseAttrs(m[1] ?? m[2] ?? '');
    if (!attrs.r) continue;
    const body = m[3] ?? '';
    const f = decodeOptional(firstMatch(body, /<f\b[^>]*>([\s\S]*?)<\/f>/));
    const vRaw = firstMatch(body, /<v\b[^>]*>([\s\S]*?)<\/v>/);
    const t = attrs.t;
    const v = parseCellValue(t, vRaw, body, sharedStrings);
    cells.set(attrs.r.toUpperCase(), { v, t, f });
  }

  const hyperlinksXml = firstMatch(xml, /<hyperlinks\b[^>]*>([\s\S]*?)<\/hyperlinks>/) ?? '';
  const hyperlinkRe = /<hyperlink\b([^>]*)\/?>/g;
  while ((m = hyperlinkRe.exec(hyperlinksXml))) {
    const attrs = parseAttrs(m[1]);
    const ref = attrs.ref?.toUpperCase();
    const target = attrs['r:id'] ? rels.get(attrs['r:id']) : attrs.location;
    if (ref && target) hyperlinks.set(ref, xmlDecode(target));
  }

  const mergeRe = /<mergeCell\b([^>]*)\/?>/g;
  while ((m = mergeRe.exec(xml))) {
    const ref = parseAttrs(m[1]).ref;
    if (ref) merges.push(ref);
  }

  const sheet = {
    merges,
    cell(ref) {
      return cells.get(String(ref).toUpperCase());
    },
    value(ref) {
      const cell = cells.get(String(ref).toUpperCase());
      return cell && cell.v !== undefined ? cell.v : null;
    },
    formula(ref) {
      return cells.get(String(ref).toUpperCase())?.f;
    },
    hyperlink(ref) {
      return hyperlinks.get(String(ref).toUpperCase());
    },
    range(ref) {
      const [start, end] = String(ref).toUpperCase().split(':');
      const a = splitAddr(start);
      const b = splitAddr(end);
      const rows = [];
      for (let r = a.row; r <= b.row; r += 1) {
        const row = [];
        for (let c = a.col; c <= b.col; c += 1) row.push(sheet.value(addr(c, r)));
        rows.push(row);
      }
      return rows;
    },
  };
  return sheet;
}

function parseCellValue(type, raw, body, sharedStrings) {
  if (type === 'inlineStr') return textRuns(firstMatch(body, /<is\b[^>]*>([\s\S]*?)<\/is>/) ?? '');
  if (raw === undefined) return null;
  const text = xmlDecode(raw);
  if (type === 's') return sharedStrings[Number(text)] ?? '';
  if (type === 'b') return text === '1';
  if (type === 'e' || type === 'str') return text;
  const n = Number(text);
  return Number.isNaN(n) ? text : n;
}

function textRuns(xml) {
  let out = '';
  const re = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(xml))) out += xmlDecode(m[1]);
  return out;
}

function parseAttrs(text) {
  const attrs = {};
  const re = /([A-Za-z_:][\w:.-]*)="([^"]*)"/g;
  let m;
  while ((m = re.exec(text))) attrs[m[1]] = xmlDecode(m[2]);
  return attrs;
}

function firstMatch(text, re) {
  return re.exec(text)?.[1];
}

function decodeOptional(text) {
  return text === undefined ? undefined : xmlDecode(text);
}

function xmlDecode(text) {
  return String(text)
    .replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|amp|lt|gt|quot|apos);/g, (m, dec, hex) => {
      if (dec) return String.fromCodePoint(Number(dec));
      if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
      return { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" }[m] ?? m;
    });
}

function splitAddr(cellRef) {
  const m = /^([A-Z]+)(\d+)$/.exec(cellRef);
  if (!m) throw new Error(`invalid cell address: ${cellRef}`);
  return { col: colToIndex(m[1]), row: Number(m[2]) };
}

function resolvePartPath(basePart, target) {
  if (target.startsWith('/')) return normZipPath(target.slice(1));
  return normZipPath(path.posix.normalize(path.posix.join(path.posix.dirname(basePart), target)));
}

function relsPathFor(partPath) {
  const dir = path.posix.dirname(partPath);
  const base = path.posix.basename(partPath);
  return normZipPath(path.posix.join(dir, '_rels', `${base}.rels`));
}

function normZipPath(p) {
  return p.replaceAll('\\', '/').replace(/^\/+/, '');
}
