import { useId, useRef, useState, type KeyboardEvent, type TextareaHTMLAttributes } from 'react';
import { insertMention, mentionQuery, type MentionCandidate, type Mentioned } from './mentions';

/** A comment textarea that suggests people after `@` and reports each one picked. */
export function MentionTextarea({
  value,
  onChange,
  onPick,
  candidates,
  onKeyDown,
  ...props
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  onPick: (person: Mentioned) => void;
  candidates: (query: string) => MentionCandidate[];
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [caret, setCaret] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const query = caret === null ? null : mentionQuery(value, caret);
  const options = query && query.start !== dismissed ? candidates(query.query) : [];
  const open = options.length > 0;
  const selected = Math.min(active, options.length - 1);

  function track(element: HTMLTextAreaElement) {
    setCaret(element.selectionStart === element.selectionEnd ? element.selectionStart : null);
  }
  function pick(person: MentionCandidate) {
    if (!query || caret === null) return;
    const next = insertMention(value, query.start, caret, person.name);
    onPick({ name: person.name, userId: person.userId });
    onChange(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(next.caret, next.caret);
    });
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (open && !event.metaKey && !event.ctrlKey) {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      if (step) {
        event.preventDefault();
        setActive((selected + step + options.length) % options.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        pick(options[selected]);
        return;
      }
      if (event.key === 'Escape') {
        // Escape closes the suggestions, not the ticket or the edit.
        event.preventDefault();
        event.stopPropagation();
        setDismissed(query!.start);
        return;
      }
    }
    onKeyDown?.(event);
  }
  return (
    <div className="mention-field">
      <textarea
        {...props}
        ref={field}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${selected}` : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          setActive(0);
          track(event.target);
        }}
        onSelect={(event) => track(event.currentTarget)}
        onBlur={() => setCaret(null)}
        onKeyDown={keyDown}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label="People to mention" className="mention-options">
          {options.map((person, index) => (
            <li
              key={person.userId}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === selected}
              // Picking with the mouse must not blur the textarea first.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(person);
              }}
              onMouseEnter={() => setActive(index)}
            >
              <span className="mention-avatar" aria-hidden="true">
                {person.name.slice(0, 1).toUpperCase()}
              </span>
              <span>{person.name}</span>
              <small>{person.role}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
