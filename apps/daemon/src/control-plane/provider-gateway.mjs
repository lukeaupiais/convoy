function actor(context) {
  if (context?.principal?.kind) return structuredClone(context.principal);
  if (context?.workloadIdentityId)
    return { kind: 'workload', workloadIdentityId: context.workloadIdentityId };
  if (context?.servicePrincipalId)
    return { kind: 'service-principal', servicePrincipalId: context.servicePrincipalId };
  return { kind: 'user', userId: context?.userId };
}

function publicGrant(grant) {
  return Object.freeze({ id: grant.id, digest: grant.digest });
}

function auditEntry({ input, context, grant, plan, outcome, classification, usage, requestId }) {
  return {
    organizationId: grant.organizationId,
    actor: actor(context),
    context: {
      teamId: context.teamId,
      projectId: context.projectId,
      sessionId: input.sessionId,
      turnId: input.turnId,
    },
    action: outcome === 'resolved' ? 'provider.grant.resolve' : 'provider.dispatch',
    resource: { kind: 'provider-grant', id: grant.id },
    decision: 'allow',
    outcome,
    revisions: {
      membershipRevision: context.membershipRevision,
      policyRevision: grant.policyRevision,
      routeRevision: grant.routeRevision,
      connectionRevision: grant.connectionRevision,
      providerGrantDigest: grant.digest,
    },
    provider: {
      providerId: plan?.connection.providerId,
      connectionId: grant.providerConnectionId,
      modelOfferingId: grant.modelOfferingId,
      routeId: grant.routeId,
      grantId: grant.id,
      requestId,
      outcomeClass: classification,
    },
    traceId: input.traceId,
    correlationId: input.correlationId,
    observations: {
      usage,
      failureClass: classification,
      reconciliationRequired: classification === 'uncertain',
    },
  };
}

/** Central daemon-only model dispatch. Secrets exist only between broker and adapter. */
export function createProviderGateway({
  routing,
  credentialBroker,
  adapters,
  authorizeContext = async () => true,
  audit = async () => {},
  legacyModels = [],
  legacyGenerate,
}) {
  if (!routing || !credentialBroker || !adapters || typeof legacyGenerate !== 'function')
    throw new Error('Provider gateway ports are required.');
  const legacyById = new Map(legacyModels.map((model) => [model.id, model]));

  async function describeModel(selection, context) {
    const legacy = legacyById.get(selection);
    if (legacy) return structuredClone(legacy);
    const route = await routing.describeRoute(context, selection);
    return route ? structuredClone(route) : undefined;
  }
  const isLegacyModel = (selection) => legacyById.has(selection);

  async function* generate(input) {
    if (legacyById.has(input.model)) {
      for await (const item of legacyGenerate(input)) {
        yield item.type === 'result'
          ? { ...item, contextWindow: legacyById.get(input.model).contextWindow ?? item.contextWindow }
          : item;
      }
      return;
    }
    const { context, purpose, sessionId, turnId, constraints, ...providerInput } = input;
    if (!context || !purpose || !sessionId || !turnId)
      throw new Error('Routed model dispatch context is required.');
    if (!(await authorizeContext(context, purpose)))
      throw new Error('Provider dispatch is no longer authorized.');
    let grant = await routing.resolveGrant({
      context,
      routeId: input.model,
      purpose,
      sessionId,
      turnId,
      constraints,
    });

    while (grant) {
      let dispatched = false;
      let terminal = false;
      let yielded = false;
      let plan;
      try {
        plan = await routing.prepareDispatch(grant.id, { policyRevision: context.policyRevision });
        await audit(auditEntry({ input, context, grant, plan, outcome: 'resolved' }));
        if (!(await authorizeContext(context, purpose, plan)))
          throw new Error('Provider dispatch is no longer authorized.');
        const credential = await credentialBroker.resolve({
          organizationId: plan.grant.organizationId,
          providerConnectionId: plan.connection.id,
          credentialRef: plan.connection.credentialRef,
          purpose: 'generate',
          actor: actor(context),
          sessionId,
          turnId,
          grantId: grant.id,
          policyRevision: context.policyRevision,
          signal: input.signal,
        });
        if (input.signal?.aborted) {
          const aborted = new Error('Request was aborted before provider dispatch.');
          aborted.providerOutcome = 'interrupted-known';
          throw aborted;
        }
        const adapter = adapters.adapterFor(plan.connection);
        if (!(await authorizeContext(context, purpose, plan)))
          throw new Error('Provider dispatch is no longer authorized.');
        dispatched = true;
        await audit(auditEntry({ input, context, grant, plan, outcome: 'started' }));
        for await (const item of adapter.generate({
          ...providerInput,
          model: plan.offering.upstreamModelId,
          capabilities: plan.offering.verifiedCapabilities,
          token: credential.value,
          providerGrant: publicGrant(grant),
          sessionId,
          turnId,
        })) {
          yielded = true;
          if (item.type === 'result') {
            terminal = true;
            await routing.recordOutcome(grant.id, {
              classification: 'completed',
              providerRequestId: item.providerRequestId,
              usage: item.usage,
            });
            await audit(
              auditEntry({
                input,
                context,
                grant,
                plan,
                outcome: 'completed',
                classification: 'completed',
                usage: item.usage,
                requestId: item.providerRequestId,
              }),
            );
          }
          yield item.type === 'result'
            ? { ...item, contextWindow: plan.offering.contextWindow ?? item.contextWindow }
            : item;
        }
        if (!terminal) throw new Error('Provider stream ended before a terminal response.');
        return;
      } catch (error) {
        if (terminal) throw error;
        const classification = yielded
          ? 'uncertain'
          : (error.providerOutcome ?? (dispatched ? 'uncertain' : 'not-sent'));
        let recorded;
        try {
          recorded = await routing.recordOutcome(grant.id, {
            classification,
            providerRequestId: error.providerRequestId,
            usage: error.usage,
            evidence: { message: error.publicMessage ?? 'Provider dispatch failed.' },
          });
        } catch (outcomeError) {
          if (!/terminal outcome evidence/.test(outcomeError.message))
            throw new AggregateError(
              [error, outcomeError],
              'Provider failed and its outcome evidence could not be recorded.',
            );
        }
        await audit(
          auditEntry({
            input,
            context,
            grant,
            plan,
            outcome: classification === 'uncertain' ? 'uncertain' : 'failed',
            classification,
            usage: error.usage,
            requestId: error.providerRequestId,
          }),
        );
        if (recorded?.fallbackAllowed && !yielded) {
          grant = await routing.resolveFallbackGrant(grant.id);
          continue;
        }
        throw error;
      }
    }
  }
  /** The first route the context may use that draws images, if any. */
  async function imageRoute(context) {
    if (!context) return undefined;
    for (const route of await routing.listEligibleRoutes(context, 'image')) {
      const described = await routing.describeRoute(context, route.id);
      if (described?.output?.includes('image')) return described;
    }
    return undefined;
  }
  /** One image from an image route, with the same grant, credential and audit trail as chat. */
  async function generateImage(input) {
    const { context, sessionId, turnId, signal } = input;
    if (!(await authorizeContext(context, 'image')))
      throw new Error('Provider dispatch is no longer authorized.');
    const grant = await routing.resolveGrant({ context, routeId: input.routeId, purpose: 'image', sessionId, turnId });
    const plan = await routing.prepareDispatch(grant.id, { policyRevision: context.policyRevision });
    await audit(auditEntry({ input, context, grant, plan, outcome: 'resolved' }));
    if (!(await authorizeContext(context, 'image', plan)))
      throw new Error('Provider dispatch is no longer authorized.');
    const adapter = adapters.adapterFor(plan.connection);
    if (typeof adapter.generateImage !== 'function')
      throw new Error(`Provider adapter ${plan.connection.providerId} cannot make images.`);
    const credential = await credentialBroker.resolve({
      organizationId: plan.grant.organizationId,
      providerConnectionId: plan.connection.id,
      credentialRef: plan.connection.credentialRef,
      purpose: 'generate',
      actor: actor(context),
      sessionId,
      turnId,
      grantId: grant.id,
      policyRevision: context.policyRevision,
      signal,
    });
    await audit(auditEntry({ input, context, grant, plan, outcome: 'started' }));
    let image;
    try {
      image = await adapter.generateImage({
        model: plan.offering.upstreamModelId,
        prompt: input.prompt,
        size: input.size,
        token: credential.value,
        signal,
      });
    } catch (error) {
      const classification = error.providerOutcome ?? 'uncertain';
      await routing.recordOutcome(grant.id, {
        classification,
        evidence: { message: error.publicMessage ?? 'Provider dispatch failed.' },
      });
      await audit(auditEntry({ input, context, grant, plan, outcome: classification === 'uncertain' ? 'uncertain' : 'failed', classification }));
      throw error;
    }
    await routing.recordOutcome(grant.id, { classification: 'completed', usage: image.usage });
    await audit(auditEntry({ input, context, grant, plan, outcome: 'completed', classification: 'completed', usage: image.usage }));
    return { ...image, model: plan.offering.displayName ?? plan.offering.upstreamModelId };
  }
  /** A web search by the chat's own routed model, when its provider searches the web (ChatGPT does). */
  async function webSearch(input) {
    const { context, routeId, sessionId, turnId, signal } = input;
    if (!(await authorizeContext(context, 'coding')))
      throw new Error('Provider dispatch is no longer authorized.');
    const grant = await routing.resolveGrant({ context, routeId, purpose: 'coding', sessionId, turnId });
    const plan = await routing.prepareDispatch(grant.id, { policyRevision: context.policyRevision });
    const adapter = adapters.adapterFor(plan.connection);
    if (typeof adapter.webSearch !== 'function') {
      await routing.recordOutcome(grant.id, { classification: 'not-sent', evidence: { message: 'This provider has no web search.' } });
      return undefined;
    }
    const credential = await credentialBroker.resolve({
      organizationId: plan.grant.organizationId,
      providerConnectionId: plan.connection.id,
      credentialRef: plan.connection.credentialRef,
      purpose: 'generate',
      actor: actor(context),
      sessionId,
      turnId,
      grantId: grant.id,
      policyRevision: context.policyRevision,
      signal,
    });
    await audit(auditEntry({ input, context, grant, plan, outcome: 'started' }));
    try {
      const results = await adapter.webSearch({
        model: plan.offering.upstreamModelId,
        query: input.query,
        limit: input.limit,
        token: credential.value,
        signal,
      });
      await routing.recordOutcome(grant.id, { classification: 'completed' });
      await audit(auditEntry({ input, context, grant, plan, outcome: 'completed', classification: 'completed' }));
      return results;
    } catch (error) {
      const classification = error.providerOutcome ?? 'uncertain';
      await routing.recordOutcome(grant.id, { classification, evidence: { message: error.publicMessage ?? 'Provider dispatch failed.' } });
      await audit(auditEntry({ input, context, grant, plan, outcome: classification === 'uncertain' ? 'uncertain' : 'failed', classification }));
      throw error;
    }
  }
  return Object.freeze({ describeModel, isLegacyModel, generate, imageRoute, generateImage, webSearch });
}
