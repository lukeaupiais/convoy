import { useState } from 'react';
import { command, type RuntimeState, type Ticket } from '../../shared/api/runtime';
import { PluginWidget } from './PluginWidget';

/** Panels that enabled plugins add to a ticket; each opens on demand, since it runs the plugin's tool. */
export function TicketPluginPanels({ state, ticket }: { state: RuntimeState; ticket: Ticket }) {
  const project = state.projects.find((item) => item.id === ticket.projectId);
  const plugins = (state.capabilities?.plugins ?? []).filter(
    (plugin) =>
      plugin.enabled &&
      plugin.surfaces?.ticket &&
      (!project?.organizationId || plugin.organizationId === project.organizationId),
  );
  const [open, setOpen] = useState<string[]>([]);
  if (!plugins.length) return null;
  return (
    <section className="ticket-plugin-panels" aria-label="From plugins">
      {plugins.map((plugin) => (
        <details
          key={plugin.id}
          onToggle={(event) => {
            const isOpen = event.currentTarget.open;
            setOpen((ids) => (isOpen ? [...ids, plugin.id] : ids.filter((id) => id !== plugin.id)));
          }}
        >
          <summary>{plugin.surfaces!.ticket!.title}</summary>
          {open.includes(plugin.id) && (
            <PluginWidget
              id={`${plugin.id}:${plugin.digest}:${ticket.id}`}
              load={async () =>
                (await command('openPluginSurface', { pluginId: plugin.id, ticketId: ticket.id }))
                  .result
              }
              call={async (name, args, confirmed) =>
                (
                  await command('callPluginSurfaceTool', {
                    pluginId: plugin.id,
                    ticketId: ticket.id,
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
