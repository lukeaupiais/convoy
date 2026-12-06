import type { ProductionDeploy, PullRequestLink, Ticket } from '../../shared/api/runtime';

/** One commit on its way through the environments, as a release. */
export type Release = {
  sha: string;
  /** A version tag when the deploy ref is one, such as v2.14.0, otherwise the short commit. */
  name: string;
  message: string;
  /** Each environment it reached, in the order it reached them. */
  route: ProductionDeploy[];
  /** When it first left: its earliest deploy. */
  departedAt: string;
  /** True once a deploy of it is ready somewhere. */
  shipped: boolean;
  /** The tickets aboard: pull requests merged since the release before it, and any ticket the deploy names. */
  cargo: { ticket: Pick<Ticket, 'id' | 'title' | 'workType'>; pulls: PullRequestLink[] }[];
  /** Everyone whose pull requests are aboard. */
  crew: string[];
};

const isVersion = (ref: string) => /^v?\d+(\.\d+)+/.test(ref);

/** Groups deploys by commit, newest release first, and loads each with the work merged since the one before. */
export function releasesFrom(
  deploys: ProductionDeploy[],
  pullRequests: PullRequestLink[] = [],
  tickets: Pick<Ticket, 'id' | 'title' | 'workType'>[] = [],
): Release[] {
  const bySha = new Map<string, ProductionDeploy[]>();
  for (const deploy of deploys) bySha.set(deploy.sha, [...(bySha.get(deploy.sha) ?? []), deploy]);
  const releases = [...bySha.entries()]
    .map(([sha, list]) => {
      const route = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const tag = route.find((deploy) => isVersion(deploy.ref))?.ref;
      return {
        sha,
        name: tag ?? sha.slice(0, 7),
        message: route[route.length - 1].message,
        route,
        departedAt: route[0].createdAt,
        shipped: route.some((deploy) => deploy.state === 'ready'),
        cargo: [] as Release['cargo'],
        crew: [] as string[],
      };
    })
    .sort((a, b) => b.departedAt.localeCompare(a.departedAt));
  releases.forEach((release, index) => {
    const since = releases[index + 1]?.departedAt ?? '';
    const pulls = pullRequests.filter(
      (pull) =>
        pull.state === 'merged' && pull.updatedAt > since && pull.updatedAt <= release.departedAt,
    );
    const ids = new Set([
      ...pulls.map((pull) => pull.ticketId),
      ...release.route.flatMap((deploy) =>
        deploy.ticketId === undefined ? [] : [deploy.ticketId],
      ),
    ]);
    release.cargo = [...ids].flatMap((id) => {
      const ticket = tickets.find((t) => t.id === id);
      return ticket ? [{ ticket, pulls: pulls.filter((pull) => pull.ticketId === id) }] : [];
    });
    release.crew = [...new Set(pulls.map((pull) => pull.author.login))].sort();
  });
  return releases;
}

/** The release notes as Markdown, one line per ticket. */
export function changelog(release: Release) {
  const lines = release.cargo.map(
    ({ ticket, pulls }) =>
      `- ${ticket.title} (CVY-${ticket.id}${pulls.map((pull) => `, #${pull.number}`).join('')})`,
  );
  return [`## ${release.name}`, '', ...(lines.length ? lines : ['- No tickets'])].join('\n');
}
