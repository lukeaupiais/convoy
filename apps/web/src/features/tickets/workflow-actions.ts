import type { RuntimeAction, Session } from '../../shared/api/runtime';
import { confirmCancelRun, type WorkflowInteractionActions } from '../workflows';

type Act = (action: RuntimeAction, input?: object) => void | Promise<void>;

export function ticketWorkflowActions(
  session: Session,
  act: Act,
  options: {
    startRun?: () => void;
    requestChanges?: (feedback: string) => void | boolean | Promise<void | boolean>;
  } = {},
): WorkflowInteractionActions {
  const instance = session.flow?.instance;
  if (!instance) return {};
  return {
    approveGate: () => act('approveGate', { instance }),
    requestChanges:
      options.requestChanges ?? ((feedback) => act('requestChanges', { instance, feedback })),
    continueRun: () => act('continueWorkflow', { instance }),
    pause: () => act('pauseWorkflow'),
    cancel: async () => {
      if (!(await confirmCancelRun())) return false;
      await act('cancelWorkflow');
    },
    answerQuestion: (questionId, outcome, values) =>
      act('answerQuestion', { questionId, outcome, values }),
    decideTool: (approvalId, allow) => act('decide', { approvalId, allow }),
    allowAlwaysTool: (approvalId) => act('decide', { approvalId, decision: 'allow_always' }),
    refreshDiff: () => act('diff'),
    startRun: options.startRun,
    rework: () => act('reviseSubmission', { instance, feedback: 'Request a fresh submission.' }),
  };
}
