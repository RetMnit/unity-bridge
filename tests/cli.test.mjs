import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs';

const cli = fileURLToPath(new URL('../plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs', import.meta.url));
const json = async relative => JSON.parse(await readFile(new URL(relative, import.meta.url), 'utf8'));

test('every client release manifest carries the CLI version', async () => {
  assert.equal((await json('../package.json')).version, VERSION);
  assert.equal((await json('../plugins/unity-bridge/plugin.json')).version, VERSION);
  assert.equal((await json('../plugins/unity-bridge/.claude-plugin/plugin.json')).version, VERSION);
});

test('both marketplaces list the plugin under its manifest name', async () => {
  const name = (await json('../plugins/unity-bridge/.claude-plugin/plugin.json')).name;
  assert.equal((await json('../plugins/unity-bridge/plugin.json')).name, name);
  for (const catalog of ['../.claude-plugin/marketplace.json', '../.agents/plugins/marketplace.json'])
    assert.ok((await json(catalog)).plugins.some(entry => entry.name === name), catalog);
});

test('cancel refused with 409 is a rejection; an unknown ID stays unknown', async t => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') return res.end(JSON.stringify({ pid: 1, instanceId: 'i', protocol: '2', projectPath: null }));
    if (req.url === '/api/jobs/running') { res.writeHead(409); return res.end(JSON.stringify({ error: 'Only queued jobs can be cancelled.' })); }
    res.writeHead(404); res.end(JSON.stringify({ error: 'Unknown job.' }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const run = args => new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, ...args, '--url', url], { env: { ...process.env, UNITY_BRIDGE_URL: '' } });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', fail);
    child.on('close', code => done({ code, stderr }));
  });
  const refused = await run(['cancel', 'running']);
  assert.equal(refused.code, 1, refused.stderr);
  assert.equal(JSON.parse(refused.stderr).state, 'rejected');
  for (const command of ['cancel', 'status']) {
    const unknown = await run([command, 'gone']);
    assert.equal(unknown.code, 2, unknown.stderr);
    assert.equal(JSON.parse(unknown.stderr).state, 'unknown');
  }
});

test('an option never swallows the next option or an empty value', async () => {
  const { parse } = await import('../plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs');
  assert.equal(parse(['exec', '--file', '-']).options.file, '-');
  assert.throws(() => parse(['exec', '--file', '--no-wait']), /needs a value/);
  assert.throws(() => parse(['health', '--project', '']), /needs a value/);
  assert.throws(() => parse(['health', '--bogus', 'x']), /Invalid option/);
});

test('exec --file - submits the UTF-8 snippet read from standard input', async t => {
  const posted = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') return res.end(JSON.stringify({ pid: 1, instanceId: 'i', protocol: '2', projectPath: null }));
    if (req.method === 'POST') { posted.push(JSON.parse(raw)); res.writeHead(202); return res.end(JSON.stringify({ id: posted.at(-1).id, state: 'queued' })); }
    res.end(JSON.stringify({ id: 'stdin-job', state: 'succeeded', result: '立方体', logs: [] }));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const snippet = 'var name = "立方体";\nreturn name;\n';
  const result = await new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, 'exec', '--file', '-', '--url', url, '--id', 'stdin-job'], { env: { ...process.env, UNITY_BRIDGE_URL: '' } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', fail);
    child.on('close', code => done({ code, stdout, stderr }));
    child.stdin.end('﻿' + snippet);
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].code, snippet);
  assert.equal(JSON.parse(result.stdout).result, '立方体');
});
