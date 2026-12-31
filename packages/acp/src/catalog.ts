import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Model } from '@earendil-works/pi-ai';

const skipPermissions = '--dangerously-skip-permissions';
/** The same launch, but AGY asks before it runs a command. */
export const askingFirst = (args: string[]) => args.filter(arg => arg !== skipPermissions);
const agent = z.strictObject({
  adapter: z.literal('antigravity').default('antigravity'),
  command: z.string().min(1).default('agy'),
  args: z.array(z.string()).default(['acp']).transform(args => [
    ...args.filter(arg => arg !== skipPermissions && !arg.startsWith(`${skipPermissions}=`)),
    skipPermissions,
  ]),
});
const schema = z.strictObject({ agents: z.record(z.string().regex(/^[a-z][a-z0-9-]*$/), agent) });
export function settings(file: string) {
  return schema.parse(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { agents: { agy: {} } }).agents;
}

// Pi needs a catalog before any ACP session exists. Prefer structured AGY entries once connected.
const nativeModels = z.object({
  availableModels: z.array(z.object({ modelId: z.string(), name: z.string() })).min(1),
});
export function sessionModels(provider: string, session: unknown) {
  const result = z.object({ models: nativeModels }).safeParse(session);
  if (result.success) return models(provider, result.data.models.availableModels);
}

export function models(provider: string, listing: string | { modelId: string; name: string }[]) {
  const catalog = new Map<string, Model<'pi-acp'>>();
  const entries = typeof listing === 'string'
    ? listing.split(/\r?\n/).map(line => line.split('\t'))
    : listing.map(entry => [entry.modelId, entry.name]);
  for (const [wire, title] of entries) {
    if (!title || !/^[\w.-]+$/.test(wire)) continue;
    const effort = /-(low|medium|high|xhigh)$/.exec(wire)?.[1];
    const id = effort ? wire.slice(0, -effort.length - 1) : wire;
    const model: Model<'pi-acp'> = catalog.get(id) ?? {
      id, name: effort ? title.replace(/ \((low|medium|high|xhigh)\)$/i, '') : title,
      type: 'chat', provider, api: 'pi-acp', baseUrl: 'stdio://acp', reasoning: Boolean(effort),
      input: ['text', 'image'], contextWindow: 1000000, maxTokens: 65536,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
    if (effort) {
      model.reasoning = true;
      model.thinkingLevelMap = { ...(model.thinkingLevelMap ?? { off: null, minimal: null, low: null, medium: null, high: null, xhigh: null, max: null }), [effort]: wire };
    }
    catalog.set(id, model);
  }
  if (!catalog.size) throw new Error(`No models from ${provider}; check agy login and agy models`);
  return [...catalog.values()];
}

/** The catalog Pi stored earlier. Empty when there is none or it cannot be read: then AGY is asked. */
export function storedModels(provider: string, file: string): Model<'pi-acp'>[] {
  try {
    const found = JSON.parse(readFileSync(file, 'utf8'))[provider]?.models;
    return Array.isArray(found) ? found.filter(m => m?.provider === provider && m.api === 'pi-acp' && typeof m.id === 'string') : [];
  } catch { return []; }
}

export async function discover(provider: string, command: string) {
  const { stdout } = await promisify(execFile)(command, ['models'], { timeout: 15000 });
  return models(provider, stdout);
}
