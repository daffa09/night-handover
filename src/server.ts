import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { z } from 'zod';
import { createHandover, type Handover } from './handover.ts';
import { type Generate, gemini, type Log, ModelError } from './model.ts';
import { collectSources, Input, shiftOf } from './sources.ts';
import { addTranslations } from './translate.ts';

const file = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const page = file('public/index.html');
const font = readFileSync(new URL('../public/archivo.woff2', import.meta.url));
const { hotel, events } = JSON.parse(file('data/events.json'));
const sample = { hotel, events, proseText: file('data/night-logs.md') };
const lastMorning = events.map((e: { timestamp: string }) => shiftOf(e.timestamp, hotel.timezone)).sort().at(-1);
const mornings = [...new Set(collectSources({ ...sample, morningDate: lastMorning }).sources.map((s) => s.shift))];

export async function buildServer(generate: Generate = gemini, logger = true, cacheDir = process.env.CACHE_DIR ?? '.cache') {
  mkdirSync(cacheDir, { recursive: true });
  const app = Fastify({ logger, bodyLimit: 1_000_000, trustProxy: 'loopback, uniquelocal' });
  await app.register(rateLimit, { max: 60, timeWindow: '1 minute' });

  // The same input gives the same handover, also after a restart, and costs no model quota.
  // shortcut: files are never removed; add a clean-up when this runs for real hotels.
  const running = new Map<string, Promise<Handover>>();
  const saved = (key: string) => join(cacheDir, `${key}.json`);
  const read = async (key: string): Promise<Handover | undefined> =>
    readFile(saved(key), 'utf8').then(JSON.parse).catch(() => undefined);

  app.addHook('onSend', async (_req, reply) => {
    reply.header(
      'content-security-policy',
      "default-src 'none'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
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
  app.get('/style.css', (_req, reply) => reply.type('text/css; charset=utf-8').send(file('public/style.css')));
  app.get('/archivo.woff2', (_req, reply) => reply.type('font/woff2').header('cache-control', 'max-age=604800').send(font));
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
    const key = createHash('sha256').update(JSON.stringify([process.env.VERSION, input])).digest('hex');
    const stored = await read(key);
    let handover = running.get(key);
    if (!stored && !handover) {
      const note: Log = (message, details) => log.info(details, message);
      handover = createHandover(input, generate, note).then((h) => addTranslations(h, generate, note));
      running.set(key, handover);
      const done = () => running.delete(key);
      handover.then((h) => writeFile(saved(key), JSON.stringify(h))).then(done, (e: Error) => {
        done();
        if (!(e instanceof ModelError)) log.error(e, 'handover not saved');
      });
    }
    const result = stored ?? (await handover!);
    log.info({ cached: Boolean(stored), items: result.items.length, warnings: result.warnings }, 'handover sent');
    return result;
  });

  return app;
}

if (process.argv[1] === import.meta.filename) {
  const app = await buildServer();
  await app.listen({ port: z.coerce.number().parse(process.env.PORT ?? 3000), host: '0.0.0.0' });
}
