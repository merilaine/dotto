// Writes a Word document from what src/pdf/layout.ts found out.
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { Bytes } from '../types.ts';
import type { Edges, Image, Repeated, Run, Table, Text, Understood } from './layout.ts';

// Notes that the document needs something from outside, and gives it a name.
type Relate = (type: string, target: string | NonNullable<Image['image']>, outside?: boolean) => string;

const SIGNS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const safe = (s: string) => s.replace(/[&<>"]/g, (c) => SIGNS[c]);
const tw = (points: number) => Math.round(points * 20); // Word counts in twentieths of a point
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// White letters stood on a coloured box, which is not there any more.
function ink(colour = '#000000') {
  const n = parseInt(colour.slice(1), 16);
  const light = 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255);
  return !n || light > 215 ? '' : `<w:color w:val="${colour.slice(1).toUpperCase()}"/>`;
}

function look(r: Run) {
  const size = Math.max(2, Math.round((r.up ? r.size * 1.5 : r.size) * 2));
  return `<w:rPr><w:rFonts w:ascii="${r.font}" w:hAnsi="${r.font}" w:cs="${r.font}"/>${r.bold ? '<w:b/>' : '<w:b w:val="0"/>'}${r.italic ? '<w:i/>' : ''}${r.link ? '<w:color w:val="0563C1"/>' : ink(r.colour)}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${r.link ? '<w:u w:val="single"/>' : ''}${r.up ? '<w:vertAlign w:val="superscript"/>' : ''}${r.rtl ? '<w:rtl/>' : ''}</w:rPr>`;
}

const write = (r: Run) => (r.tab ? `<w:r>${look(r)}<w:tab/></w:r>` : `<w:r>${look(r)}<w:t xml:space="preserve">${safe(r.text)}</w:t></w:r>`);

function makeRuns(runs: Run[], relate: Relate) {
  // Neighbours that look the same become one piece, which is easier to edit.
  const joined: Run[] = [];
  for (const r of runs) {
    const last = joined.at(-1);
    if (last && !last.tab && !r.tab && last.link === r.link && look(last) === look(r)) last.text += r.text;
    else joined.push({ ...r });
  }
  return joined.map((r) => (r.link && !r.tab ? `<w:hyperlink r:id="${relate('hyperlink', r.link, true)}">${write(r)}</w:hyperlink>` : write(r))).join('');
}

function paragraph(b: Text, relate: Relate, { tight = false } = {}) {
  const { offset = 0, hang = 0 } = b;
  const props: string[] = [];
  if (b.level) props.push(`<w:pStyle w:val="Heading${b.level}"/>`);
  if (b.level) props.push('<w:keepNext/>');
  if (b.fresh) props.push('<w:pageBreakBefore/>');
  if (b.bullet) props.push('<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
  if (b.tabs.length) props.push(`<w:tabs>${b.tabs.map((t) => `<w:tab w:val="${t.right ? 'right' : 'left'}" w:pos="${tw(Math.max(1, t.at))}"/>`).join('')}</w:tabs>`);
  if (b.runs.some((r) => r.rtl)) props.push('<w:bidi/>');
  props.push(`<w:spacing w:before="${tw(Math.min(b.before, tight ? 6 : 72))}" w:after="0" w:line="${tw(b.size * Math.min(2, Math.max(1, b.line)))}" w:lineRule="atLeast"/>`);
  if (b.bullet) props.push(`<w:ind w:left="${tw(b.indent)}" w:hanging="${tw(hang)}"/>`);
  else if (b.indent || offset) props.push(`<w:ind w:left="${tw(b.indent)}"${offset > 0 ? ` w:firstLine="${tw(offset)}"` : offset < 0 ? ` w:hanging="${tw(-offset)}"` : ''}/>`);
  if (b.align !== 'left') props.push(`<w:jc w:val="${b.align}"/>`);
  return `<w:p><w:pPr>${props.join('')}</w:pPr>${makeRuns(b.runs, relate)}</w:p>`;
}

let shapes = 0;
function picture(b: Image, relate: Relate, box: Edges, height: number) {
  if (!b.image) return '';
  // A picture may not be larger than the space between the edges.
  const k = Math.min(1, (box.x1 - box.x0) / (b.x1 - b.x0), height / (b.y1 - b.y0));
  const [cx, cy] = [(b.x1 - b.x0) * k, (b.y1 - b.y0) * k].map((n) => Math.round(n * 12700));
  const id = ++shapes;
  const place = (b.x0 + b.x1) / 2 - (box.x0 + box.x1) / 2;
  const jc = Math.abs(place) < 8 ? 'center' : b.x1 > box.x1 - 6 && b.x0 > box.x0 + 20 ? 'right' : 'left';
  return `<w:p><w:pPr>${b.fresh ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="${b.whole ? 0 : 120}" w:after="${b.whole ? 0 : 120}"/><w:jc w:val="${jc}"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Picture ${id}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${relate('image', b.image)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function table(t: Table, relate: Relate, box: Edges) {
  const wide = (a: number, b: number) => tw(t.xs[b] - t.xs[a]);
  const edge = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((e) => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('');
  const rows = t.owner.map((cells, r) => {
    let out = '';
    for (let c = 0; c < cells.length; ) {
      const cell = cells[c];
      const first = cell.r === r;
      const props = `<w:tcW w:w="${wide(cell.c, cell.c + cell.w)}" w:type="dxa"/>${cell.w > 1 ? `<w:gridSpan w:val="${cell.w}"/>` : ''}${cell.h > 1 ? `<w:vMerge${first ? ' w:val="restart"' : ''}/>` : ''}`;
      out += `<w:tc><w:tcPr>${props}</w:tcPr>${first && cell.blocks?.length ? cell.blocks.map((b) => paragraph(b, relate, { tight: true })).join('') : '<w:p/>'}</w:tc>`;
      c += cell.w;
    }
    return `<w:tr><w:trPr><w:trHeight w:val="${tw(t.ys[r + 1] - t.ys[r])}" w:hRule="atLeast"/></w:trPr>${out}</w:tr>`;
  });
  const gap = `<w:p><w:pPr>${t.fresh ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>`;
  return `${gap}<w:tbl><w:tblPr><w:tblW w:w="${wide(0, t.xs.length - 1)}" w:type="dxa"/><w:tblInd w:w="${tw(t.x0 - box.x0) + 80}" w:type="dxa"/><w:tblBorders>${edge}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${t.xs.slice(1).map((_, i) => `<w:gridCol w:w="${wide(i, i + 1)}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>${gap.replace('<w:pageBreakBefore/>', '')}`;
}

// The header or footer. A number that follows the page becomes a real one.
function strip(kind: 'hdr' | 'ftr', lines: Repeated[], box: Edges) {
  const body = lines.map(({ line, counts }) => {
    const centre = Math.abs((line.x + line.end) / 2 - (box.x0 + box.x1) / 2) < 6;
    const right = !centre && box.x1 - line.end < 6 && line.x > box.x0 + 40;
    const tabs = line.parts.slice(1).map((p) => `<w:tab w:val="left" w:pos="${tw(Math.max(1, p.x - box.x0))}"/>`).join('');
    let seen = -1;
    const runs = line.parts.map((p, i) => (i ? '<w:r><w:tab/></w:r>' : '') + p.runs.map((r) => r.text.split(/(\d+)/).filter(Boolean).map((text) => {
      if (/^\d+$/.test(text) && ++seen === counts) return `<w:fldSimple w:instr=" PAGE "><w:r>${look(r)}<w:t>${text}</w:t></w:r></w:fldSimple>`;
      return write({ ...r, text });
    }).join('')).join('')).join('');
    return `<w:p><w:pPr>${tabs ? `<w:tabs>${tabs}</w:tabs>` : ''}${centre ? '<w:jc w:val="center"/>' : right ? '<w:jc w:val="right"/>' : ''}</w:pPr>${runs}</w:p>`;
  }).join('');
  return `${HEAD}<w:${kind} ${W}>${body}</w:${kind}>`;
}

export function makeWord(doc: Understood): Bytes {
  const files: Zippable = {};
  const relations: { id: string; type: string; to: string; outside: boolean }[] = [];
  const relate: Relate = (type, target, outside = false) => {
    let to: string;
    if (typeof target === 'string') to = target;
    else {
      to = `media/image${relations.length + 1}.${target.type}`;
      files[`word/${to}`] = [target.bytes, { level: 0 }];
    }
    const known = outside && relations.find((r) => r.to === to);
    if (known) return known.id;
    const id = `rId${relations.length + 1}`;
    relations.push({ id, type, to, outside });
    return id;
  };
  relate('styles', 'styles.xml');
  relate('numbering', 'numbering.xml');

  const { box, width, height, blocks } = doc;
  const texts = blocks.filter((b) => !(b.type === 'picture' && b.whole));
  const top = texts.length ? Math.min(96, Math.max(28, Math.min(...texts.map((b) => b.top)))) : 28;
  const bottom = texts.length ? Math.min(90, Math.max(28, height - Math.max(...texts.map((b) => b.bottom)))) : 28;
  const sides: [number, number] = [Math.max(20, box.x0), Math.max(20, width - box.x1)];
  const scans = blocks.length > 0 && blocks.every((b) => b.type === 'picture' && b.whole);
  const area = scans ? { x0: 0, x1: width } : box;
  const body = blocks.map((b) => (b.type === 'table' ? table(b, relate, box) : b.type === 'picture' ? picture(b, relate, area, scans ? height - 4 : height - top - bottom - 16) : paragraph(b, relate))).join('');

  let parts = '';
  for (const kind of ['header', 'footer'] as const) {
    const lines = doc[kind];
    if (!lines) continue;
    files[`word/${kind}1.xml`] = strToU8(strip(kind === 'header' ? 'hdr' : 'ftr', lines, box));
    parts += `<w:${kind}Reference w:type="default" r:id="${relate(kind, `${kind}1.xml`)}"/>`;
  }
  const at = { header: doc.header ? Math.max(14, doc.header[0].line.top) : 28, footer: doc.footer ? Math.max(14, height - doc.footer.at(-1)!.line.bottom) : 28 };
  const margins = scans ? 'w:top="0" w:right="0" w:bottom="0" w:left="0" w:header="0" w:footer="0" w:gutter="0"' : `w:top="${tw(top)}" w:right="${tw(sides[1] - 1)}" w:bottom="${tw(bottom - 4)}" w:left="${tw(sides[0])}" w:header="${tw(at.header)}" w:footer="${tw(at.footer)}" w:gutter="0"`;
  files['word/document.xml'] = strToU8(`${HEAD}<w:document ${W}><w:body>${body || '<w:p/>'}<w:sectPr>${parts}<w:pgSz w:w="${tw(width)}" w:h="${tw(height)}"${width > height ? ' w:orient="landscape"' : ''}/><w:pgMar ${margins}/></w:sectPr></w:body></w:document>`);
  const heading = (n: number) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`;
  files['word/styles.xml'] = strToU8(`${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="${Math.round(doc.body * 2)}"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[1, 2, 3].map(heading).join('')}</w:styles>`);
  files['word/numbering.xml'] = strToU8(`${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`);
  files['word/_rels/document.xml.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relations.map((r) => `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${safe(r.to)}"${r.outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`);
  files['_rels/.rels'] = strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`);
  const type = (name: string, kind: string) => `<Override PartName="/word/${name}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`;
  files['[Content_Types].xml'] = strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>${type('document', 'document.main')}${type('styles', 'styles')}${type('numbering', 'numbering')}${doc.header ? type('header1', 'header') : ''}${doc.footer ? type('footer1', 'footer') : ''}</Types>`);
  // Word expects the list of contents first.
  const { '[Content_Types].xml': first, ...rest } = files;
  return zipSync({ '[Content_Types].xml': first, ...rest });
}
