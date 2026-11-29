import type { ApprovalRule } from '../../shared/api/runtime';

const scopeLabels: Record<ApprovalRule['scope']['kind'], string> = {
  workspace: 'In this workspace',
  project: 'In this project',
  conversation: 'In this chat',
};

/** Where a saved approval rule applies, in words. */
export function approvalScopeLabel(scope: ApprovalRule['scope']) {
  return scopeLabels[scope.kind] ?? scope.kind;
}
