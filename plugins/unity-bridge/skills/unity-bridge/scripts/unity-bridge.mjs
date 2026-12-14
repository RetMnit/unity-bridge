#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { connect, discover, request, submit, pollJob, checkedJob, saveBinary, normalizeProject, BridgeError } from './client.mjs';
import { Journal, summarize, budget } from './journal.mjs';

export const VERSION = '0.4.4';

const help = `Unity Bridge ${VERSION} (Node 18+, localhost only)
  unity-bridge list | --version
  unity-bridge health|state|hierarchy|logs|screenshot [options]
  unity-bridge exec --file <snippet.cs | -> | --code "return 42;" [options]
  unity-bridge status|wait|cancel <id> [options]
  unity-bridge recent [--limit <n>] [--project <project-root>]
Options:
  --project <project-root>   Select/verify the exact Unity project
  --url <localhost-origin>  Select an explicit endpoint
  --id <id>                 Stable execution ID (otherwise generated)
  --no-wait                 Submit and return the ID immediately
  --timeout <seconds>       Wait budget, 1..300 (default 60)
  --queue-timeout <seconds> Queue deadline, 1..300 (default 30)
  --limit <n>               Hierarchy/log lines, 1..1000 (default 100)
  --output <path>           Save a binary result without printing base64
  --overwrite               Explicitly permit replacing the output file
  --max-chars <n>           Shorten each printed text field and the logs to about n chars, 200..1000000
Auth: optional UNITY_BRIDGE_TOKEN environment variable.
exec and screenshot jobs are recorded in ~/.unity-bridge/jobs.jsonl (UNITY_BRIDGE_CLI_JOURNAL sets
the file, "off" disables it); each record keeps the snippet's first line as a summary.
with their endpoint: "recent" lists them without contacting Unity, and status/wait/cancel
reuse the recorded project when no --project/--url is given.
Exit codes: 0 success/accepted, 1 rejected/failed, 2 outcome unknown/pending.
--file - reads the snippet from standard input (UTF-8).
Snippets are C# method bodies, not complete classes. Long/async Editor work
must be checked in later calls. A timeout never means a write was cancelled.`;

async function readStdin() {
  if (process.stdin.isTTY) throw new BridgeError('--file - expects the snippet on standard input.');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '');
}
const JOB_ID = /^[A-Za-z0-9_-]{1,80}$/;
export function parse(args) {
  const options = {}, positional = [];
  const values = new Set(['project', 'url', 'id', 'file', 'code', 'timeout', 'queue-timeout', 'limit', 'output', 'max-chars']);
  const flags = new Set(['no-wait', 'overwrite']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) { positional.push(a); continue; }
    const key = a.slice(2);
    if (Object.hasOwn(options, key)) throw new BridgeError(`Duplicate option ${a}`);
    if (flags.has(key)) options[key] = true;
    else if (!values.has(key)) throw new BridgeError(`Invalid option ${a}`);
    else if (args[i + 1] === undefined || args[i + 1].startsWith('--') || !args[i + 1].trim()) throw new BridgeError(`Option ${a} needs a value.`);
    else options[key] = args[++i];
  }
  if (options.limit === undefined && positional[0] === 'recent') options.limit = 20;
  for (const [key, min, max, fallback] of [['timeout', 1, 300, 60], ['queue-timeout', 1, 300, 30], ['limit', 1, 1000, 100], ['max-chars', 200, 1000000, 0]]) {
    if (options[key] === undefined && !fallback) continue;
    const value = options[key] === undefined ? fallback : Number(options[key]);
    if (!Number.isInteger(value) || value < min || value > max) throw new BridgeError(`--${key} must be ${min}..${max}.`);
    options[key] = value;
  }
  return { options, positional };
}
export async function main(args = process.argv.slice(2)) {
  if (!args.length || args.includes('--help')) { console.log(help); return; }
  if (args[0] === '--version' || args[0] === 'version') { console.log(VERSION); return; }
  if (typeof fetch !== 'function') { console.error(JSON.stringify({ error: `Unity Bridge CLI needs Node 18+ (found ${process.version}).` })); process.exitCode = 1; return; }
  let endpoint, queriedId, submittedId, known, maxChars;
  const journal = Journal.forTool('unity-bridge', 'UNITY_BRIDGE_CLI_JOURNAL');
  const warned = new Set();
  const warn = message => { if (message && !warned.has(message)) { warned.add(message); console.error(JSON.stringify({ warning: message })); } };
  const controller = new AbortController();
  const stopWaiting = () => controller.abort();
  process.once('SIGINT', stopWaiting); process.once('SIGTERM', stopWaiting);
  try {
    const { options: o, positional: [command, id, ...extra] } = parse(args);
    maxChars = o['max-chars'];
    if (extra.length || (id && !['status', 'wait', 'cancel'].includes(command))) throw new BridgeError('Unexpected positional argument.');
    if (command === 'list') { console.log(JSON.stringify(await discover({ signal: controller.signal }), null, 2)); return; }
    if (command === 'recent') {
      if (o.url) throw new BridgeError('recent filters by --project only.');
      let jobs = await journal.jobs().catch(error => { warn(`Job journal ${journal.file} could not be read (${error.message}).`); return []; });
      if (o.project) jobs = jobs.filter(job => job.projectPath && normalizeProject(job.projectPath) === normalizeProject(o.project));
      console.log(JSON.stringify({ journal: journal.file, jobs: jobs.slice(0, o.limit), hint: 'Recorded locally, not live: query an ID with status or wait before acting on it.' }, null, 2));
      return;
    }
    if (!['health', 'state', 'hierarchy', 'logs', 'screenshot', 'exec', 'status', 'wait', 'cancel'].includes(command)) throw new BridgeError('Unknown command. Use --help.');
    if (command === 'exec' && (o.file === undefined) === (o.code === undefined)) throw new BridgeError('exec requires exactly one of --file or --code.');
    if (o.id !== undefined && !JOB_ID.test(o.id)) throw new BridgeError('Invalid command ID.');
    if (['status', 'wait', 'cancel'].includes(command)) {
      if (!JOB_ID.test(id || '')) throw new BridgeError('A valid job ID is required.');
      queriedId = id;
      let unreadable;
      known = await journal.find(id).catch(error => { unreadable = error; return undefined; });
      if (!o.project && !o.url && !process.env.UNITY_BRIDGE_URL) {
        // Reuse the target this job was recorded for, so recovery does not depend on remembering it.
        if (unreadable) throw new BridgeError(`Job journal ${journal.file} could not be read (${unreadable.message}). Pass --project or --url for this job.`, { id, exitCode: 1 });
        if (known) endpoint = await connectRecorded(known, controller.signal);
      }
    }
    endpoint ??= await connect({ ...o, signal: controller.signal });
    let result;
    if (command === 'health') result = endpoint;
    else {
      if (endpoint.protocol !== '2') throw new BridgeError('This client requires Unity Bridge 0.2.0/protocol 2. Update the UPM package first.');
      if (command === 'status' || command === 'cancel') {
        try { result = checkedJob(await request(endpoint.url, `/api/jobs/${id}`, { method: command === 'cancel' ? 'DELETE' : 'GET', projectPath: endpoint.projectPath, signal: controller.signal }), id); }
        catch (e) {
          // 409 is a definite refusal (only queued jobs can be cancelled); anything else, 404 included, leaves the outcome unknown.
          if (e.status === 409) throw new BridgeError(e.message, { id, state: 'rejected', executionMayHaveOccurred: true, status: e.status, exitCode: 1 });
          throw new BridgeError(e.message, { id, state: 'unknown', executionMayHaveOccurred: true, status: e.status, exitCode: 2 });
        }
      }
      else if (command === 'wait') result = await pollJob(endpoint.url, id, { timeoutMs: o.timeout * 1000, projectPath: endpoint.projectPath, signal: controller.signal });
      else {
        const jobId = o.id || randomUUID();
        const code = command === 'exec' ? (o.file === '-' ? await readStdin() : o.file ? await readFile(o.file, 'utf8') : o.code) : undefined;
        if (code !== undefined && (!code.trim() || Buffer.byteLength(code, 'utf8') > 900000)) throw new BridgeError('Snippet must be non-empty and below 900 KB.');
        if (['exec', 'screenshot'].includes(command)) {
          const target = { id: jobId, url: endpoint.url, projectPath: endpoint.projectPath };
          // A reused ID already recorded for this project is the same job (deduplicated or a conflict): keep its record.
          if (await journal.has(target).catch(() => false)) { known = target; queriedId = jobId; }
          else {
            submittedId = jobId;
            warn(await journal.note({ event: 'submitted', ...target, operation: command, state: 'unknown', summary: command === 'exec' ? summarize(code) : command }));
          }
        }
        result = await submit(endpoint.url, { operation: command === 'exec' ? 'eval' : command, code, limit: o.limit, queueTimeoutMs: o['queue-timeout'] * 1000 },
          { id: jobId, wait: !o['no-wait'], timeoutMs: o.timeout * 1000, projectPath: endpoint.projectPath, signal: controller.signal, onId: printed => console.error(`Unity Bridge job: ${printed}`) });
      }
      result = await saveBinary(result, o.output, { overwrite: o.overwrite });
    }
    // Record the answer for a new submission, or for a recorded job when it came from the project (or endpoint) it was recorded for.
    const sameTarget = known && (known.projectPath ? Boolean(endpoint.projectPath) && normalizeProject(known.projectPath) === normalizeProject(endpoint.projectPath) : known.url === endpoint.url);
    const tracked = submittedId || (sameTarget && queriedId);
    if (tracked && result.id === tracked) warn(await journal.note({ event: 'state', id: tracked, state: result.state, url: endpoint.url, projectPath: endpoint.projectPath }));
    console.log(JSON.stringify(budget(result, maxChars), null, 2));
    if (['failed', 'cancelled', 'interrupted'].includes(result.state)) process.exitCode = 1;
  } catch (e) {
    const { message, stack, ...details } = e;
    if (queriedId && !details.id) Object.assign(details, { id: queriedId, state: 'unknown', executionMayHaveOccurred: true, exitCode: 2 });
    // A failed new submission is recorded; a failed query or a refused reuse leaves the recorded state alone.
    if (submittedId && details.id === submittedId && details.state)
      warn(await journal.note({ event: 'state', id: submittedId, state: details.state, url: endpoint?.url, projectPath: endpoint?.projectPath }));
    console.error(JSON.stringify(budget({ error: message, endpoint: endpoint?.url, ...details }, maxChars), null, 2));
    process.exitCode = details.exitCode || 1;
  } finally { process.removeListener('SIGINT', stopWaiting); process.removeListener('SIGTERM', stopWaiting); }
}

/** Reach the Editor a recorded job was submitted to: its endpoint if it still serves that project, else rediscover the project. */
async function connectRecorded(known, signal) {
  if (known.url) {
    try { return await connect({ url: known.url, project: known.projectPath || undefined, signal }); }
    catch (error) { if (signal.aborted || !known.projectPath) throw error; }
  }
  return connect({ project: known.projectPath || undefined, signal });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
