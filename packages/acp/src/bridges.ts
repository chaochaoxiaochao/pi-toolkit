import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { McpServer, RequestPermissionRequest, SessionUpdate } from '@agentclientprotocol/sdk/unstable';

type Binding = { parameters: object; submit(value: unknown): void };
type BridgeTool = { name: string; description: string; inputSchema: object; call(args: unknown): Promise<string> | string };

// Stateless loopback MCP endpoint for exactly the given Pi tools. No discovery of other Pi tools.
export async function serveTools(prefix: string, tools: BridgeTool[]) {
  const name = prefix + crypto.randomUUID().replaceAll('-', '');
  const secret = `Bearer ${crypto.randomUUID()}`;
  const listed = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  const find = (called: unknown) => tools.find(tool => tool.name === called);
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== secret || req.headers.origin) { res.writeHead(403).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let id = null;
    res.setHeader('Content-Type', 'application/json');
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 2_000_000) throw new Error('Request too large');
        chunks.push(chunk);
      }
      const rpc = JSON.parse(Buffer.concat(chunks).toString());
      if (!server.listening || res.destroyed) return;
      if (rpc.id === undefined) { res.writeHead(202).end(); return; }
      id = rpc.id;
      let result;
      if (rpc.method === 'initialize') result = { protocolVersion: rpc.params.protocolVersion, serverInfo: { name, version: '1' }, capabilities: { tools: {} } };
      else if (rpc.method === 'tools/list') result = { tools: listed };
      else if (rpc.method === 'tools/call' && find(rpc.params.name)) {
        result = { content: [{ type: 'text', text: await find(rpc.params.name)!.call(rpc.params.arguments) }] };
      } else if (rpc.method === 'ping') result = {};
      else throw new Error('Unsupported MCP request');
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    } catch (err) {
      res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32602, message: String(err) } }));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No MCP port');
  const mcp: McpServer = { type: 'http', name, url: `http://127.0.0.1:${address.port}/mcp`, headers: [{ name: 'Authorization', value: secret }] };
  return {
    mcp,
    permission(request: RequestPermissionRequest) {
      const input = request.toolCall.rawInput as Record<string, unknown> | undefined;
      if (input?.ServerName === name && find(input.ToolName)) return request.options.find(o => o.kind === 'allow_once')?.optionId;
    },
    close() { server.close(); server.closeAllConnections(); },
  };
}

export const serveTool = (prefix: string, tool: BridgeTool) => serveTools(prefix, [tool]);

export function serveReport(binding: Binding) {
  return serveTool('herdr_', { name: 'subagent_report', description: 'Submit the complete final task result exactly once.',
    inputSchema: binding.parameters, call(args) { binding.submit(args); return 'Report saved. End the turn now.'; } });
}

export async function herdrChild(pi: ExtensionAPI, directory: string) {
  const task = z.object({ access: z.enum(['read', 'write']), systemPrompt: z.string().min(1), projectTrusted: z.boolean(), tools: z.array(z.string()) })
    .parse(JSON.parse(readFileSync(join(directory, 'task.json'), 'utf8')));
  if (task.projectTrusted === false) throw new Error('ACP requires a trusted workspace');
  let binding: Binding | undefined;
  pi.events.emit('herdr:report-request', { bind(value: Binding) { binding = value; } });
  if (!binding) throw new Error('Herdr report extension unavailable; update Herdr Subagents');
  const tools = nativeTools(task.access, task.tools);
  const bridge = await serveReport(binding);
  const name = `pi-${crypto.randomUUID()}`;
  const folder = join(homedir(), '.gemini', 'config', 'agents');
  const file = join(folder, `${name}.md`);
  const readOnly = task.access === 'read';
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(file, `---\nname: ${name}\ndescription: Delegated Pi task\nmainAgent: true\nsubagent: false\ntools: ${JSON.stringify(tools)}\n---\n${task.systemPrompt}\nUse the ${bridge.mcp.name} MCP server for subagent_report.`, { flag: 'wx', mode: 0o600 });
  } catch (error) { bridge.close(); throw error; }
  return { ...bridge, name, readOnly, close() { bridge.close(); rmSync(file, { force: true }); } };
}

export function nativeTools(access: 'read' | 'write', selected: string[]) {
  // An empty list can restore AGY defaults. The lazy report tool also needs its schema read.
  if (!selected.includes('read')) throw new Error('AGY Herdr Personas must include read');
  const tools = ['read_file'];
  if (access === 'write') {
    if (selected.includes('write')) tools.push('write_file');
    if (selected.includes('edit')) tools.push('edit_file');
    if (selected.includes('bash')) tools.push('run_command', 'manage_task');
  }
  return tools;
}

type WorktreeTool = {
  name: string; description: string; parameters: object;
  call(params: { name: string; base?: string }, ctx: ExtensionContext): Promise<string>;
};

/**
 * Expose the worktree extension's enter_worktree to AGY when that extension answers on `pi.events`.
 * Without it AGY keeps its native git tools and Pi does not switch sessions.
 */
export async function worktreeBridge(pi: ExtensionAPI, ctx: ExtensionContext, onScheduled: () => void) {
  let tool: WorktreeTool | undefined;
  pi.events.emit('worktree:acp-request', { onScheduled, bind(value: WorktreeTool) { tool = value; } });
  if (!tool) return;
  const bound = tool;
  return serveTool('pi_worktree_', { name: bound.name, description: bound.description, inputSchema: bound.parameters,
    call: args => bound.call(args as { name: string; base?: string }, ctx) });
}

type Running = { tool: string; input: object };
type Host = {
  tools: { name: string; description: string; parameters: object; call(params: unknown): string }[];
  /** Undefined lets a command run. Otherwise AGY must not run it, and the text says what came of it. */
  command(command: string, cwd: string, key: string, signal: AbortSignal): Promise<string | undefined>;
  running(calls: Running[]): void;
};

/**
 * Hands AGY's commands and extra tools to an extension that supervises this session and answers on `pi.events`, such as
 * Pi Bot. AGY then starts without permission skipping. Undefined when nobody answers: AGY runs as usual.
 */
export async function hostBridge(pi: ExtensionAPI, cwd: string) {
  let host: Host | undefined;
  pi.events.emit('acp:host-request', { bind(value: Host) { host = value; } });
  if (!host) return;
  const bound = host;
  const bridge = await serveTools('pi_host_', bound.tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters, call: args => tool.call(args) })));
  // AGY ends its turn after a refused command, without telling the model why.
  let refused: string[] = [];
  return {
    mcp: bridge.mcp, close: bridge.close,
    async permission(request: RequestPermissionRequest, signal: AbortSignal) {
      const option = (kind: string) => request.options.find(o => o.kind === kind)?.optionId;
      const input = request.toolCall.rawInput as Record<string, unknown> | undefined;
      const command = input?.CommandLine ?? input?.command;
      if (typeof command !== 'string') return option('allow_once');
      const outcome = await bound.command(command, typeof input?.Cwd === 'string' ? input.Cwd : cwd, request.toolCall.toolCallId, signal);
      if (outcome === undefined) return option('allow_once');
      refused.push(outcome);
      return option('reject_once');
    },
    /** What to tell AGY so that it goes on after commands it could not run itself. */
    next() {
      const text = refused.join('\n');
      refused = [];
      return text ? `${text}\n\n接着把剩下的事做完。` : undefined;
    },
    update(event: SessionUpdate) {
      if (event.sessionUpdate !== 'tool_call') return;
      const tool = { execute: 'bash', edit: 'edit', delete: 'edit', move: 'edit', read: 'read', search: 'grep', fetch: 'fetch_content' }[event.kind as string] ?? 'other';
      const input = event.rawInput as Record<string, unknown> | undefined;
      bound.running([{ tool, input: { command: input?.CommandLine, path: event.locations?.[0]?.path } }]);
    },
    idle() { bound.running([]); },
  };
}
