/**
 * Code runs as the person, like VS Code. On a runner trusted to run directly on its
 * computer, a folder the person trusts gives Code's terminal, language servers and
 * previews full access; until they trust it, they can only browse it. A contained
 * runner keeps the project's sandboxed profile, since nobody gave it host access.
 * Agents never read this: their sessions keep their own profiles.
 */
export function createCodeTrust({ state, policy }) {
  const runnerOf = (s) => state.runners.find((runner) => runner.id === s.runnerId);
  const folders = (owner) => (state.codeTrust ??= {})[owner] ?? [];

  /** 'trusted', 'ask' (the folder can be trusted but isn't yet) or 'contained'. */
  function trust(s) {
    const runner = runnerOf(s);
    if (runner?.accessMode !== 'trusted') return 'contained';
    const trusted = folders(s.codeOwner).some(
      (folder) => folder.runnerId === runner.id && folder.path === runner.repository,
    );
    return trusted ? 'trusted' : 'ask';
  }

  /** Issues the code session's grant again when its trust changed what it may do. */
  function apply(s, projectProfile) {
    const level = trust(s);
    s.executionProfile = level === 'trusted' ? 'full-access' : level === 'ask' ? 'plan' : projectProfile;
    if (!s.executionGrant || !s.assignment) return level;
    const previous = s.executionGrant;
    delete s.executionGrant;
    if (policy.selected(s) === previous.profileId) {
      s.executionGrant = previous;
      return level;
    }
    const grant = policy.resolve(s, runnerOf(s));
    s.executionGrant = grant;
    s.assignment.policyDigest = grant.digest;
    return level;
  }

  function set(s, trusted) {
    const runner = runnerOf(s);
    if (runner?.accessMode !== 'trusted')
      throw new Error(`${runner?.name ?? 'This runner'} only runs code in a sandbox, so its folders can’t be trusted.`);
    const others = folders(s.codeOwner).filter(
      (folder) => !(folder.runnerId === runner.id && folder.path === runner.repository),
    );
    state.codeTrust[s.codeOwner] = trusted
      ? [...others, { runnerId: runner.id, path: runner.repository, at: new Date().toISOString() }]
      : others;
  }

  return { trust, apply, set };
}
