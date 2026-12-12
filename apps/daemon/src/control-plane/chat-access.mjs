import {
  APPROVALS,
  FILES,
  INTERNET,
  accessFromId,
  accessId,
  agentAccess,
  limitFor,
  siteAllowed,
  siteName,
  withinLimit,
} from '../modules/execution/agent-access.mjs';

const order = { files: FILES, internet: INTERNET, approvals: APPROVALS };
const higher = (left, right) =>
  Object.fromEntries(
    Object.keys(order).map((key) => [
      key,
      order[key][Math.max(order[key].indexOf(left[key]), order[key].indexOf(right[key]))],
    ]),
  );

/**
 * A chat's own Files, Internet and Approvals settings. You change them from
 * the composer, or the agent asks for more and you approve. A change applies
 * from the agent's next step: the chat's grant is issued again in place.
 */
export function createChatAccess({ state, catalog, policy, agentTurns, event, save }) {
  const projectFor = (s) =>
    catalog.project(catalog.ticket(s.activeTicketId ?? s.id)?.projectId ?? s.projectId ?? state.projects[0].id);

  /** Issues the chat's grant again from its settings, keeping the old one if a runner can't give it. */
  function regrant(s) {
    if (!s.executionGrant || !s.assignment) return;
    if (['inspect', 'verify'].includes(s.executionGrant.profileId))
      throw new Error('This work’s permissions are fixed. Start a new chat to change them.');
    const runner = state.runners.find((candidate) => candidate.id === s.runnerId);
    const previous = s.executionGrant;
    delete s.executionGrant;
    try {
      if (runner && !policy.supports(runner, policy.selected(s)))
        throw new Error(`${runner.name ?? 'This runner'} can’t give that access. Update the runner first.`);
      const grant = policy.resolve(s, runner);
      s.executionGrant = grant;
      s.assignment.policyDigest = grant.digest;
    } catch (error) {
      s.executionGrant = previous;
      throw error;
    }
  }

  /** Sets the chat's settings, keeping them if the grant can't follow. */
  function apply(s, access, sites = s.approvedSites) {
    const before = { profile: s.executionProfile, sites: s.approvedSites };
    s.executionProfile = accessId(access);
    if (sites?.length) s.approvedSites = [...new Set(sites)].sort();
    try {
      regrant(s);
    } catch (error) {
      s.executionProfile = before.profile;
      s.approvedSites = before.sites;
      throw error;
    }
  }

  async function set(s, command) {
    const access = agentAccess(command.access);
    if (!withinLimit(access, limitFor(projectFor(s))))
      throw new Error('That is above this project’s limit.');
    delete s.accessOnce;
    apply(s, access);
    event(s, 'access_changed', { access: policy.access(s), scope: 'chat' });
    await save();
    return { access: policy.access(s) };
  }

  /** The `request_access` tool: asks you, then widens this chat's settings as you chose. */
  async function request(s, call, signal) {
    const args = call.arguments ?? {};
    const current = policy.access(s);
    const asked = {};
    for (const key of Object.keys(order))
      if (args[key] !== undefined) {
        if (!order[key].includes(args[key])) throw new Error(`Unknown ${key} setting.`);
        asked[key] = args[key];
      }
    const site = asked.internet === 'sites' ? siteName(args.site) : undefined;
    if (asked.internet === 'sites' && current.internet === 'on') delete asked.internet;
    const wanted = higher(current, { ...current, ...asked });
    const sites = s.approvedSites ?? [];
    const project = projectFor(s);
    const has =
      withinLimit(wanted, current) &&
      (!site || current.internet === 'on' || [...sites, ...(project.approvedSites ?? [])].includes(site));
    if (has) return { granted: true, access: current, note: 'You already have this access.' };
    const limit = limitFor(project);
    if (!withinLimit(wanted, limit))
      return {
        granted: false,
        reason: 'That is above this project’s limit. Tell the user; a project admin can raise it in Settings > Agents.',
      };
    const answer = await agentTurns.requestAccess(
      s,
      call,
      {
        reason: String(args.reason ?? '').slice(0, 500),
        current,
        wanted,
        site,
        allSites: site ? withinLimit({ ...wanted, internet: 'on' }, limit) : false,
      },
      signal,
    );
    if (answer.decision === 'deny')
      return { granted: false, reason: 'The user denied this. Do not ask again without new direction.' };
    const final = site && answer.breadth === 'all' ? { ...wanted, internet: 'on' } : wanted;
    const chatSites = site && final.internet === 'sites' ? [...sites, site] : sites;
    if (answer.decision === 'allow_once') s.accessOnce ??= { profile: s.executionProfile ?? null, sites };
    try {
      apply(s, final, chatSites);
    } catch (error) {
      delete s.accessOnce;
      return { granted: false, reason: error.message };
    }
    if (answer.decision === 'allow_always') {
      if (site && final.internet === 'sites')
        project.approvedSites = [...new Set([...(project.approvedSites ?? []), site])].sort();
      project.executionProfile = accessId(higher(accessFromId(project.executionProfile ?? 'ask'), final));
      project.revision++;
    }
    const scope = { allow_once: 'once', allow_chat: 'chat', allow_always: 'project' }[answer.decision];
    event(s, 'access_changed', { access: policy.access(s), site: final.internet === 'sites' ? site : undefined, scope });
    await save();
    return {
      granted: true,
      access: policy.access(s),
      ...(scope === 'once' ? { note: 'Granted for your next command only.' } : {}),
    };
  }

  /** Whether the agent may reach a site now; if not, asks you for it as `request_access` would. */
  /** Whether the chat may use any file on this computer (Files: Whole computer). */
  const wholeComputer = (s) => policy.access(s).files === 'computer';
  /** Whether the chat may reach the whole web (Internet: On). */
  const wholeWeb = (s) => policy.access(s).internet === 'on';

  /** Whether the chat's Internet setting reaches a site. */
  function reaches(s, site) {
    const { internet } = policy.access(s);
    return internet === 'on' || (internet === 'sites' && siteAllowed(site, policy.approvedSites(s)));
  }
  async function allowSite(s, call, site, reason, signal) {
    if (reaches(s, site)) return true;
    const answer = await request(s, { ...call, arguments: { reason, internet: 'sites', site } }, signal);
    return answer.granted;
  }

  /** After the command an "Allow once" was for, the chat goes back to its settings. */
  async function afterCommand(s) {
    if (!s.accessOnce) return;
    const { profile, sites } = s.accessOnce;
    delete s.accessOnce;
    s.executionProfile = profile ?? undefined;
    if (profile === null) delete s.executionProfile;
    s.approvedSites = sites;
    try {
      regrant(s);
    } catch {}
    event(s, 'access_changed', { access: policy.access(s), scope: 'restored' });
    await save();
  }

  return { set, request, reaches, wholeComputer, wholeWeb, allowSite, afterCommand, projectFor };
}
