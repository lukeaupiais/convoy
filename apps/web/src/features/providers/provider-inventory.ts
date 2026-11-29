import type { ModelOffering, ModelRoute, ProviderConnection } from '../../shared/api/runtime';

const sentence = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

const fallbackLabels: Record<string, string> = {
  never: 'No fallback',
  'not-sent': 'Falls back if a request can’t be sent',
  'not-sent-or-rejected': 'Falls back if a request can’t be sent or is rejected',
};

function ownerLabel(owner: ProviderConnection['owner']) {
  return owner.kind === 'organization'
    ? 'Organization'
    : owner.kind === 'team'
      ? 'Team'
      : 'Personal';
}

export function providerConnectionRows(
  connections: ProviderConnection[],
  offerings: ModelOffering[],
) {
  return connections.map((connection) => {
    const models = offerings.filter((offering) => offering.providerConnectionId === connection.id);
    const available = models.filter((offering) => offering.availability === 'available').length;
    const limits = [
      connection.governance.maximumConcurrency
        ? `${connection.governance.maximumConcurrency} concurrent`
        : undefined,
      connection.governance.monthlyBudgetUsd !== undefined
        ? `$${connection.governance.monthlyBudgetUsd} monthly budget`
        : undefined,
    ].filter(Boolean);
    return {
      id: connection.id,
      name: connection.displayName,
      providerId: connection.providerId,
      owner: ownerLabel(connection.owner),
      endpoint: connection.endpoint
        ? [connection.endpoint.origin, connection.endpoint.region].filter(Boolean).join(' · ')
        : 'Provider default',
      state: connection.state,
      stateLabel: sentence(connection.state),
      offeringSummary: `${models.length} ${models.length === 1 ? 'model' : 'models'} · ${available} available`,
      governance: limits.join(' · ') || 'No limits',
      lastProbeAt: connection.lastProbeAt,
    };
  });
}

export function modelRouteRows(routes: ModelRoute[], offerings: ModelOffering[]) {
  return routes.map((route) => ({
    id: route.id,
    name: route.name,
    purposes: route.purposes.join(', ') || 'General',
    state: route.state,
    stateLabel: sentence(route.state),
    candidates:
      route.candidates
        .map((candidate) => {
          const offering = offerings.find((value) => value.id === candidate.offeringId);
          return offering
            ? `${offering.displayName} (${offering.availability})`
            : `${candidate.offeringId} (unavailable)`;
        })
        .join(' → ') || 'No candidates',
    fallback:
      fallbackLabels[route.policy.fallback ?? 'never'] ??
      sentence((route.policy.fallback ?? '').replaceAll('-', ' ')),
    limit:
      route.policy.maximumEstimatedCostUsdPerTurn !== undefined
        ? `Up to $${route.policy.maximumEstimatedCostUsdPerTurn} per turn (estimated)`
        : 'No cost limit per turn',
  }));
}
