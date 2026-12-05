import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** Slides as the agent writes them: Markdown split by `---` lines, speaker notes after `Notes:`. */
export function SlidesPreview({ content }: { content: string }) {
  const slides = content
    .split(/^\s*---\s*$/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [body, notes] = part.split(/^Notes:\s*/m);
      return { body, notes: notes?.trim() };
    });
  return (
    <div className="artifact-slides">
      {slides.map((slide, index) => (
        <figure key={index}>
          <div className={`artifact-slide${index === 0 ? ' cover' : ''}`}>
            <Markdown remarkPlugins={[remarkGfm]}>{slide.body}</Markdown>
            <span className="artifact-slide-number">{index + 1}</span>
          </div>
          {slide.notes && <figcaption>Notes: {slide.notes}</figcaption>}
        </figure>
      ))}
    </div>
  );
}

function parseCsv(text: string) {
  const rows: string[][] = [[]];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === ',') {
      rows.at(-1)!.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      rows.at(-1)!.push(cell);
      cell = '';
      rows.push([]);
    } else cell += char;
  }
  rows.at(-1)!.push(cell);
  return rows.filter((row) => row.length > 1 || row[0] !== '');
}

const column = (index: number): string =>
  (index >= 26 ? column(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));
const NUMBER = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?%?$/;

/** A spreadsheet as the agent writes it: CSV, with `# Sheet: Name` lines starting each sheet. */
export function SheetPreview({ content }: { content: string }) {
  const parts = content.split(/^# Sheet:[ \t]*/m);
  const sheets = [
    ...(parts[0].trim() ? [{ name: 'Sheet1', rows: parseCsv(parts[0]) }] : []),
    ...parts.slice(1).map((part, index) => {
      const newline = part.includes('\n') ? part.indexOf('\n') : part.length;
      return {
        name: part.slice(0, newline).trim() || `Sheet${index + 1}`,
        rows: parseCsv(part.slice(newline + 1)),
      };
    }),
  ];
  const [picked, pick] = useState(0);
  const sheet = sheets[Math.min(picked, sheets.length - 1)] ?? { name: 'Sheet1', rows: [] };
  const width = Math.max(1, ...sheet.rows.map((row) => row.length));
  return (
    <div className="artifact-sheet">
      <div className="artifact-sheet-grid">
        <table>
          <thead>
            <tr>
              <th />
              {Array.from({ length: width }, (_, index) => (
                <th key={index}>{column(index)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((row, rowIndex) => (
              <tr key={rowIndex} className={rowIndex === 0 ? 'header' : undefined}>
                <th>{rowIndex + 1}</th>
                {Array.from({ length: width }, (_, index) => {
                  const value = row[index] ?? '';
                  return (
                    <td
                      key={index}
                      className={NUMBER.test(value.trim()) ? 'number' : undefined}
                      title={value.startsWith('=') ? 'Formula, worked out in Excel' : undefined}
                    >
                      {value}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheets.length > 1 && (
        <div className="artifact-sheet-tabs" role="tablist" aria-label="Sheets">
          {sheets.map((item, index) => (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={item === sheet}
              onClick={() => pick(index)}
            >
              {item.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
