import { useState } from 'react';
import { NumberInput } from '../../shared/ui/NumberInput';
import { Select } from '../../shared/ui/Select';
import { defaultSettings, settingRows, type CodeSettings } from './settings';

/** VS Code's Settings editor for Code's editor settings, opened as a tab (⌘,). */
export function SettingsPage({
  settings,
  change,
}: {
  settings: CodeSettings;
  change: (next: CodeSettings) => void;
}) {
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const rows = settingRows.filter(
    (row) => !wanted || `${row.title} ${row.description}`.toLowerCase().includes(wanted),
  );
  return (
    <article className="code-settings">
      <input
        className="code-settings-search"
        aria-label="Search settings"
        placeholder="Search settings"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {rows.length === 0 && <p className="code-note">No settings found.</p>}
      {rows.map((row) => {
        const value = settings[row.key];
        const id = `code-setting-${row.key}`;
        const set = (next: CodeSettings[typeof row.key]) =>
          change({ ...settings, [row.key]: next });
        const [category, name] = row.title.split(': ');
        return (
          <section key={row.key} className="code-setting">
            <h3>
              {value !== defaultSettings[row.key] && (
                <span className="code-setting-modified" title="Modified" />
              )}
              <span>{category}: </span>
              {name}
            </h3>
            {typeof value === 'boolean' ? (
              <label htmlFor={id}>
                <input
                  id={id}
                  type="checkbox"
                  checked={value}
                  onChange={(event) => set(event.target.checked)}
                />
                {row.description}
              </label>
            ) : (
              <>
                <label htmlFor={id}>{row.description}</label>
                {typeof value === 'number' ? (
                  <NumberInput
                    id={id}
                    value={value}
                    min={row.min ?? 1}
                    max={row.max ?? 100}
                    onChange={set}
                  />
                ) : (
                  <Select
                    id={id}
                    value={value}
                    onChange={(event) => set(event.target.value as CodeSettings['autoSave'])}
                  >
                    {row.options?.map((option) => (
                      <option key={String(option.value)} value={String(option.value)}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                )}
              </>
            )}
          </section>
        );
      })}
    </article>
  );
}
