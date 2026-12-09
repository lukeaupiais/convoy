import { useEffect, useState } from 'react';
import {
  command,
  RuntimeApiError,
  type RuntimeState,
  type RuntimeCommandInputMap,
} from '../../shared/api/runtime';
import type { SkillCatalogue, SkillScope, SkillRoot } from '../../../../../packages/contracts/src';
import './skill-directories.css';
import { SkillSaveRecovery } from '../library';
import { Select } from '../../shared/ui/Select';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import { errorMessage } from '../../shared/lib/error';
import { savedVersionLabel } from '../../shared/lib/saved-version';

export function SkillDirectories({ state }: { state: RuntimeState }) {
  const [catalogue, setCatalogue] = useState<SkillCatalogue>({ roots: [], sources: [] });
  const [scope, setScope] = useState<SkillScope>('personal');
  const [runnerId, setRunnerId] = useState('');
  // Which action is running, so its button can say so.
  const [pending, setPending] = useState<'' | 'add' | 'copy' | 'other'>('');
  const busy = pending !== '';
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [provisionId, setProvisionId] = useState(() => crypto.randomUUID());
  const [recoveryTarget, setRecoveryTarget] = useState<
    RuntimeCommandInputMap['inspectSkillMutation'] | null
  >(null);
  const organizationId = state.activeContext?.organizationId;
  const canManage = state.memberships?.some(
    (membership) =>
      membership.organizationId === organizationId &&
      membership.scope.kind === 'organization' &&
      membership.state === 'active' &&
      membership.principal.kind === 'user' &&
      membership.principal.userId === state.currentUser?.id &&
      membership.roles.some((role) => ['owner', 'admin'].includes(role)),
  );
  async function refresh() {
    const { result } = await command('catalogueSkills', {});
    setCatalogue(result);
  }
  async function updatePolicy(
    root: SkillRoot,
    change: Pick<RuntimeCommandInputMap['updateSkillRoot'], 'readable' | 'writable' | 'trusted'>,
  ) {
    setPending('other');
    setError('');
    try {
      await command('updateSkillRoot', {
        rootId: root.id,
        expectedRevision: root.revision,
        ...change,
      });
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
      await refresh().catch(() => {});
    } finally {
      setPending('');
    }
  }
  useEffect(() => {
    setCatalogue({ roots: [], sources: [] });
    void refresh().catch((e) => setError(errorMessage(e)));
  }, [organizationId, state.activeContext?.userId]);
  return (
    <section className="skill-directories" aria-label="Skill directories">
      <h2>
        Skill directories
        <span className="settings-heading-actions">
          <button
            type="button"
            className={`settings-link${adding ? ' is-quiet' : ''}`}
            aria-expanded={adding}
            onClick={() => setAdding(!adding)}
          >
            Add directory
          </button>
        </span>
      </h2>
      {error && <p role="alert">{error}</p>}
      <div className="skill-directory-list">
        {!catalogue.roots.length && (
          <p className="muted">
            No skill directories yet. Add one to load skills from a folder on a runner.
          </p>
        )}
        {catalogue.roots.map((root) => (
          <details key={root.id} className="disclosure runtime-details">
            <summary>
              <span className="environment-row-name">{root.path}</span>
              <span className="environment-row-meta">
                {root.scope[0].toUpperCase() + root.scope.slice(1)}
              </span>
            </summary>
            <dl>
              <div>
                <dt>Runner</dt>
                <dd>
                  {state.runners.find((runner) => runner.id === root.runnerId)?.name ??
                    'Unavailable runner'}
                </dd>
              </div>
              <div>
                <dt>Runs as</dt>
                <dd>{root.executionIdentity}</dd>
              </div>
              <div>
                <dt>Access</dt>
                <dd>
                  {!root.readable
                    ? 'Reads disabled'
                    : root.writable
                      ? 'Read and write'
                      : 'Read only'}
                </dd>
              </div>
              {root.projectId && (
                <div>
                  <dt>Project</dt>
                  <dd>
                    {state.projects.find((project) => project.id === root.projectId)?.name ??
                      'Unavailable project'}
                  </dd>
                </div>
              )}
            </dl>
            {root.manageable && (
              <details className="disclosure skill-directory-policy">
                <summary>Access policy</summary>
                <div className="skill-directory-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        root.trusted ||
                        (await confirmAction(
                          `Trust the reviewed instructions and resources in ${root.path} for ${root.executionIdentity}?`,
                          { confirmLabel: 'Trust', danger: false },
                        ))
                      )
                        void updatePolicy(root, { trusted: !root.trusted });
                    }}
                  >
                    {root.trusted ? 'Revoke trust' : 'Review and trust'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !root.readable ||
                        (await confirmAction(
                          'Stop reading from this directory? Agents won’t be able to save new versions from it or use the ones already saved.',
                          { confirmLabel: 'Disable reads' },
                        ))
                      )
                        void updatePolicy(root, { readable: !root.readable });
                    }}
                  >
                    {root.readable ? 'Disable reads' : 'Enable reads'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void updatePolicy(root, { writable: !root.writable })}
                  >
                    {root.writable ? 'Make read-only' : 'Allow editing'}
                  </button>
                </div>
              </details>
            )}
            {root.manageable && (
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={async () => {
                  if (
                    !(await confirmAction(
                      'Remove this skill directory? Its files and saved versions are kept.',
                      { confirmLabel: 'Remove' },
                    ))
                  )
                    return;
                  setPending('other');
                  setError('');
                  try {
                    await command('unregisterSkillRoot', {
                      rootId: root.id,
                      expectedRevision: root.revision,
                    });
                    await refresh();
                  } catch (e) {
                    setError(errorMessage(e));
                  } finally {
                    setPending('');
                  }
                }}
              >
                Unregister directory
              </button>
            )}
          </details>
        ))}
      </div>
      {adding && (
        <div className="environment-add">
          <form
            className="runtime-form"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              setPending('add');
              setError('');
              try {
                await command('registerSkillRoot', {
                  scope,
                  runnerId,
                  path: String(form.get('path')),
                  executionIdentity: String(form.get('executionIdentity')),
                  projectId: scope === 'project' ? String(form.get('projectId')) : undefined,
                  writable: form.get('writable') === 'on',
                  relevancePath: String(form.get('relevanceDirectory') || '') || undefined,
                  trusted: form.get('trusted') === 'on',
                });
                setAdding(false);
                await refresh();
              } catch (e) {
                setError(errorMessage(e));
              } finally {
                setPending('');
              }
            }}
          >
            <label>
              Scope
              <Select
                aria-label="Directory scope"
                value={scope}
                disabled={busy}
                onChange={(event) => setScope(event.target.value as SkillScope)}
              >
                <option value="personal">Personal</option>
                <option value="project">Project</option>
                {canManage && <option value="organization">Organization</option>}
              </Select>
            </label>
            <label>
              Runner
              <Select
                aria-label="Directory runner"
                required
                value={runnerId}
                disabled={busy}
                onChange={(event) => setRunnerId(event.target.value)}
              >
                <option value="">Choose a runner</option>
                {state.runners.map((runner) => (
                  <option key={runner.id} value={runner.id}>
                    {runner.name}
                  </option>
                ))}
              </Select>
            </label>
            {scope === 'project' && (
              <label>
                Project
                <Select name="projectId" required disabled={busy}>
                  <option value="">Choose a project</option>
                  {state.projects
                    .filter((project) =>
                      state.runners
                        .find((runner) => runner.id === runnerId)
                        ?.projectIds.includes(project.id),
                    )
                    .map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                </Select>
              </label>
            )}
            <label>
              Directory
              <input
                name="path"
                aria-label="Skill directory path"
                placeholder={
                  scope === 'project' ? '/repository/.agents/skills' : '/home/user/.agents/skills'
                }
                required
                disabled={busy}
              />
            </label>
            <label>
              Runs as
              <input name="executionIdentity" placeholder="uid:1000" required disabled={busy} />
            </label>
            <p className="muted">
              The user ID on the runner that skills run as. The runner must allow that user to use
              this directory. Personal directories belong to your signed-in Convoy user.
            </p>
            <label className="skill-directory-check">
              <input name="writable" type="checkbox" disabled={busy} />
              Allow editing
            </label>
            <label className="skill-directory-check">
              <input name="trusted" type="checkbox" required disabled={busy} />I trust skills in
              this directory to run as this user.
            </label>
            {scope === 'project' && (
              <details>
                <summary>Directory relevance</summary>
                <label>
                  Applies below
                  <input name="relevanceDirectory" placeholder="Repository root" disabled={busy} />
                </label>
              </details>
            )}
            <button className="primary" disabled={busy}>
              {pending === 'add' ? 'Adding…' : 'Add directory'}
            </button>
          </form>
        </div>
      )}
      {catalogue.roots.some((root) => root.writable) &&
        !!state.capabilities?.skillSnapshots?.length && (
          <div className="skill-directory-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => {
                setProvisioning(!provisioning);
                setProvisionId(crypto.randomUUID());
                setRecoveryTarget(null);
              }}
            >
              Copy a saved version to a runner
            </button>
          </div>
        )}
      {recoveryTarget && (
        <SkillSaveRecovery
          target={recoveryTarget}
          disabled={busy}
          onError={setError}
          onResolved={() => {
            setRecoveryTarget(null);
            setProvisionId(crypto.randomUUID());
            setError(
              'Checked the earlier copy. Look in the destination folder before copying again.',
            );
            void refresh().catch((e) => setError(errorMessage(e)));
          }}
        />
      )}
      {provisioning && (
        <form
          className="runtime-form"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            setPending('copy');
            setError('');
            try {
              await command('provisionSkillSnapshot', {
                snapshotId: String(form.get('snapshotId')),
                targetRootId: String(form.get('rootId')),
                relativeDirectory: String(form.get('directory')),
                trusted: true,
                requestId: provisionId,
              });
              setProvisioning(false);
              await refresh();
            } catch (e) {
              if (
                (e instanceof RuntimeApiError && e.code === 'UNCERTAIN') ||
                /uncertain|inspection required/i.test(errorMessage(e))
              )
                setRecoveryTarget({
                  rootId: String(form.get('rootId')),
                  relativeDirectory: String(form.get('directory')),
                });
              setError(errorMessage(e));
            } finally {
              setPending('');
            }
          }}
        >
          <label>
            Saved version
            <Select name="snapshotId" required disabled={busy || !!recoveryTarget}>
              {state.capabilities?.skillSnapshots?.map((snapshot) => (
                <option key={snapshot.id} value={snapshot.id}>
                  {savedVersionLabel(snapshot)}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Destination
            <Select name="rootId" required disabled={busy || !!recoveryTarget}>
              {catalogue.roots
                .filter((root) => root.writable)
                .map((root) => (
                  <option key={root.id} value={root.id}>
                    {state.runners.find((runner) => runner.id === root.runnerId)?.name ??
                      'Unavailable runner'}{' '}
                    · {root.path}
                  </option>
                ))}
            </Select>
          </label>
          <label>
            Folder
            <input
              name="directory"
              required
              pattern="[a-zA-Z0-9][a-zA-Z0-9._-]*"
              disabled={busy || !!recoveryTarget}
            />
          </label>
          <label className="skill-directory-check">
            <input type="checkbox" required disabled={busy || !!recoveryTarget} />I reviewed this
            saved version and its destination.
          </label>
          <p className="muted">
            Creates an independent folder on the destination runner. Later source edits are not
            copied automatically.
          </p>
          <button className="primary" disabled={busy || !!recoveryTarget}>
            {pending === 'copy' ? 'Copying…' : 'Copy saved version'}
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy || !!recoveryTarget}
            onClick={() => setProvisioning(false)}
          >
            Cancel
          </button>
        </form>
      )}
    </section>
  );
}
