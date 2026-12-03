import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CodeExtension, ColorTheme } from './extensions';

type Option = { id?: string; label: string; group: string };

/**
 * VS Code's Select Color Theme: Up and Down preview each theme in the editor, Enter keeps it
 * and Esc puts back the one you had.
 */
export function ThemePicker({
  themes,
  current,
  preview,
  pick,
  cancel,
}: {
  themes: { extension: CodeExtension; theme: ColorTheme }[];
  current?: string;
  preview: (id?: string) => void;
  pick: (id?: string) => void;
  cancel: () => void;
}) {
  const [query, setQuery] = useState('');
  const options: Option[] = [
    { id: undefined, label: 'Convoy Dark', group: 'Convoy' },
    ...themes.map(({ extension, theme }) => ({
      id: theme.id,
      label: theme.label,
      group: extension.name,
    })),
  ].filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));
  const [index, setIndex] = useState(() =>
    Math.max(
      0,
      options.findIndex((option) => option.id === current),
    ),
  );
  const at = Math.min(index, options.length - 1);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const move = (next: number) => {
    const clamped = Math.max(0, Math.min(options.length - 1, next));
    setIndex(clamped);
    if (options[clamped]) preview(options[clamped].id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(at + (event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && options[at]) {
      event.preventDefault();
      pick(options[at].id);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    }
  };
  return (
    <div className="code-picker-backdrop" onPointerDown={cancel}>
      <div
        className="code-picker"
        role="dialog"
        aria-label="Select Color Theme"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <input
          ref={input}
          role="combobox"
          aria-expanded="true"
          aria-controls="code-theme-options"
          aria-activedescendant={options[at] ? `code-theme-${at}` : undefined}
          placeholder="Select Color Theme (Up/Down to preview)"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul id="code-theme-options" role="listbox">
          {options.map((option, position) => (
            <li key={option.id ?? 'convoy'}>
              {option.group !== options[position - 1]?.group && (
                <div className="code-picker-group">{option.group}</div>
              )}
              <div
                id={`code-theme-${position}`}
                role="option"
                aria-selected={position === at}
                onPointerEnter={() => move(position)}
                onClick={() => pick(option.id)}
              >
                {option.label}
                {option.id === current && <span>current</span>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
