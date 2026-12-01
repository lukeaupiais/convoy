import type { ModelOffering, ModelRoute, ProviderConnection } from '../../shared/api/runtime';
import { countLabel } from '../../shared/lib/number';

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
  subscriptionSignedIn: boolean,
) {
  return connections.map((connection) => {
    // A subscription connection only works once someone has signed in to it.
    const signedOut = connection.credentialRef.kind === 'subscription' && !subscriptionSignedIn;
    const models = offerings.filter((offering) => offering.providerConnectionId === connection.id);
    const available = models.filter((offering) => offering.availability === 'available').length;
    const limits = [
      connection.governance.maximumConcurrency
        ? `up to ${connection.governance.maximumConcurrency} requests at once`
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
        : '',
      state: signedOut ? 'pending' : connection.state,
      stateLabel: signedOut ? 'Not signed in' : sentence(connection.state),
      // Defaults (provider's own endpoint, every model available, no limits) are left out.
      offeringSummary: `${countLabel(models.length, 'model')}${available === models.length ? '' : ` · ${available} available`}`,
      governance: limits.join(' · '),
      lastProbeAt: connection.lastProbeAt,
    };
  });
}

// What the route is for, then the models it tries. A route named after its only model doesn't repeat the name.
function routeDetail(route: ModelRoute, offerings: ModelOffering[]) {
  const purposes = `For ${route.purposes.join(', ') || 'any work'}`;
  const candidates =
    route.candidates
      .map((candidate) => {
        const offering = offerings.find((value) => value.id === candidate.offeringId);
        // Only an exception is worth reading on every row.
        if (!offering) return 'Unavailable model';
        return offering.availability === 'available'
          ? offering.displayName
          : `${offering.displayName} (${offering.availability})`;
      })
      .join(' → ') || 'No candidates';
  return candidates === route.name ? purposes : `${purposes} · ${candidates}`;
}

export function modelRouteRows(routes: ModelRoute[], offerings: ModelOffering[]) {
  return routes.map((route) => ({
    id: route.id,
    name: route.name,
    state: route.state,
    stateLabel: sentence(route.state),
    detail: routeDetail(route, offerings),
    // The defaults (no fallback, no cost limit) are left out so rows stay short.
    policy: [
      route.policy.fallback && route.policy.fallback !== 'never'
        ? (fallbackLabels[route.policy.fallback] ??
          sentence(route.policy.fallback.replaceAll('-', ' ')))
        : undefined,
      route.policy.maximumEstimatedCostUsdPerTurn !== undefined
        ? `Up to $${route.policy.maximumEstimatedCostUsdPerTurn} per turn (estimated)`
        : undefined,
    ]
      .filter(Boolean)
      .join(' · '),
  }));
}
