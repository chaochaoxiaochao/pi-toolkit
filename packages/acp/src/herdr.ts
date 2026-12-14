import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { McpServer, RequestPermissionRequest } from '@agentclientprotocol/sdk/unstable';

type Binding = { parameters: object; submit(value: unknown): void };

// Stateless, attempt-scoped MCP endpoint. No discovery of other Pi tools.
export async function serveReport(binding: Binding) {
  const name = 'herdr_' + crypto.randomUUID().replaceAll('-', '');
  const secret = `Bearer ${crypto.randomUUID()}`;
  const tool = { name: 'subagent_report', description: 'Submit the complete final task result exactly once.', inputSchema: binding.parameters };
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== secret || req.headers.origin) { res.writeHead(403).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    let id = null;
    res.setHeader('Content-Type', 'application/json');
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 2_000_000) throw new Error('Report too large');
        chunks.push(chunk);
      }
      const rpc = JSON.parse(Buffer.concat(chunks).toString());
      if (!server.listening || res.destroyed) return;
      if (rpc.id === undefined) { res.writeHead(202).end(); return; }
      id = rpc.id;
      let result;
      if (rpc.method === 'initialize') result = { protocolVersion: rpc.params.protocolVersion, serverInfo: { name, version: '1' }, capabilities: { tools: {} } };
      else if (rpc.method === 'tools/list') result = { tools: [tool] };
      else if (rpc.method === 'tools/call' && rpc.params.name === tool.name) {
        binding.submit(rpc.params.arguments);
        result = { content: [{ type: 'text', text: 'Report saved. End the turn now.' }] };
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
      if (input?.ServerName === name && input.ToolName === tool.name) return request.options.find(o => o.kind === 'allow_once')?.optionId;
    },
    close() { server.close(); server.closeAllConnections(); },
  };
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
