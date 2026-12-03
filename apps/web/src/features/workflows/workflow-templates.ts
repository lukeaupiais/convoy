import { command } from '../../shared/api/runtime';
import { templateWorkflow, type WorkflowTemplate } from './WorkflowEditor';
import { toWorkflow } from './workflow-codec';

/** The workflows a project can start from, each ready to run without edits. */
export const workflowTemplates: {
  id: Exclude<WorkflowTemplate, 'blank'>;
  name: string;
  steps: string;
}[] = [
  { id: 'small-change', name: 'Small change', steps: 'Build, test, you review' },
  {
    id: 'team-delivery',
    name: 'Team delivery',
    steps: 'Plan, you approve, build, test, you review',
  },
  { id: 'bug-fix', name: 'Bug fix', steps: 'Diagnose, fix, test, you review' },
];

/** Publish a template as the project's default workflow, so an agent can run it straight away. */
export async function publishWorkflowTemplate(
  template: Exclude<WorkflowTemplate, 'blank'>,
  scope: { organizationId?: string; teamId?: string; projectId: string },
) {
  return (
    await command('saveWorkflow', {
      workflow: toWorkflow(templateWorkflow(template)),
      ...scope,
      baseVersion: 0,
      makeDefault: true,
    })
  ).result;
}
