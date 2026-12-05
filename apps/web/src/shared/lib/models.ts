import type { RuntimeState } from '../api/runtime';

type ModelState = Pick<RuntimeState, 'auth' | 'models' | 'modelRoutes' | 'providerConnections'>;

export type ModelChoice = { id: string; name: string; ready: boolean };

/** A route runs once one of its models sits on a ready connection; a subscription also needs its sign-in. */
function routeReady(state: ModelState, routeId: string) {
  const route = state.modelRoutes?.find((value) => value.id === routeId);
  if (!route || route.state !== 'active') return false;
  return route.candidates.some((candidate) => {
    const connection = state.providerConnections?.find(
      (value) => value.id === candidate.connectionId,
    );
    return (
      connection?.state === 'ready' &&
      (connection.credentialRef.kind !== 'subscription' || state.auth.connected)
    );
  });
}

const onSubscription = (state: ModelState, connectionId: string) =>
  state.providerConnections?.find((value) => value.id === connectionId)?.credentialRef.kind ===
  'subscription';

/**
 * Every model a chat or run can pick: the project's model routes, then the subscription's own models.
 * Routes that only reach the subscription are left out, since its models are listed directly,
 * and so are routes for other work, such as image models that draw rather than chat.
 */
export function modelChoices(state: ModelState): ModelChoice[] {
  return [
    ...(state.modelRoutes ?? [])
      .filter(
        (route) =>
          route.state === 'active' &&
          (!route.purposes?.length || route.purposes.includes('coding')) &&
          !route.candidates.every((candidate) => onSubscription(state, candidate.connectionId)),
      )
      .map((route) => ({ id: route.id, name: route.name, ready: routeReady(state, route.id) })),
    ...state.models.map((model) => ({
      id: model.id,
      name: model.name ?? model.id,
      ready: state.auth.connected,
    })),
  ];
}

/** Whether a turn can be sent with this model right now. */
export function modelReady(state: ModelState, model: string) {
  return modelChoices(state).some((choice) => choice.id === model && choice.ready);
}

/** The model to start with: the one already chosen, else the first that can run, else the first listed. */
export function defaultModel(state: ModelState, current?: string) {
  const choices = modelChoices(state);
  if (current && choices.some((choice) => choice.id === current)) return current;
  return (choices.find((choice) => choice.ready) ?? choices[0])?.id ?? '';
}

/** Whether the chat's model takes an effort: subscription models, and routes whose every model says so. */
export function offersEffort(
  state: Pick<RuntimeState, 'models' | 'modelRoutes' | 'modelOfferings'>,
  model: string,
) {
  if (state.models.some((value) => value.id === model)) return true;
  const route = state.modelRoutes?.find((value) => value.id === model);
  return (
    !!route?.candidates.length &&
    route.candidates.every(
      (candidate) =>
        state.modelOfferings?.find((offering) => offering.id === candidate.offeringId)
          ?.verifiedCapabilities.reasoning === true,
    )
  );
}
