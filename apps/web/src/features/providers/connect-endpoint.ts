import {
  command,
  type ModelOffering,
  type ProviderConnection,
  type RuntimeState,
} from '../../shared/api/runtime';
import { providerAdministrationModel } from './provider-admin';

/** Anthropic's own API speaks Messages, not the OpenAI format, so it gets its own adapter (with effort). */
export const providerForEndpoint = (origin: string) =>
  /(^|\.)anthropic\.com$/.test(new URL(origin).hostname) ? 'anthropic' : 'openai-compatible';

/**
 * Connect an OpenAI-compatible or Anthropic endpoint in one go: add the connection, test it to list its models,
 * and route coding work to its first model, so an agent can use it straight away.
 */
export async function connectEndpoint(state: RuntimeState, origin: string, key: string) {
  const administration = providerAdministrationModel(state);
  if (!administration.canManage || !administration.organizationId)
    throw new Error(administration.permissionMessage ?? 'Select an organization context first.');
  const organizationId = administration.organizationId;
  const created = (
    await command('createProviderConnection', {
      organizationId,
      providerId: providerForEndpoint(origin),
      displayName: new URL(origin).host,
      owner: { kind: 'organization', organizationId },
      endpoint: { origin },
      ...(key ? { credentialValue: key } : { credentialRef: { kind: 'none' } }),
      governance: {},
    })
  ).result as unknown as ProviderConnection;
  const probed = (
    await command('probeProviderConnection', {
      organizationId,
      connectionId: created.id,
      expectedRevision: created.revision,
    })
  ).result as unknown as { offerings?: ModelOffering[] };
  const offering = probed.offerings?.[0];
  if (!offering) throw new Error('Connected, but the endpoint lists no models.');
  await command('createModelRoute', {
    organizationId,
    name: offering.displayName ?? offering.upstreamModelId,
    purposes: ['coding'],
    candidates: [{ connectionId: created.id, offeringId: offering.id }],
    policy: { fallback: 'never' },
  });
}
