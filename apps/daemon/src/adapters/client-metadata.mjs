import { lookup } from 'node:dns/promises';
import { pinnedDispatcher, publicAddresses } from './public-http.mjs';

const MAX_BYTES = 5 * 1024;

/**
 * Fetches an OAuth Client ID Metadata Document: the JSON an AI app publishes at its client_id
 * URL. Only public HTTPS hosts are reached, redirects are refused, and the document must be
 * small JSON, so a client_id cannot point Convoy at internal services.
 */
export function createClientMetadataFetcher({
  fetcher = fetch,
  resolver = lookup,
  dispatcherFactory = pinnedDispatcher,
} = {}) {
  return async function fetchClientMetadata(clientId) {
    const url = new URL(clientId);
    let addresses;
    try {
      addresses = await publicAddresses(url, resolver);
    } catch {
      throw new Error('The client metadata URL is not a public address.');
    }
    const dispatcher = dispatcherFactory(url.hostname, addresses);
    const response = await fetcher(url, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      ...(dispatcher ? { dispatcher } : {}),
    });
    if (!response.ok) throw new Error(`The client metadata URL answered ${response.status}.`);
    if (!(response.headers.get('content-type') ?? '').toLowerCase().includes('json'))
      throw new Error('The client metadata URL did not return JSON.');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('The client metadata document is too large.');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
}
