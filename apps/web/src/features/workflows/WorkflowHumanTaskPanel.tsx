import type { ChangeEvent } from 'react';
import type {
  WorkflowEvidenceRef,
  WorkflowHumanReview,
  WorkflowHumanResponse,
  WorkflowStep,
} from '../../shared/api/runtime';
import './workflow-human-task.css';
import { Select } from '../../shared/ui/Select';
import { humanize } from '../../shared/lib/humanize';
import { scalarLabel } from '../../shared/lib/display-value';
import { FormFields } from '../../shared/ui/FormFields';

export type WorkflowHumanTaskPanelProps = {
  node: WorkflowStep;
  values: Record<string, unknown>;
  onValuesChange: (values: Record<string, unknown>) => void;
  onMaterialChange: () => void;
  response?: WorkflowHumanResponse;
  evidence: WorkflowEvidenceRef[];
  review?: WorkflowHumanReview;
  selectedOutcomeId?: string;
  onOutcomeChange: (outcomeId: string) => void;
  disabled?: boolean;
  onSubmit: () => void;
  onCaptureDocument: (file?: File) => void;
  onReadEvidence: (evidenceId: string, name: string) => void;
  onPrepareOutcome: (outcomeId: string) => void;
  onDecide: () => void;
};

export function WorkflowHumanTaskPanel({
  node,
  values,
  onValuesChange,
  onMaterialChange,
  response,
  evidence,
  review,
  selectedOutcomeId,
  disabled = false,
  onOutcomeChange,
  onSubmit,
  onCaptureDocument,
  onReadEvidence,
  onPrepareOutcome,
  onDecide,
}: WorkflowHumanTaskPanelProps) {
  if (!node.humanTask || node.legacyHumanTask) return null;
  const fields = node.humanTask.form?.fields ?? [];
  function capture(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.currentTarget.value = '';
    if (file) onMaterialChange();
    onCaptureDocument(file);
  }
  return (
    <section className="workflow-human-task" aria-label="Human task">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <FormFields
          fields={fields}
          values={values}
          disabled={disabled}
          onChange={(next) => {
            onMaterialChange();
            onValuesChange(next);
          }}
        />
        <label>
          Document
          <input
            type="file"
            accept="application/pdf,text/plain,text/markdown,application/json"
            disabled={disabled}
            onChange={capture}
          />
        </label>
        <button type="submit" className="primary" disabled={disabled}>
          Save response
        </button>
      </form>
      {evidence.map((item) => (
        <button
          type="button"
          key={item.id}
          className="secondary"
          onClick={() => onReadEvidence(item.id, item.name)}
        >
          {item.name}
        </button>
      ))}
      {response && (
        <div className="workflow-human-outcomes">
          <label>
            Outcome
            <Select
              value={selectedOutcomeId ?? ''}
              disabled={disabled}
              onChange={(event) => onOutcomeChange(event.target.value)}
            >
              <option value="">Select</option>
              {node.humanTask.outcomes.map((outcome) => (
                <option key={outcome.id} value={outcome.id}>
                  {outcome.label}
                </option>
              ))}
            </Select>
          </label>
          <button
            type="button"
            className="secondary"
            disabled={disabled || !selectedOutcomeId}
            onClick={() => selectedOutcomeId && onPrepareOutcome(selectedOutcomeId)}
          >
            Review
          </button>
        </div>
      )}
      {review && (
        <div className="workflow-human-review">
          <dl className="workflow-human-review-values">
            {fields.map((field) =>
              review.response.values[field.id] !== undefined ? (
                <div key={field.id}>
                  <dt>{field.label}</dt>
                  <dd>{displayValue(review.response.values[field.id])}</dd>
                </div>
              ) : null,
            )}
          </dl>
          {review.evidence.length > 0 && (
            <ul aria-label="Reviewed evidence">
              {review.evidence.map((item) => (
                <li key={item.id}>{item.name}</li>
              ))}
            </ul>
          )}
          {review.reservation?.preview && (
            <div className="workflow-human-prepared">
              <strong>Prepared action · {review.reservation.preview.activity}</strong>
              {review.reservation.preview.input !== undefined && (
                <>
                  <strong>Prepared values</strong>
                  <dl>
                    {Object.entries(asRecord(review.reservation.preview.input)).map(
                      ([key, value]) => (
                        <div key={key}>
                          <dt>{humanize(key)}</dt>
                          <dd>{displayValue(value)}</dd>
                        </div>
                      ),
                    )}
                  </dl>
                </>
              )}
            </div>
          )}
          <details>
            <summary>Review details</summary>
            <pre>
              {JSON.stringify(
                {
                  response: review.response,
                  evidence: review.evidence,
                  materialDigest: review.materialDigest,
                  reservation: review.reservation,
                },
                null,
                2,
              )}
            </pre>
          </details>
          <button type="button" className="primary" disabled={disabled} onClick={onDecide}>
            {node.humanTask.outcomes.find((outcome) => outcome.id === selectedOutcomeId)?.label ??
              'Decide'}
          </button>
        </div>
      )}
    </section>
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { value };
}

function displayValue(value: unknown): string {
  return value !== null && typeof value === 'object'
    ? JSON.stringify(value)
    : scalarLabel(value as string | number | boolean | null | undefined);
}
