import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { PluginWidget as Widget } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { confirmAction } from '../../shared/ui/ConfirmDialog';
import './plugin-widget.css';

type Message = {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
};

const PROTOCOL = '2026-01-26';
const origin = (value: unknown) =>
  typeof value === 'string' && /^(https|wss):\/\/[A-Za-z0-9.*-]+(:\d+)?$/.test(value)
    ? value
    : null;
const domains = (list?: string[]) => (list ?? []).map(origin).filter(Boolean).join(' ');

/** The MCP Apps default policy, widened only by the origins the widget declares. */
export function widgetPolicy(csp: Widget['csp']) {
  const resources = domains(csp.resourceDomains);
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${resources}`,
    `style-src 'unsafe-inline' ${resources}`,
    `img-src data: blob: ${resources}`,
    `font-src data: ${resources}`,
    `media-src data: blob: ${resources}`,
    `connect-src ${domains(csp.connectDomains) || "'none'"}`,
    `frame-src ${domains(csp.frameDomains) || "'none'"}`,
    `base-uri ${domains(csp.baseUriDomains) || "'none'"}`,
    "object-src 'none'",
    "form-action 'none'",
  ]
    .map((rule) => rule.trim())
    .join('; ');
}

/** The page with its policy as the first thing in its head, so no script runs before it. */
export function widgetDocument(widget: Widget) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${widgetPolicy(widget.csp)}">`;
  const head = /<head[^>]*>/i.exec(widget.html);
  return head
    ? widget.html.slice(0, head.index + head[0].length) +
        meta +
        widget.html.slice(head.index + head[0].length)
    : `<!DOCTYPE html><html><head>${meta}</head><body>${widget.html}</body></html>`;
}

/**
 * Hosts a plugin's MCP Apps page for one tool result. The page runs in a
 * sandboxed frame with an opaque origin: it can't read Convoy's cookies,
 * storage or page, and talks to Convoy only through the messages below.
 */
export function PluginWidget({
  id,
  load,
  call,
  onMessage,
}: {
  /** Changes when the widget is for something else, such as another tool call. */
  id: string;
  load: () => Promise<Widget>;
  /** Runs one of the plugin's tools for the widget; `confirmed` once the person allowed it. */
  call: (name: string, args: unknown, confirmed: boolean) => Promise<unknown>;
  /** Where a message the widget writes for the agent goes; left out where there's no chat. */
  onMessage?: (text: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [widget, setWidget] = useState<Widget | null>(null);
  const [error, setError] = useState('');
  const [height, setHeight] = useState(240);
  const [mode, setMode] = useState<'inline' | 'fullscreen'>('inline');
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    let live = true;
    load()
      .then((value) => live && setWidget(value))
      .catch((caught) => live && setError(errorMessage(caught)));
    return () => {
      live = false;
    };
    // The page is fetched once per widget.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const post = (message: object) =>
    frame.current?.contentWindow?.postMessage({ jsonrpc: '2.0', ...message }, '*');

  useEffect(() => {
    if (!widget) return;
    async function answer(message: Message) {
      const params = message.params ?? {};
      switch (message.method) {
        case 'ui/initialize':
          return {
            protocolVersion: PROTOCOL,
            hostInfo: { name: 'Convoy', version: '1' },
            hostCapabilities: { openLinks: {}, serverTools: {}, logging: {} },
            hostContext: {
              toolInfo: { id, tool: widget!.tool },
              theme: 'light',
              displayMode: modeRef.current,
              availableDisplayModes: ['inline', 'fullscreen'],
              containerDimensions: { maxHeight: 800 },
              locale: navigator.language,
              timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              platform: 'web',
              userAgent: 'Convoy',
            },
          };
        case 'tools/call': {
          // Read-only tools just run; Convoy says when a tool needs the person's yes first.
          const name = String(params.name ?? '');
          try {
            return await call(name, params.arguments ?? {}, false);
          } catch (caught) {
            if (!/Confirm before/.test(errorMessage(caught))) throw caught;
          }
          const allowed = await confirmAction(`${widget!.plugin} wants to run ${name}. Allow it?`, {
            confirmLabel: 'Allow',
            danger: false,
          });
          if (!allowed) throw new Error('You didn’t allow this.');
          return call(name, params.arguments ?? {}, true);
        }
        case 'ui/message': {
          const content = params.content as { type?: string; text?: string } | undefined;
          if (!onMessage) throw new Error('There’s no chat here to send a message to.');
          if (content?.type === 'text' && content.text) onMessage(content.text);
          return {};
        }
        case 'ui/open-link': {
          const url = String(params.url ?? '');
          if (!/^https?:\/\//.test(url)) throw new Error('Only web links can be opened.');
          window.open(url, '_blank', 'noopener,noreferrer');
          return {};
        }
        case 'ui/request-display-mode': {
          const next = params.mode === 'fullscreen' ? 'fullscreen' : 'inline';
          setMode(next);
          return { mode: next };
        }
        case 'ui/update-model-context':
        case 'ping':
          return {};
        default:
          throw Object.assign(new Error('Convoy doesn’t support this yet.'), { code: -32601 });
      }
    }
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow) return;
      const message = event.data as Message;
      if (!message || typeof message !== 'object' || typeof message.method !== 'string') return;
      if (message.method === 'ui/notifications/initialized') {
        post({ method: 'ui/notifications/tool-input', params: { arguments: widget!.arguments } });
        post({ method: 'ui/notifications/tool-result', params: widget!.result as object });
        return;
      }
      if (message.method === 'ui/notifications/size-changed') {
        const next = Number(message.params?.height);
        if (Number.isFinite(next)) setHeight(Math.min(Math.max(next, 60), 800));
        return;
      }
      if (message.id === undefined) return;
      answer(message).then(
        (result) => post({ id: message.id, result }),
        (caught: Error & { code?: number }) =>
          post({
            id: message.id,
            error: { code: caught.code ?? -32000, message: errorMessage(caught) },
          }),
      );
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widget, id]);

  function toggle() {
    const next = mode === 'inline' ? 'fullscreen' : 'inline';
    setMode(next);
    post({ method: 'ui/notifications/host-context-changed', params: { displayMode: next } });
  }

  if (error)
    return (
      <div className="plugin-widget failed" role="note">
        Couldn’t show this widget: {error}
      </div>
    );
  if (!widget) return <div className="plugin-widget loading" aria-busy="true" />;
  const title = widget.tool.title ?? widget.tool.name;
  return (
    <section className={`plugin-widget ${mode}`} aria-label={`${widget.plugin}: ${title}`}>
      <header>
        <strong>{widget.plugin}</strong>
        <span>{title}</span>
        <button type="button" className="secondary" onClick={toggle}>
          {mode === 'inline' ? (
            <Maximize2 size={13} aria-hidden="true" />
          ) : (
            <Minimize2 size={13} aria-hidden="true" />
          )}
          {mode === 'inline' ? 'Full screen' : 'Exit full screen'}
        </button>
      </header>
      <iframe
        ref={frame}
        title={`${widget.plugin} widget`}
        sandbox="allow-scripts allow-forms"
        allow={widget.permissions.clipboardWrite ? 'clipboard-write' : ''}
        srcDoc={widgetDocument(widget)}
        style={mode === 'inline' ? { height } : undefined}
      />
      <footer>
        From the {widget.plugin} plugin · runs in a sandbox and can’t see the rest of Convoy
      </footer>
    </section>
  );
}
