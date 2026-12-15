import type { FormField } from '../api/runtime';
import { Select } from './Select';
import './form-fields.css';

type Values = Record<string, unknown>;

/** A form's fields, as on a workflow human step or an agent's input request. Short choices are buttons. */
export function FormFields({
  fields,
  values,
  disabled = false,
  onChange,
}: {
  fields: FormField[];
  values: Values;
  disabled?: boolean;
  onChange: (values: Values) => void;
}) {
  function set(id: string, value: unknown) {
    const next = { ...values };
    if (value === undefined || value === '') delete next[id];
    else next[id] = value;
    onChange(next);
  }
  return fields.map((field) => {
    const choices =
      field.type === 'boolean'
        ? [
            { value: true, label: 'Yes' },
            { value: false, label: 'No' },
          ]
        : field.type === 'choice'
          ? (field.options ?? [])
          : undefined;
    if (choices && choices.length <= 4)
      return (
        <fieldset key={field.id} className="form-field" disabled={disabled}>
          <legend>{field.label}</legend>
          <div className="form-field-choices">
            {choices.map((choice) => (
              <button
                key={String(choice.value)}
                type="button"
                className="secondary"
                disabled={disabled}
                aria-pressed={values[field.id] === choice.value}
                onClick={() =>
                  set(field.id, values[field.id] === choice.value ? undefined : choice.value)
                }
              >
                {choice.label}
              </button>
            ))}
          </div>
        </fieldset>
      );
    return (
      <label key={field.id} className="form-field">
        <span>{field.label}</span>
        {choices ? (
          <Select
            required={field.required}
            value={String(values[field.id] ?? '')}
            disabled={disabled}
            onChange={(event) => set(field.id, event.target.value)}
          >
            <option value="">Select</option>
            {choices.map((choice) => (
              <option key={String(choice.value)} value={String(choice.value)}>
                {choice.label}
              </option>
            ))}
          </Select>
        ) : field.type === 'text' && (field.maxLength ?? 2000) > 300 ? (
          <textarea
            rows={2}
            required={field.required}
            disabled={disabled}
            minLength={field.minLength}
            maxLength={field.maxLength}
            value={String(values[field.id] ?? '')}
            onChange={(event) => set(field.id, event.target.value)}
          />
        ) : (
          <input
            type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}
            required={field.required}
            disabled={disabled}
            step={field.type === 'number' ? 'any' : undefined}
            minLength={field.type === 'text' ? field.minLength : undefined}
            maxLength={field.type === 'text' ? field.maxLength : undefined}
            min={field.type === 'number' ? field.minimum : undefined}
            max={field.type === 'number' ? field.maximum : undefined}
            value={String(values[field.id] ?? '')}
            onChange={(event) =>
              set(
                field.id,
                field.type === 'number' && event.target.value !== ''
                  ? Number(event.target.value)
                  : event.target.value,
              )
            }
          />
        )}
      </label>
    );
  });
}

/** Whether every required field has a value. */
export function formComplete(fields: FormField[], values: Values) {
  return fields.every(
    (field) => !field.required || (values[field.id] !== undefined && values[field.id] !== ''),
  );
}
