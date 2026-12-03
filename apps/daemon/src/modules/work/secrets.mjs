import { randomUUID } from 'node:crypto';
import { activityActor } from './activity.mjs';

const namePattern = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const maxValueBytes = 64 * 1024;
const maxPerProject = 100;
/** Names the runner or shell set itself; a secret must not replace them. */
const reservedNames = new Set(['PATH', 'HOME', 'USER', 'SHELL', 'PWD', 'LANG', 'TMPDIR', 'TERM']);

/** A secret as everyone sees it: never its value. */
const visible = ({ sealed: _sealed, ...value }) => structuredClone(value);
const sealContext = (secret) => `${secret.projectId}\0${secret.id}\0${secret.name}`;

/**
 * Project secrets that agents get as environment variables. Values are sealed by
 * the injected sealer and never leave this module except through `forRun`.
 */
export function createProjectSecrets({ state, sealer, now = () => new Date().toISOString() }) {
  state.projectSecrets ??= [];
  const ready = () => {
    if (!sealer) throw new Error('Secrets are unavailable in this runtime.');
    return sealer;
  };
  const secret = (id) => {
    const value = state.projectSecrets.find((item) => item.id === id);
    if (!value) throw new Error('Secret not found.');
    return value;
  };
  const environmentIds = (value) => {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 50) throw new Error('Choose up to 50 environments.');
    const ids = [...new Set(value)];
    for (const id of ids)
      if (!state.environments?.some((environment) => environment.id === id))
        throw new Error('Environment not found.');
    return ids;
  };
  return {
    commands: ['saveProjectSecret', 'deleteProjectSecret'],
    async command(c, { principal } = {}) {
      if (c.action === 'deleteProjectSecret') {
        const old = secret(c.id);
        state.projectSecrets = state.projectSecrets.filter((value) => value !== old);
        return { id: old.id, deleted: true };
      }
      const old = c.id ? secret(c.id) : undefined;
      if (old && c.revision !== old.revision) throw new Error('This secret changed somewhere else.');
      const projectId = old?.projectId ?? c.projectId;
      if (!state.projects?.some((project) => project.id === projectId)) throw new Error('Project not found.');
      const name = old?.name ?? (typeof c.name === 'string' ? c.name.trim() : '');
      if (!namePattern.test(name))
        throw new Error('Use letters, numbers and underscores for the name, starting with a letter.');
      if (reservedNames.has(name.toUpperCase()) || name.toUpperCase().startsWith('CONVOY_'))
        throw new Error(`${name} is reserved. Choose another name.`);
      if (!old && state.projectSecrets.some((value) => value.projectId === projectId && value.name === name))
        throw new Error(`This project already has a secret named ${name}.`);
      if (!old && state.projectSecrets.filter((value) => value.projectId === projectId).length >= maxPerProject)
        throw new Error(`A project can have up to ${maxPerProject} secrets.`);
      if (c.value !== undefined && (typeof c.value !== 'string' || !c.value))
        throw new Error('Enter a value.');
      if (!old && c.value === undefined) throw new Error('Enter a value.');
      if (c.value !== undefined && Buffer.byteLength(c.value) > maxValueBytes)
        throw new Error('A secret can be up to 64 KB.');
      const value = {
        id: old?.id ?? randomUUID(),
        projectId,
        name,
        environmentIds: c.environmentIds === undefined && old ? old.environmentIds : environmentIds(c.environmentIds),
        revision: (old?.revision ?? 0) + 1,
        updatedAt: now(),
        updatedBy: activityActor(principal),
      };
      value.sealed = c.value === undefined ? old.sealed : ready().seal(c.value, sealContext(value));
      if (old) Object.assign(old, value);
      else state.projectSecrets.push(value);
      return visible(value);
    },
    /** The project's secrets, without values. */
    list: (projectIds) =>
      state.projectSecrets.filter((value) => !projectIds || projectIds.has(value.projectId)).map(visible),
    /**
     * The secrets an agent run gets, as environment variables. A secret limited
     * to some environments is left out everywhere else.
     */
    forRun({ projectId, environmentId }) {
      const values = {};
      for (const value of state.projectSecrets)
        if (
          value.projectId === projectId &&
          (!value.environmentIds.length || value.environmentIds.includes(environmentId))
        )
          values[value.name] = ready().unseal(value.sealed, sealContext(value));
      return values;
    },
  };
}
