#!/usr/bin/env node
import { createServer } from 'node:http';
import { createRelay } from './relay.mjs';

/** Runs the sign-in relay as a plain Node server. Settings come from the environment (see README). */
const env = process.env;
const origin = (env.RELAY_ORIGIN ?? '').replace(/\/$/, '');
if (!/^https:\/\//.test(origin) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) throw new Error('RELAY_ORIGIN must be the relay’s public HTTPS address.');
const handle = createRelay({
  origin,
  stateKey: env.RELAY_STATE_KEY,
  clients: { google: { clientId: env.RELAY_GOOGLE_CLIENT_ID, clientSecret: env.RELAY_GOOGLE_CLIENT_SECRET } },
  allowedOrigins: (env.RELAY_ALLOWED_ORIGINS ?? '').split(',').map((value) => value.trim()).filter(Boolean),
});
const port = Number(env.RELAY_PORT ?? 4319);
const limit = 64 * 1024;

createServer(async (req, res) => {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw Object.assign(new Error('Too large.'), { status: 413 });
      chunks.push(chunk);
    }
    const request = new Request(`${origin}${req.url}`, { method: req.method, headers: { 'content-type': req.headers['content-type'] ?? '' }, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
    const response = await handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    res.writeHead(error.status ?? 500, { 'content-type': 'text/plain' });
    res.end(error.status ? error.message : 'Something went wrong.');
  }
}).listen(port, env.RELAY_LISTEN_HOST ?? '127.0.0.1', () => console.log(`Sign-in relay on ${port}, serving ${origin}`));
