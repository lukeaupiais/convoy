import { useEffect, useState, type ReactNode } from 'react';
import type { InputRequest } from '../api/runtime';
import { FormFields, formComplete } from './FormFields';
import './input-request.css';

/**
 * An agent's request for input (docs/request-input-spec.md): its message, anything it shows,
 * the form fields and the outcome buttons, the last one primary.
 */
export function InputRequestForm({
  request,
  disabled = false,
  shown,
  onAnswer,
}: {
  request: InputRequest;
  disabled?: boolean;
  /** What the person works in, such as the agent's browser for show: "browser". */
  shown?: ReactNode;
  onAnswer?: (outcome: string, values: Record<string, unknown>) => void | Promise<unknown>;
}) {
  const [values, setValues] = useState<Record<string, unknown>>({});
  useEffect(() => setValues({}), [request.id]);
  const primary = request.outcomes.at(-1);
  return (
    <form
      className="input-request"
      aria-label="The agent needs your input"
      onSubmit={(event) => {
        event.preventDefault();
        if (primary && formComplete(request.fields, values)) void onAnswer?.(primary.id, values);
      }}
    >
      <p className="input-request-message">{request.question}</p>
      {shown}
      <FormFields
        fields={request.fields}
        values={values}
        disabled={disabled || !onAnswer}
        onChange={setValues}
      />
      {onAnswer && (
        <div className="input-request-actions">
          {request.outcomes.slice(0, -1).map((outcome) => (
            <button
              key={outcome.id}
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() => void onAnswer(outcome.id, values)}
            >
              {outcome.label}
            </button>
          ))}
          {primary && (
            <button
              type="submit"
              className="primary"
              disabled={disabled || !formComplete(request.fields, values)}
            >
              {primary.label}
            </button>
          )}
        </div>
      )}
    </form>
  );
}
