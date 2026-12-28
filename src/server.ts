import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { z } from 'zod';
import { createHandover, type Handover } from './handover.ts';
import { type Generate, gemini, ModelError } from './model.ts';
import { collectSources, Input, shiftOf } from './sources.ts';

const file = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const page = file('public/index.html');
const { hotel, events } = JSON.parse(file('data/events.json'));
const sample = { hotel, events, proseText: file('data/night-logs.md') };
const lastMorning = events.map((e: { timestamp: string }) => shiftOf(e.timestamp, hotel.timezone)).sort().at(-1);
const mornings = [...new Set(collectSources({ ...sample, morningDate: lastMorning }).sources.map((s) => s.shift))];

export async function buildServer(generate: Generate = gemini, logger = true) {
  const app = Fastify({ logger, bodyLimit: 1_000_000, trustProxy: 'loopback, uniquelocal' });
  await app.register(rateLimit, { max: 60, timeWindow: '1 minute' });

  // The same input gives the same handover, and a repeated request costs no model quota.
  // shortcut: in memory, lost on restart; use a table when more than one instance runs.
  const cache = new Map<string, Promise<Handover>>();

  app.addHook('onSend', async (_req, reply) => {
    reply.header(
      'content-security-policy',
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    reply.header('x-content-type-options', 'nosniff');
  });

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    if (error instanceof ModelError) {
      req.log.error({ reason: error.message }, 'handover failed');
      return reply.code(502).send({ error: 'No handover was generated.', details: [error.message] });
    }
    const status = error.statusCode ?? 500;
    if (status >= 500) req.log.error(error);
    return reply.code(status).send({ error: status >= 500 ? 'Something went wrong on the server.' : error.message });
  });

  app.get('/', (_req, reply) => reply.type('text/html; charset=utf-8').send(page));
  app.get('/app.js', (_req, reply) => reply.type('text/javascript; charset=utf-8').send(file('public/app.js')));
  app.get('/sample', () => ({ ...sample, mornings: mornings.filter(Boolean).sort() }));
  app.get('/health', () => ({ status: 'ok' }));

  app.post('/handover', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const parsed = Input.safeParse(req.body);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
      req.log.warn({ details }, 'input rejected');
      return reply.code(400).send({ error: 'The input is not valid.', details });
    }
    const input = parsed.data;
    const log = req.log.child({ hotel: input.hotel.id, morning: input.morningDate });
    const key = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const cached = cache.get(key);
    const handover = cached ?? createHandover(input, generate, (message, details) => log.info(details, message));
    if (!cached) {
      cache.set(key, handover);
      handover.catch(() => cache.delete(key));
      if (cache.size > 100) cache.delete(cache.keys().next().value!);
    }
    const result = await handover;
    log.info({ cached: Boolean(cached), items: result.items.length, warnings: result.warnings }, 'handover sent');
    return result;
  });

  return app;
}

if (process.argv[1] === import.meta.filename) {
  const app = await buildServer();
  await app.listen({ port: z.coerce.number().parse(process.env.PORT ?? 3000), host: '0.0.0.0' });
}
