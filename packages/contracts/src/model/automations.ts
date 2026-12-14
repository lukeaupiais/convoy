export type AutomationEvent = string;
export type AutomationCondition = {
  field: string;
  operator: 'equals' | 'notEquals' | 'exists' | 'greaterThan' | 'lessThan';
  value?: string | number | boolean;
};
export type AutomationRule = {
  id: string;
  name: string;
  organizationId: string;
  projectId: string;
  when: {
    event: AutomationEvent;
    eventRevision?: number;
    boardId?: string;
    columnId?: string;
    bindingId?: string;
    resourceRef?: { kind: string; id: string };
  };
  if: AutomationCondition[];
  then: {
    action: 'start_workflow';
    workflowId: string;
    workflowVersion: number;
    inputBindings?: Record<
      string,
      { value: unknown } | { from: { kind: 'event_payload'; path: string[] } }
    >;
  };
  enabled: boolean;
  concurrency?: {
    policy: 'reject' | 'hold' | 'queue' | 'independent';
    maxActiveRuns: number;
    overflowPolicy?: 'reject' | 'hold' | 'queue';
  };
  principal:
    { kind: 'user'; userId: string } | { kind: 'workload'; workloadIdentityId: string } | null;
  revision: number;
};
export type AutomationCapabilities = {
  events: {
    id: AutomationEvent;
    label: string;
    descriptorId?: string;
    revision?: number;
    scope: 'organization' | 'project' | 'resource' | 'board' | 'binding';
    fields: string[];
    payload?: {
      path: string;
      type: 'string' | 'number' | 'boolean' | 'enum';
      values?: string[];
      required?: boolean;
    }[];
    manual?: boolean;
  }[];
  actions: { id: string; label: string }[];
  ruleActions: { id: 'start_workflow'; label: string }[];
};
