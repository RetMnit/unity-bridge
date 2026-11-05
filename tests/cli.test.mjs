import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs';

const cli = fileURLToPath(new URL('../plugins/unity-bridge/skills/unity-bridge/scripts/unity-bridge.mjs', import.meta.url));
// Every CLI run writes its journal to a private temporary file, never the user's home.
const journalDir = await mkdtemp(path.join(tmpdir(), 'unity-cli-test-'));
after(() => rm(journalDir, { recursive: true, force: true }));
let journalCount = 0;
const freshJournal = () => path.join(journalDir, `jobs-${++journalCount}.jsonl`);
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
    const child = spawn(process.execPath, [cli, ...args, '--url', url], { env: { ...process.env, UNITY_BRIDGE_URL: '', UNITY_BRIDGE_CLI_JOURNAL: freshJournal(), NODE_NO_WARNINGS: '1' } });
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
    const child = spawn(process.execPath, [cli, 'exec', '--file', '-', '--url', url, '--id', 'stdin-job'], { env: { ...process.env, UNITY_BRIDGE_URL: '', UNITY_BRIDGE_CLI_JOURNAL: freshJournal(), NODE_NO_WARNINGS: '1' } });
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

function runCli(args, { journal = freshJournal(), input = '' } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, ...args], { env: { ...process.env, UNITY_BRIDGE_URL: '', UNITY_BRIDGE_CLI_JOURNAL: journal, NODE_NO_WARNINGS: '1' } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', fail);
    child.on('close', code => done({ code, stdout, stderr }));
    child.stdin.end(input);
  });
}

async function fakeEditor(t, jobs) {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') return res.end(JSON.stringify({ pid: 1, instanceId: 'i', protocol: '2', projectPath: null }));
    const [status, body] = jobs(req, raw && JSON.parse(raw));
    res.writeHead(status);
    res.end(JSON.stringify(body));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('exec is journaled; recent and status find it without a target, bounded by --max-chars', async t => {
  const url = await fakeEditor(t, req => req.method === 'POST' ? [202, { id: 'kept', state: 'queued' }]
    : req.method === 'DELETE' ? [409, { error: 'Only queued jobs can be cancelled.' }]
    : [200, { id: 'kept', state: 'running', result: 'r'.repeat(400), logs: ['l'.repeat(150), 'm'.repeat(150)] }]);
  const journal = freshJournal();
  const submitted = await runCli(['exec', '--code', 'var a = 1;\nreturn a;', '--url', url, '--id', 'kept', '--no-wait'], { journal });
  assert.equal(submitted.code, 0, submitted.stderr);
  let [job] = JSON.parse((await runCli(['recent'], { journal })).stdout).jobs;
  assert.deepEqual([job.id, job.operation, job.state, job.url, job.summary], ['kept', 'exec', 'queued', url, 'var a = 1;']);

  const status = await runCli(['status', 'kept', '--max-chars', '200'], { journal });
  assert.equal(status.code, 0, status.stderr);
  const shown = JSON.parse(status.stdout);
  assert.equal(shown.truncated.result, 400);
  assert.deepEqual(shown.logs, ['…[1 earlier lines omitted]', 'm'.repeat(150)]);

  assert.equal((await runCli(['cancel', 'kept'], { journal })).code, 1);
  [job] = JSON.parse((await runCli(['recent'], { journal })).stdout).jobs;
  assert.equal(job.state, 'running', 'a refused cancel leaves the recorded state alone');
});

test('read-only inspections are not journaled; an unwritable journal only warns', async t => {
  const url = await fakeEditor(t, (req, sent) => req.method === 'POST' ? [202, { id: sent.id, state: 'queued' }] : [200, { id: req.url.split('/').pop(), state: 'succeeded', result: 'ok', logs: [] }]);
  const journal = freshJournal();
  assert.equal((await runCli(['hierarchy', '--url', url, '--id', 'h1'], { journal })).code, 0);
  assert.deepEqual(JSON.parse((await runCli(['recent'], { journal })).stdout).jobs, []);
  const blocker = freshJournal();
  await writeFile(blocker, 'a file');
  const result = await runCli(['exec', '--code', 'return 1;', '--url', url, '--id', 'x'], { journal: path.join(blocker, 'jobs.jsonl') });
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /could not be updated/);
});

async function projectEditor(t, projectPath, jobs) {
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/health') return res.end(JSON.stringify({ pid: 2, instanceId: 'p', protocol: '2', projectPath }));
    const [status, body] = jobs(req, raw && JSON.parse(raw));
    res.writeHead(status);
    res.end(JSON.stringify(body));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('recovery uses the recorded endpoint when the project is not discoverable', async t => {
  const project = path.join(tmpdir(), 'Not A Discovered Project');
  const url = await projectEditor(t, project, (req, sent) => req.method === 'POST' ? [202, { id: sent.id, state: 'queued' }] : [200, { id: 'rec', state: 'succeeded', result: 'ok' }]);
  const journal = freshJournal();
  assert.equal((await runCli(['exec', '--code', 'return 1;', '--url', url, '--project', project, '--id', 'rec', '--no-wait'], { journal })).code, 0);
  const status = await runCli(['status', 'rec'], { journal });
  assert.equal(status.code, 0, status.stderr);
  assert.equal(JSON.parse(status.stdout).result, 'ok');
  assert.equal(JSON.parse((await runCli(['recent', '--project', project], { journal })).stdout).jobs[0].state, 'succeeded');
});

test('a refused reuse of a recorded ID keeps the original record; an invalid ID is never recorded', async t => {
  const url = await fakeEditor(t, (req, sent) => req.method === 'POST'
    ? (sent.code === 'return 1;' ? [202, { id: sent.id, state: 'queued' }] : [409, { error: 'Job ID reused with different content.' }])
    : [200, { id: 'reused', state: 'succeeded', result: '1' }]);
  const journal = freshJournal();
  assert.equal((await runCli(['exec', '--code', 'return 1;', '--url', url, '--id', 'reused'], { journal })).code, 0);
  assert.equal((await runCli(['exec', '--code', 'return 2;', '--url', url, '--id', 'reused'], { journal })).code, 1);
  assert.equal((await runCli(['exec', '--code', 'return 3;', '--url', url, '--id', 'bad id'], { journal })).code, 1);
  const jobs = JSON.parse((await runCli(['recent'], { journal })).stdout).jobs;
  assert.equal(jobs.length, 1);
  assert.deepEqual([jobs[0].summary, jobs[0].state], ['return 1;', 'succeeded']);
});

test('an unreadable journal asks for a target; "off" records nothing; --max-chars bounds errors', async t => {
  const unreadable = freshJournal();
  await mkdir(unreadable);
  const status = await runCli(['status', 'some-job'], { journal: unreadable });
  assert.equal(status.code, 1);
  assert.match(JSON.parse(status.stderr).error, /could not be read.*Pass --project or --url/);
  const recent = await runCli(['recent'], { journal: unreadable });
  assert.equal(recent.code, 0);
  assert.match(recent.stderr, /could not be read/);

  const url = await fakeEditor(t, () => [400, { error: 'x'.repeat(5000) }]);
  const failed = await runCli(['exec', '--code', 'return 1;', '--url', url, '--max-chars', '200'], { journal: 'off' });
  assert.equal(failed.code, 1);
  const error = JSON.parse(failed.stderr.slice(failed.stderr.indexOf('{')));
  assert.equal(error.truncated.error, 5000);
  assert.doesNotMatch(failed.stderr, /warning/);
});

test('the no-Editor explanation keeps the adapter-recognised wording and transport flag', async () => {
  const { connect } = await import('../plugins/unity-bridge/skills/unity-bridge/scripts/client.mjs');
  const empty = await mkdtemp(path.join(tmpdir(), 'unity-no-editors-'));
  const closed = http.createServer();
  await new Promise(done => closed.listen(0, '127.0.0.1', done));
  const port = closed.address().port;
  await new Promise(done => closed.close(done));
  try {
    await assert.rejects(connect({ directory: empty, fallbackUrl: `http://127.0.0.1:${port}` }),
      error => /^No matching Editor: no running Unity Editor was discovered/.test(error.message) && error.transport === true);
  } finally { await rm(empty, { recursive: true, force: true }); }
});
