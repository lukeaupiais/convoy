import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { WorkflowTemplate } from './WorkflowEditor';
import './new-workflow-dialog.css';

const templates: { id: WorkflowTemplate; name: string; steps: string }[] = [
  {
    id: 'team-delivery',
    name: 'Team delivery',
    steps: 'Plan, you approve, build, test, you review',
  },
  { id: 'small-change', name: 'Small change', steps: 'Build, test, you review' },
  { id: 'bug-fix', name: 'Bug fix', steps: 'Diagnose, fix, test, you review' },
];

/** New workflow starts from a template: one click creates it, ready to run. */
export function NewWorkflowDialog({
  onChoose,
  onClose,
}: {
  onChoose: (template: WorkflowTemplate) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLButtonElement>('li button')?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="new-workflow-dialog"
      aria-labelledby="new-workflow-title"
      onClose={onClose}
    >
      <header>
        <h2 id="new-workflow-title">New workflow</h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <ul>
        {templates.map((template) => (
          <li key={template.id}>
            <button type="button" onClick={() => onChoose(template.id)}>
              <strong>{template.name}</strong>
              <span>{template.steps}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="new-workflow-blank" onClick={() => onChoose('blank')}>
        Start blank
      </button>
    </dialog>
  );
}
