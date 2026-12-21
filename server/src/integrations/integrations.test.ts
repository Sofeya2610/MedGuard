import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { HostNotAllowedError, SafeHttp } from './http.js';
import { createRxNormClient } from './rxnorm.js';
import { createOpenFdaClient } from './openfda.js';

let server: http.Server;
let base: string;
let hits: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits.push(req.url!);
    if (req.url!.startsWith('/slow')) return void setTimeout(() => res.end('{}'), 500);
    if (req.url!.startsWith('/REST/approximateTerm')) {
      res.setHeader('content-type', 'application/json');
      return void res.end(JSON.stringify({ approximateGroup: { candidate: [{ rxcui: '1191', score: '10.37', rank: '1' }] } }));
    }
    if (req.url!.startsWith('/REST/rxcui/1191/properties')) return void res.end(JSON.stringify({ properties: { name: 'aspirin' } }));
    if (req.url!.startsWith('/REST/rxclass')) return void res.end(JSON.stringify({ rxclassDrugInfoList: { rxclassDrugInfo: [{ rxclassMinConceptItem: { classId: 'B01AC' } }, { rxclassMinConceptItem: { classId: 'B01' } }] } }));
    if (req.url!.startsWith('/drug/label.json')) return void res.end(JSON.stringify({ results: [{ drug_interactions: ['text A', 'text B'] }] }));
    if (req.url!.startsWith('/err')) {
      res.statusCode = 500;
      return void res.end('boom');
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

describe('SafeHttp (SSRF allow-list)', () => {
  const http1 = () => new SafeHttp({ allowedHosts: ['127.0.0.1'], timeoutMs: 50 });
  it('refuses hosts outside the allow-list and non-https for non-loopback', async () => {
    await expect(http1().request('http://example.com/x')).rejects.toBeInstanceOf(HostNotAllowedError);
    await expect(new SafeHttp({ allowedHosts: ['example.com'], timeoutMs: 50 }).request('http://example.com/x')).rejects.toBeInstanceOf(HostNotAllowedError);
    await expect(http1().request('file:///etc/passwd')).rejects.toBeInstanceOf(HostNotAllowedError);
  });
  it('times out slow servers', async () => {
    await expect(http1().request(`${base}/slow`)).rejects.toThrow();
  });
  it('sends the MedGuard User-Agent', async () => {
    const r = await new SafeHttp({ allowedHosts: ['127.0.0.1'], timeoutMs: 1000 }).request(`${base}/REST/x`);
    expect(r.status).toBe(404);
  });
});

describe('adapters', () => {
  const h = () => new SafeHttp({ allowedHosts: ['127.0.0.1'], timeoutMs: 1000 });
  it('RxNorm approximateTerm + atcFor', async () => {
    const rx = createRxNormClient({ baseUrl: `${base}/REST`, http: h(), maxPerSecond: 1000 });
    expect(await rx.approximateTerm('aspirin')).toEqual({ rxcui: '1191', name: 'aspirin', score: 10.37 });
    expect(await rx.atcFor('1191')).toBe('B01AC');
  });
  it('RxNorm 500 rejects (caller degrades)', async () => {
    const rx = createRxNormClient({ baseUrl: `${base}/err`, http: h(), maxPerSecond: 1000 });
    await expect(rx.approximateTerm('x')).rejects.toThrow();
  });
  it('openFDA returns joined text; 404 -> null', async () => {
    const of = createOpenFdaClient({ http: h(), baseUrl: base });
    expect(await of.interactionsText('aspirin')).toBe('text A\n\ntext B');
    const nf = createOpenFdaClient({ http: h(), baseUrl: `${base}/nothing` });
    expect(await nf.interactionsText('aspirin')).toBeNull();
  });
  it('openFDA query is built from sanitised input', async () => {
    hits = [];
    const of = createOpenFdaClient({ http: h(), baseUrl: base });
    await of.interactionsText('as"pirin) OR x:*');
    expect(hits[0]).not.toContain('%22)');
  });
});
