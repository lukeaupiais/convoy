import { unzipSync } from 'fflate';

/** Word, Excel and PowerPoint files, by extension, with the MIME type browsers send. */
export const officeTypes = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const UNPACKED_LIMIT = 64 * 1024 * 1024;
const TEXT_LIMIT = 60000;

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name) =>
    name[0] === '#'
      ? String.fromCodePoint(Number(name[1].toLowerCase() === 'x' ? `0${name.slice(1)}` : name.slice(1)))
      : (entities[name] ?? whole),
  );
/** The text runs of one XML fragment, such as a paragraph. */
const runs = (xml, tag) =>
  [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>|<w:tab/>|<w:br/>`, 'g'))]
    .map((match) => (match[0] === '<w:tab/>' ? '\t' : match[0] === '<w:br/>' ? '\n' : decode(match[1])))
    .join('');
const paragraphs = (xml, tag, runTag) =>
  [...xml.matchAll(new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`, 'g'))].map((match) => runs(match[0], runTag));
const byNumber = (a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]);

function word(files) {
  const body = files['word/document.xml'] ?? '';
  const out = [];
  // Tables become pipe rows; everything else is one paragraph per line.
  for (const block of body.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[\s>][\s\S]*?<\/w:p>/g)) {
    if (block[0].startsWith('<w:tbl>'))
      for (const row of block[0].matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g))
        out.push(
          `| ${[...row[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)]
            .map((cell) => paragraphs(cell[0], 'w:p', 'w:t').join(' ').trim())
            .join(' | ')} |`,
        );
    else out.push(runs(block[0], 'w:t'));
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n') };
}

function columnIndex(ref) {
  let index = 0;
  for (const letter of ref.replace(/\d+$/, '')) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}
function excel(files) {
  const shared = paragraphs(files['xl/sharedStrings.xml'] ?? '', 'si', 't');
  const workbook = files['xl/workbook.xml'] ?? '';
  const names = [...workbook.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((match) => decode(match[1]));
  const sheets = Object.keys(files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort(byNumber);
  const out = sheets.map((path, index) => {
    const rows = [...files[path].matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((row) => {
      const cells = [];
      for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = cell[1].match(/\br="([A-Z]+\d+)"/)?.[1];
        const type = cell[1].match(/\bt="(\w+)"/)?.[1];
        const formula = cell[2]?.match(/<f(?:\s[^>]*)?>([^<]*)<\/f>/)?.[1];
        const raw = cell[2]?.match(/<v>([^<]*)<\/v>/)?.[1] ?? (formula ? `=${formula}` : undefined);
        const value =
          type === 's' ? shared[Number(raw)] : type === 'inlineStr' ? runs(cell[2] ?? '', 't') : decode(raw ?? '');
        cells[ref ? columnIndex(ref) : cells.length] = value ?? '';
      }
      return Array.from(cells, (value) => (/[",\n]/.test(value ?? '') ? `"${value.replace(/"/g, '""')}"` : (value ?? ''))).join(',');
    });
    return `Sheet: ${names[index] ?? `Sheet ${index + 1}`}\n${rows.join('\n')}`;
  });
  return { text: out.join('\n\n'), parts: sheets.length };
}

function powerpoint(files) {
  const slides = Object.keys(files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort(byNumber);
  const out = slides.map((path, index) => {
    const notes = files[path.replace('slides/slide', 'notesSlides/notesSlide')];
    const lines = paragraphs(files[path], 'a:p', 'a:t').filter((line) => line.trim());
    const spoken = notes ? paragraphs(notes, 'a:p', 'a:t').filter((line) => line.trim() && !/^\d+$/.test(line.trim())) : [];
    return `Slide ${index + 1}\n${lines.join('\n')}${spoken.length ? `\nNotes: ${spoken.join(' ')}` : ''}`;
  });
  return { text: out.join('\n\n'), parts: slides.length };
}

/** The text of a Word, Excel or PowerPoint file, so any model can read it. */
export function officeText(bytes, extension) {
  let unpacked = 0;
  const wanted = (name) =>
    extension === 'docx'
      ? name === 'word/document.xml'
      : extension === 'xlsx'
        ? /^xl\/(sharedStrings|workbook|worksheets\/sheet\d+)\.xml$/.test(name)
        : /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(name);
  const raw = unzipSync(bytes, {
    filter: (file) => {
      if (!wanted(file.name)) return false;
      unpacked += file.originalSize;
      if (unpacked > UNPACKED_LIMIT) throw new Error('Office file unpacks too large.');
      return true;
    },
  });
  const files = Object.fromEntries(Object.entries(raw).map(([name, data]) => [name, new TextDecoder().decode(data)]));
  const result = (extension === 'docx' ? word : extension === 'xlsx' ? excel : powerpoint)(files);
  const clean = result.text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').trim();
  return {
    ...result,
    text: clean.length > TEXT_LIMIT ? `${clean.slice(0, TEXT_LIMIT)}\n[Truncated: the file has more text.]` : clean,
  };
}
