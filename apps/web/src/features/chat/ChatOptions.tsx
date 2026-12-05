import { ListChecks } from 'lucide-react';
import type { Session } from '../../shared/api/runtime';
import { Select } from '../../shared/ui/Select';

/** Plan mode: the agent researches and proposes a plan; Build it turns plan mode off and goes ahead. */
export function PlanToggle({
  session,
  planReady,
  disabled,
  onChange,
  onBuild,
}: {
  session: Session;
  planReady: boolean;
  disabled: boolean;
  onChange: (plan: boolean) => void;
  onBuild: () => void;
}) {
  const on = !!session.planMode;
  return (
    <>
      <button
        type="button"
        className={`chat-plan-toggle${on ? ' on' : ''}`}
        aria-pressed={on}
        disabled={disabled}
        title={on ? 'Plan mode is on: the agent plans and changes nothing' : 'Plan first'}
        onClick={() => onChange(!on)}
      >
        <ListChecks size={15} aria-hidden="true" />
        Plan
      </button>
      {on && planReady && (
        <button type="button" className="chat-plan-build" disabled={disabled} onClick={onBuild}>
          Build it
        </button>
      )}
    </>
  );
}

const efforts = [
  ['low', 'Low effort'],
  ['medium', 'Medium effort'],
  ['high', 'High effort'],
] as const;

/** How hard the model thinks, for models that offer it. */
export function EffortPicker({
  session,
  disabled,
  onChange,
}: {
  session: Session;
  disabled: boolean;
  onChange: (effort: 'low' | 'medium' | 'high') => void;
}) {
  return (
    <Select
      className="chat-effort-picker"
      aria-label="Effort"
      value={session.reasoningEffort ?? 'low'}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as 'low' | 'medium' | 'high')}
    >
      {efforts.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  );
}
