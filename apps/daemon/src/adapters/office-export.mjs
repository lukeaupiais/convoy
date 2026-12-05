import { strToU8, zipSync } from 'fflate';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

const parse = (markdown) => fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
const plain = (node) => (node.value ?? '') + (node.children ?? []).map(plain).join('');

/** Word: Markdown headings, paragraphs, lists, tables, quotes and code become a .docx. */
export async function markdownToDocx(markdown) {
  const docx = await import('docx');
  const { Document, Packer, Paragraph, TextRun, ExternalHyperlink, Table, TableRow, TableCell, HeadingLevel, WidthType } = docx;
  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  const inline = (nodes, style = {}) =>
    nodes.flatMap((node) => {
      if (node.type === 'text') return [new TextRun({ text: node.value, ...style })];
      if (node.type === 'inlineCode') return [new TextRun({ text: node.value, font: 'Consolas', ...style })];
      if (node.type === 'break') return [new TextRun({ break: 1 })];
      if (node.type === 'strong') return inline(node.children, { ...style, bold: true });
      if (node.type === 'emphasis') return inline(node.children, { ...style, italics: true });
      if (node.type === 'delete') return inline(node.children, { ...style, strike: true });
      if (node.type === 'link')
        return [new ExternalHyperlink({ link: node.url, children: inline(node.children, { ...style, style: 'Hyperlink' }) })];
      return node.children ? inline(node.children, style) : node.value ? [new TextRun({ text: node.value, ...style })] : [];
    });
  const blocks = (nodes, depth = 0) =>
    nodes.flatMap((node) => {
      if (node.type === 'heading') return [new Paragraph({ heading: headings[node.depth - 1], children: inline(node.children) })];
      if (node.type === 'paragraph') return [new Paragraph({ children: inline(node.children), indent: depth ? { left: 360 * depth } : undefined })];
      if (node.type === 'list')
        return node.children.flatMap((item, index) => {
          const [first, ...rest] = item.children;
          const marker = node.ordered ? `${(node.start ?? 1) + index}. ` : item.checked != null ? (item.checked ? '☑ ' : '☐ ') : '• ';
          return [
            new Paragraph({
              indent: { left: 360 * (depth + 1), hanging: 260 },
              children: [new TextRun(marker), ...(first?.type === 'paragraph' ? inline(first.children) : [])],
            }),
            ...blocks(first?.type === 'paragraph' ? rest : item.children, depth + 1),
          ];
        });
      if (node.type === 'code')
        return node.value.split('\n').map((line) => new Paragraph({ shading: { fill: 'F2F2F2' }, children: [new TextRun({ text: line, font: 'Consolas', size: 19 })] }));
      if (node.type === 'blockquote')
        return node.children.flatMap((child) =>
          child.type === 'paragraph' ? [new Paragraph({ indent: { left: 540 }, children: inline(child.children, { italics: true }) })] : blocks([child], depth + 1),
        );
      if (node.type === 'table')
        return [
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: node.children.map(
              (row, index) =>
                new TableRow({
                  tableHeader: index === 0,
                  children: row.children.map(
                    (cell) => new TableCell({ children: [new Paragraph({ children: inline(cell.children, index === 0 ? { bold: true } : {}) })] }),
                  ),
                }),
            ),
          }),
          new Paragraph(''),
        ];
      if (node.type === 'thematicBreak') return [new Paragraph({ border: { bottom: { style: 'single', size: 6, color: 'AAAAAA', space: 1 } } })];
      if (node.type === 'html') return [new Paragraph(node.value)];
      return [];
    });
  const document = new Document({ styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } }, sections: [{ children: blocks(parse(markdown).children) }] });
  return Packer.toBuffer(document);
}

/**
 * Slides are Markdown separated by `---` lines. A slide's first heading is its title;
 * paragraphs and lists are its body, a table becomes a table, and lines after `Notes:` are speaker notes.
 */
export function splitSlides(markdown) {
  return markdown
    .split(/^\s*---\s*$/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [body, notes] = part.split(/^Notes:\s*/m);
      const tree = parse(body);
      const titleIndex = tree.children.findIndex((node) => node.type === 'heading');
      return {
        title: titleIndex >= 0 ? plain(tree.children[titleIndex]) : '',
        body: tree.children.filter((_, index) => index !== titleIndex),
        notes: notes?.trim() ?? '',
      };
    });
}

export async function markdownToPptx(markdown, title) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const deck = new PptxGenJS();
  deck.layout = 'LAYOUT_WIDE';
  deck.title = title;
  const slides = splitSlides(markdown);
  slides.forEach(({ title: heading, body, notes }, index) => {
    const slide = deck.addSlide();
    const cover = index === 0 && !body.some((node) => node.type !== 'paragraph');
    slide.addText(heading, cover ? { x: 0.8, y: 2.6, w: 11.7, h: 1.2, fontSize: 40, bold: true } : { x: 0.6, y: 0.4, w: 12.1, h: 0.9, fontSize: 30, bold: true });
    let y = cover ? 3.9 : 1.5;
    const text = [];
    const flush = () => {
      if (!text.length) return;
      slide.addText(text.splice(0), { x: 0.6, y, w: 12.1, h: 7 - y, fontSize: cover ? 22 : 20, valign: 'top', color: cover ? '55656E' : '1D2A33' });
    };
    const list = (node, level) =>
      node.children.forEach((item) => {
        for (const child of item.children)
          if (child.type === 'list') list(child, level + 1);
          else text.push({ text: plain(child), options: { bullet: node.ordered ? { type: 'number' } : true, indentLevel: level, breakLine: true } });
      });
    for (const node of body) {
      if (node.type === 'list') list(node, 0);
      else if (node.type === 'table') {
        flush();
        const rows = node.children.map((row, rowIndex) => row.children.map((cell) => ({ text: plain(cell), options: { bold: rowIndex === 0 } })));
        slide.addTable(rows, { x: 0.6, y, w: 12.1, fontSize: 16, border: { type: 'solid', pt: 1, color: 'BBBBBB' } });
        y += 0.45 * rows.length + 0.3;
      } else if (node.type === 'code') text.push({ text: node.value, options: { fontFace: 'Consolas', fontSize: 14, breakLine: true } });
      else text.push({ text: plain(node), options: { breakLine: true } });
    }
    flush();
    if (notes) slide.addNotes(notes);
  });
  return Buffer.from(await deck.write({ outputType: 'nodebuffer' }));
}

/** Parse CSV into rows, with quoted cells. */
export function parseCsv(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') (cell += '"'), index++;
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === ',') rows.at(-1).push(cell), (cell = '');
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      rows.at(-1).push(cell), (cell = ''), rows.push([]);
    } else cell += char;
  }
  rows.at(-1).push(cell);
  return rows.filter((row) => row.length > 1 || row[0] !== '');
}

/** Sheets are CSV; `# Sheet: Name` lines start each sheet when there is more than one. */
export function splitSheets(content) {
  const parts = content.split(/^# Sheet:[ \t]*/m);
  const sheets = parts[0].trim() ? [{ name: 'Sheet1', rows: parseCsv(parts[0]) }] : [];
  for (const part of parts.slice(1)) {
    const newline = part.includes('\n') ? part.indexOf('\n') : part.length;
    let name = part.slice(0, newline).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || `Sheet${sheets.length + 1}`;
    if (sheets.some((sheet) => sheet.name.toLowerCase() === name.toLowerCase())) name = `${name} ${sheets.length + 1}`;
    sheets.push({ name, rows: parseCsv(part.slice(newline + 1)) });
  }
  return sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }];
}

const escape = (value) => value.replace(/[<>&"]/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[char]);
const column = (index) => (index >= 26 ? column(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));
const NUMBER = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;

/** Excel: numbers stay numbers, `=` cells become formulas, the first row is bold. */
export function csvToXlsx(content) {
  const sheets = splitSheets(content);
  const files = {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, i) => `<sheet name="${escape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" numFmtId="9" applyNumberFormat="1"/><xf xfId="0" numFmtId="10" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  sheets.forEach((sheet, i) => {
    const widths = [];
    const rows = sheet.rows.map((row, r) =>
      `<row r="${r + 1}">${row
        .map((raw, c) => {
          const value = raw.trim();
          widths[c] = Math.max(widths[c] ?? 8, Math.min(value.length + 2, 60));
          const ref = `${column(c)}${r + 1}`;
          const style = r === 0 ? ' s="1"' : '';
          if (!value) return '';
          if (value.startsWith('=') && value.length > 1) return `<c r="${ref}"${style}><f>${escape(value.slice(1))}</f></c>`;
          if (r > 0 && value.endsWith('%') && NUMBER.test(value.slice(0, -1))) {
            const number = Number(value.slice(0, -1).replace(/,/g, ''));
            return `<c r="${ref}" s="${value.includes('.') ? 3 : 2}"><v>${number / 100}</v></c>`;
          }
          if (NUMBER.test(value)) return `<c r="${ref}"${style}><v>${value.replace(/,/g, '')}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${escape(raw)}</t></is></c>`;
        })
        .join('')}</row>`,
    );
    files[`xl/worksheets/sheet${i + 1}.xml`] =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sheet.rows.length ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' : ''}${widths.length ? `<cols>${widths.map((width, c) => `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${rows.join('')}</sheetData></worksheet>`;
  });
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)]))));
}

export const officeExports = {
  word: { extension: 'docx', make: (content) => markdownToDocx(content) },
  slides: { extension: 'pptx', make: (content, title) => markdownToPptx(content, title) },
  sheet: { extension: 'xlsx', make: async (content) => csvToXlsx(content) },
};
