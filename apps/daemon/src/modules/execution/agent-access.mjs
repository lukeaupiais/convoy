/**
 * What an agent may do, as three plain settings: Files, Internet and Approvals.
 * A setting is written `files/internet/approvals` (for example `edit/off/ask`).
 * Settings that match a long-standing profile resolve to that profile's ID, so
 * the grant a runner sees stays the same; the rest get their own ID.
 */
export const FILES = ['read', 'edit', 'computer'];
export const INTERNET = ['off', 'sites', 'on'];
export const APPROVALS = ['ask', 'auto', 'never'];

const keys = ['files', 'internet', 'approvals'];
const options = { files: FILES, internet: INTERNET, approvals: APPROVALS };

/** Profiles that are exactly one combination of the three settings. */
const named = {
  'read/off/ask': 'plan',
  'edit/off/ask': 'ask',
  'edit/off/auto': 'auto',
  'computer/on/ask': 'full-access-ask',
  'computer/on/never': 'full-access',
};
/** The closest settings for every profile, for showing a stored profile. */
const fromProfile = {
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

export const DEFAULT_ACCESS = { files: 'edit', internet: 'off', approvals: 'ask' };
/** No limit until a project sets one. */
export const DEFAULT_LIMIT = { files: 'computer', internet: 'on', approvals: 'never' };

export function isAccessId(value) {
  return typeof value === 'string' && /^[a-z]+\/[a-z]+\/[a-z]+$/.test(value);
}

/** Validates `{files, internet, approvals}` and returns a clean copy. */
export function agentAccess(value) {
  if (!value || typeof value !== 'object') throw new Error('Choose Files, Internet and Approvals.');
  const result = {};
  for (const key of keys) {
    if (!options[key].includes(value[key])) throw new Error(`Unknown ${key} setting.`);
    result[key] = value[key];
  }
  return result;
}

export function accessFromId(id) {
  const text = isAccessId(id) ? id : fromProfile[id];
  if (!text) throw new Error('Unknown execution profile.');
  const [files, internet, approvals] = text.split('/');
  return agentAccess({ files, internet, approvals });
}

/** The profile ID stored for these settings. */
export function accessId(value) {
  const access = agentAccess(value);
  // Work on the whole computer runs outside the sandbox, so it always has internet.
  if (access.files === 'computer') access.internet = 'on';
  const text = keys.map((key) => access[key]).join('/');
  return named[text] ?? text;
}

/** True when every setting of `value` is at or below the same setting of `limit`. */
export function withinLimit(value, limit) {
  return keys.every((key) => options[key].indexOf(value[key]) <= options[key].indexOf(limit[key]));
}

export function limitFor(project) {
  return project?.agentAccessLimit ? agentAccess(project.agentAccessLimit) : { ...DEFAULT_LIMIT };
}

/** A site an agent may reach: a host name, optionally starting with `*.`. */
export function siteName(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (
    text.length > 253 ||
    !/^(\*\.)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/.test(text)
  )
    throw new Error('Enter a site such as api.example.com.');
  return text;
}

/** The profile definition for settings that have no named profile. */
/** Whether a host is one of the sites, where `*.example.com` covers its subdomains. */
export function siteAllowed(host, sites) {
  const name = String(host).toLowerCase().replace(/\.$/, '');
  return sites.some((site) =>
    site.startsWith('*.') ? name.endsWith(site.slice(1)) && name.length > site.length - 1 : name === site,
  );
}

export function accessDefinition(id) {
  const { files, internet, approvals } = accessFromId(id);
  const host = files === 'computer';
  const read = files === 'read';
  const runs = !read;
  const decision = (value) => (read ? 'deny' : value);
  return {
    id,
    name: [
      { read: 'Read only', edit: 'Edit project', computer: 'Whole computer' }[files],
      { off: 'no internet', sites: 'approved sites', on: 'internet' }[internet],
      { ask: 'ask me', auto: 'auto', never: 'never ask' }[approvals],
    ].join(', '),
    revision: 1,
    envelope: {
      isolation: host ? 'host' : 'workspace',
      filesystem: {
        workspace: host ? 'host' : read ? 'read-only' : 'read-write',
        extraRoots: [],
        protectedPaths: [],
      },
      network: { mode: { off: 'none', sites: 'allowlist', on: 'host' }[internet], allowedDomains: [] },
      credentials: { mode: host ? 'host' : 'none' },
      process: { commands: runs, background: runs, terminal: runs },
    },
    approval: {
      reviewer: { ask: 'user', auto: 'policy', never: 'none' }[approvals],
      reads: 'allow',
      edits: decision(approvals === 'never' || approvals === 'auto' ? 'allow' : 'ask'),
      commands: decision(approvals === 'ask' ? 'ask' : 'allow'),
      otherMutations: approvals === 'never' ? 'allow' : 'ask',
    },
  };
}
