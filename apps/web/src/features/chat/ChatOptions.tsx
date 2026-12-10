import { Check, ChevronDown, ListChecks, X } from 'lucide-react';
import type { Session } from '../../shared/api/runtime';
import { Menu } from '../../shared/ui/Menu';

/** Plan mode shows as a chip only while it is on, like a mode pill in Claude; the + menu turns it on. */
export function PlanChip({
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
  if (!session.planMode) return null;
  return (
    <>
      <span className="chat-plan-chip" title="The agent plans and changes nothing">
        <ListChecks size={14} aria-hidden="true" />
        Plan first
        <button
          type="button"
          aria-label="Turn off plan first"
          disabled={disabled}
          onClick={() => onChange(false)}
        >
          <X size={12} />
        </button>
      </span>
      {planReady && (
        <button type="button" className="chat-plan-build" disabled={disabled} onClick={onBuild}>
          Build it
        </button>
      )}
    </>
  );
}

const efforts = [
  ['low', 'Low'],
  ['medium', 'Medium'],
  ['high', 'High'],
] as const;
type Effort = (typeof efforts)[number][0];

/** One picker for the model and, where the model offers it, how hard it thinks. */
export function ModelPicker({
  choices,
  model,
  onModel,
  modelLocked,
  effort,
  onEffort,
  disabled,
}: {
  choices: { id: string; name: string }[];
  model: string;
  onModel: (id: string) => void;
  modelLocked: boolean;
  effort?: Effort;
  onEffort?: (effort: Effort) => void;
  disabled: boolean;
}) {
  const name = choices.find((choice) => choice.id === model)?.name ?? model;
  return (
    <Menu
      label="Model"
      className="chat-model-picker"
      trigger={
        <span className="chat-model-trigger">
          {name}
          {effort && effort !== 'low' && <small>{efforts.find(([v]) => v === effort)?.[1]}</small>}
          <ChevronDown size={13} aria-hidden="true" />
        </span>
      }
    >
      {choices.map((choice) => (
        <button
          key={choice.id}
          type="button"
          role="menuitemradio"
          aria-checked={choice.id === model}
          disabled={disabled || modelLocked}
          onClick={() => onModel(choice.id)}
        >
          <span>{choice.name}</span>
          {choice.id === model && <Check size={14} aria-hidden="true" />}
        </button>
      ))}
      {effort && onEffort && (
        <>
          <p className="chat-model-section">Effort</p>
          {efforts.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={value === effort}
              disabled={disabled}
              onClick={() => onEffort(value)}
            >
              <span>{label}</span>
              {value === effort && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
        </>
      )}
    </Menu>
  );
}
