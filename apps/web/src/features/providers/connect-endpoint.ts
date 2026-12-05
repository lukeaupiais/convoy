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
 * and route coding work to its first chat model, so an agent can use it straight away. An image
 * model, such as gpt-image-1, gets an image route too, so agents can draw.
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
  const draws = (item: ModelOffering) =>
    item.verifiedCapabilities?.outputModalities?.includes('image') ?? false;
  const offering = probed.offerings?.find((item) => !draws(item));
  if (!offering) throw new Error('Connected, but the endpoint lists no chat models.');
  const image = probed.offerings?.find(draws);
  for (const [item, purpose] of [
    [offering, 'coding'],
    ...(image ? [[image, 'image'] as const] : []),
  ] as const)
    await command('createModelRoute', {
      organizationId,
      name: item.displayName ?? item.upstreamModelId,
      purposes: [purpose],
      candidates: [{ connectionId: created.id, offeringId: item.id }],
      policy: { fallback: 'never' },
    });
}
