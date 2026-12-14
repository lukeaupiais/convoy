/**
 * Convoy's ticket card as an MCP Apps widget (ui://convoy/ticket.html), shown
 * by Claude, ChatGPT and other MCP Apps hosts when an agent opens a ticket.
 * Self-contained: no network, no external scripts; it draws the tool result.
 */
export const TICKET_WIDGET_URI = 'ui://convoy/ticket.html';

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
:root{color-scheme:light dark;--text:#1d2a44;--muted:#4f5970;--line:#d6cfba;--chip:#efe9da;--accent:#2f5f8a}
@media (prefers-color-scheme:dark){:root{--text:#e9e4d6;--muted:#b3b9c6;--line:#3a4358;--chip:#2a3146;--accent:#8fb3d9}}
body{margin:0;padding:14px 16px;font:14px/1.5 system-ui,-apple-system,sans-serif;color:var(--text);background:transparent}
.top{display:flex;gap:8px;align-items:center;color:var(--muted);font-size:12px}
.id{font-family:ui-monospace,monospace}
.chip{background:var(--chip);border-radius:10px;padding:1px 8px;color:var(--accent)}
h1{font-size:16px;margin:6px 0 8px;font-weight:600}
dl{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;margin:0 0 10px;font-size:13px}
dt{color:var(--muted)}dd{margin:0}
.desc{white-space:pre-wrap;border-top:1px solid var(--line);padding-top:8px;max-height:220px;overflow:auto}
ul{margin:8px 0 0;padding-left:18px;font-size:13px}
.empty{color:var(--muted)}
</style></head><body><div id="card" class="empty">Opening the ticket…</div><script>
let next = 0;
const send = (method, params, id) => parent.postMessage(Object.assign({ jsonrpc: '2.0', method, params }, id ? { id } : {}), '*');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function draw(t) {
  if (!t || !t.id) return;
  const rows = [['Status', t.status], ['Assignee', t.assignee || 'Unassigned'], ['Priority', t.priority], ['Type', t.type], ['Due', t.dueDate]].filter((r) => r[1]);
  card.className = '';
  card.innerHTML = '<div class="top"><span class="id">#' + esc(t.id) + '</span><span>' + esc(t.project) + '</span><span class="chip">' + esc(t.status) + '</span></div>' +
    '<h1>' + esc(t.title) + '</h1><dl>' + rows.map((r) => '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>').join('') + '</dl>' +
    (t.description ? '<div class="desc">' + esc(t.description) + '</div>' : '') +
    (t.subTasks && t.subTasks.length ? '<ul>' + t.subTasks.map((s) => '<li>#' + esc(s.id) + ' ' + esc(s.title) + ' · ' + esc(s.status) + '</li>').join('') + '</ul>' : '') +
    (t.comments && t.comments.length ? '<p class="empty">' + t.comments.length + ' comment' + (t.comments.length === 1 ? '' : 's') + '</p>' : '');
  send('ui/notifications/size-changed', { height: document.documentElement.scrollHeight });
}
addEventListener('message', (event) => {
  const m = event.data || {};
  if (m.method === 'ui/notifications/tool-result') draw(m.params && m.params.structuredContent);
  if (m.id === 1 && m.result) send('ui/notifications/initialized', {});
});
send('ui/initialize', { protocolVersion: '2026-01-26', appCapabilities: {}, clientInfo: { name: 'convoy-ticket', version: '1' } }, ++next);
</script></body></html>`;

export const ticketWidget = {
  uri: TICKET_WIDGET_URI,
  name: 'Convoy ticket',
  mimeType: 'text/html;profile=mcp-app',
  text: html,
  _meta: { ui: { prefersBorder: true } },
};
