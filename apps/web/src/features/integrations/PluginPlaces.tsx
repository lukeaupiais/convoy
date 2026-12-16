import { command, type InstalledPlugin, type PluginPlace } from '../../shared/api/runtime';
import { countLabel } from '../../shared/lib/number';

const list = (items: (string | false | 0 | undefined)[]) => items.filter(Boolean).join(' · ');

/** What a plugin brings to each place in Convoy, in plain words; places it brings nothing to are left out. */
export function pluginPlaces(
  plugin: InstalledPlugin,
): { place: PluginPlace; label: string; what: string }[] {
  const tools = Object.values(plugin.mcpTools ?? {}).reduce(
    (sum, server) => sum + (server.tools?.length ?? 0),
    0,
  );
  const code = plugin.code;
  const places: { place: PluginPlace; label: string; what: string }[] = [
    {
      place: 'agents',
      label: 'Agents and chats',
      what: list([
        tools && countLabel(tools, 'tool'),
        !tools && plugin.mcpServers.length && countLabel(plugin.mcpServers.length, 'MCP server'),
        plugin.skills.length && countLabel(plugin.skills.length, 'skill'),
        plugin.commands.length && plugin.commands.map((name) => `/${name}`).join(', '),
        plugin.agents.length && countLabel(plugin.agents.length, 'agent'),
        plugin.hooks.length && `hooks (${plugin.hooks.join(', ')})`,
      ]),
    },
    {
      place: 'ticket',
      label: 'Tickets',
      what: plugin.surfaces?.ticket ? `“${plugin.surfaces.ticket.title}” panel on each ticket` : '',
    },
    {
      place: 'run',
      label: 'Workflow runs',
      what: plugin.surfaces?.run ? `“${plugin.surfaces.run.title}” panel on each run` : '',
    },
    {
      place: 'code',
      label: 'Code',
      what: list([
        ...(code?.views ?? []).map((view) => `${view.title} view`),
        code?.commands.length && countLabel(code.commands.length, 'command'),
        code?.languageServers.length &&
          `language server for ${[...new Set(code.languageServers.flatMap((server) => Object.keys(server.extensionToLanguage)))].join(' ')}`,
      ]),
    },
  ];
  return places.filter((item) => item.what);
}

/** "Where it shows up in Convoy": each place the plugin adds to, with its own switch. */
export function PluginPlaces({
  plugin,
  onRun,
}: {
  plugin: InstalledPlugin;
  onRun: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const places = pluginPlaces(plugin);
  if (!places.length) return null;
  return (
    <>
      <h3>Where it shows up in Convoy</h3>
      <dl className="plugin-places">
        {places.map(({ place, label, what }) => {
          const on = plugin.places?.[place] !== false;
          return (
            <div key={place}>
              <dt>{label}</dt>
              <dd>{what}</dd>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`${label} on`}
                className="plugin-switch"
                disabled={!plugin.enabled}
                onClick={() =>
                  void onRun(() =>
                    command('setPluginPlace', { pluginId: plugin.id, place, enabled: !on }),
                  )
                }
              />
            </div>
          );
        })}
      </dl>
    </>
  );
}
