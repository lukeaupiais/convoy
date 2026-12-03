/**
 * Deploy tools behind one interface, so the Deploys view reads GitHub
 * deployments, Argo CD, or a later provider the same way. `context.state`
 * lets an adapter reuse connections Convoy already has.
 */
export function createDeploySources(adapters) {
  function adapter(settings) {
    const value = Object.hasOwn(adapters, settings?.provider ?? '')
      ? adapters[settings.provider]
      : undefined;
    if (!value) throw new Error(`Deploy source ${settings?.provider ?? 'unknown'} is unavailable.`);
    return value;
  }
  return {
    providers: Object.keys(adapters),
    validate(input, context) {
      return { ...adapter(input).validate(input, context), provider: input.provider };
    },
    probe(settings, context) {
      return adapter(settings).probe(settings, context);
    },
    async listDeploys(settings, context) {
      const source = adapter(settings).name;
      return (await adapter(settings).listDeploys(settings, context)).map((deploy) => ({
        ...deploy,
        source,
      }));
    },
  };
}

/** Deployments that hosts such as Vercel and Netlify publish to GitHub, read through a GitHub connection. */
export function createGithubDeployments(github) {
  const connection = (state, settings) => {
    const value = state.githubConnections?.find((item) => item.id === settings.githubConnectionId);
    if (!value) throw new Error('The GitHub connection for deploys was removed.');
    return value;
  };
  return {
    name: 'GitHub',
    validate(input, { state, organizationId }) {
      const value = state.githubConnections?.find((item) => item.id === input.githubConnectionId);
      if (!value || value.organizationId !== organizationId)
        throw new Error('GitHub connection not found.');
      if (!value.repositories.includes(input.repository))
        throw new Error('That repository is not on this GitHub connection.');
      return { githubConnectionId: value.id, repository: input.repository };
    },
    async probe(settings, { state }) {
      await github.listDeployments(connection(state, settings), settings.repository, 1);
      return { ok: true };
    },
    listDeploys(settings, { state }) {
      return github.listDeployments(connection(state, settings), settings.repository);
    },
  };
}
