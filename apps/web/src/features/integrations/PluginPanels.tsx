import { useState } from 'react';
import { command, type RuntimeState } from '../../shared/api/runtime';
import { PluginWidget } from './PluginWidget';

type Place = { ticketId: number } | { workflowRunId: string };

/**
 * Panels that enabled plugins add to a ticket or a workflow run (extensions.dev.convoy.surfaces).
 * Each opens on demand, since opening runs the plugin's tool.
 */
export function PluginPanels({
  state,
  projectId,
  place,
}: {
  state: RuntimeState;
  projectId: string;
  place: Place;
}) {
  const kind = 'ticketId' in place ? 'ticket' : 'run';
  const key = 'ticketId' in place ? place.ticketId : place.workflowRunId;
  const project = state.projects.find((item) => item.id === projectId);
  const plugins = (state.capabilities?.plugins ?? []).filter(
    (plugin) =>
      plugin.enabled &&
      plugin.places?.[kind] !== false &&
      plugin.surfaces?.[kind] &&
      (!project?.organizationId || plugin.organizationId === project.organizationId),
  );
  const [open, setOpen] = useState<string[]>([]);
  if (!plugins.length) return null;
  return (
    <section className="plugin-panels" aria-label="From plugins">
      {plugins.map((plugin) => (
        <details
          key={plugin.id}
          onToggle={(event) => {
            const isOpen = event.currentTarget.open;
            setOpen((ids) => (isOpen ? [...ids, plugin.id] : ids.filter((id) => id !== plugin.id)));
          }}
        >
          <summary>{plugin.surfaces![kind]!.title}</summary>
          {open.includes(plugin.id) && (
            <PluginWidget
              id={`${plugin.id}:${plugin.digest}:${kind}:${key}`}
              load={async () =>
                (await command('openPluginSurface', { pluginId: plugin.id, ...place })).result
              }
              call={async (name, args, confirmed) =>
                (
                  await command('callPluginSurfaceTool', {
                    pluginId: plugin.id,
                    ...place,
                    name,
                    arguments: args as Record<string, unknown>,
                    confirmed,
                  })
                ).result
              }
            />
          )}
        </details>
      ))}
    </section>
  );
}
