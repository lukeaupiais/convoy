import type { AgentAccess, ExecutionProfileId } from '../api/runtime';

/** The three settings in order, each from least to most access. */
export const accessSettings = [
  {
    key: 'files',
    label: 'Files',
    options: [
      ['read', 'Read only'],
      ['edit', 'Edit project'],
      ['computer', 'Whole computer'],
    ],
  },
  {
    key: 'internet',
    label: 'Internet',
    options: [
      ['off', 'Off'],
      ['sites', 'Approved sites'],
      ['on', 'On'],
    ],
  },
  {
    key: 'approvals',
    label: 'Approvals',
    options: [
      ['ask', 'Ask me'],
      ['auto', 'Auto'],
      ['never', 'Never ask'],
    ],
  },
] as const satisfies readonly {
  key: keyof AgentAccess;
  label: string;
  options: readonly (readonly [string, string])[];
}[];

export const noLimit: AgentAccess = { files: 'computer', internet: 'on', approvals: 'never' };

/** Settings stored under a profile's name, as the daemon reads them. */
const named: Record<string, string> = {
  plan: 'read/off/ask',
  inspect: 'read/off/ask',
  verify: 'edit/off/auto',
  ask: 'edit/off/ask',
  edit: 'edit/off/ask',
  auto: 'edit/off/auto',
  'dont-ask': 'edit/off/ask',
  'full-access-ask': 'computer/on/ask',
  'full-access': 'computer/on/never',
  deny: 'read/off/ask',
};

export function accessOf(profile: ExecutionProfileId | 'inherit' | undefined): AgentAccess {
  const [files, internet, approvals] = (named[profile ?? 'ask'] ?? profile ?? 'edit/off/ask').split(
    '/',
  );
  return { files, internet, approvals } as AgentAccess;
}

const rank = (key: keyof AgentAccess, value: string) =>
  accessSettings
    .find((setting) => setting.key === key)!
    .options.findIndex(([option]) => option === value);

export const aboveLimit = (key: keyof AgentAccess, value: string, limit: AgentAccess) =>
  rank(key, value) > rank(key, limit[key]);

export const optionLabel = (key: keyof AgentAccess, value: string) =>
  accessSettings
    .find((setting) => setting.key === key)!
    .options.find(([option]) => option === value)?.[1] ?? value;
