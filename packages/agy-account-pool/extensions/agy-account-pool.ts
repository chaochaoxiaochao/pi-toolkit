import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

const cli = fileURLToPath(new URL('../bin/agy-pool', import.meta.url));
const CACHE_TTL_MS = 5_000;

export const AGY_POOL_SUBCOMMANDS = [
  { name: 'status', description: 'List saved accounts and active quota' },
  { name: 'add', description: 'Save or update the current login' },
  { name: 'use', description: 'Switch to a saved account' },
  { name: 'remove', description: 'Remove a saved account from the pool' },
] as const;

export interface CommandCompletion {
  value: string;
  label: string;
  description?: string;
}

export async function agyPoolArgumentCompletions(
  prefix: string,
  listAccounts: () => Promise<string[]>,
): Promise<CommandCompletion[]> {
  const leading = prefix.trimStart();
  const space = leading.search(/\s/);
  if (space === -1) {
    if (AGY_POOL_SUBCOMMANDS.some(cmd => cmd.name === leading)) return [];
    return AGY_POOL_SUBCOMMANDS
      .filter(cmd => cmd.name.startsWith(leading))
      .map(cmd => ({ value: cmd.name, label: cmd.name, description: cmd.description }));
  }
  const action = leading.slice(0, space);
  if (action !== 'use' && action !== 'remove') return [];
  const rest = leading.slice(space).trimStart();
  if (/\s/.test(rest)) return [];
  const accounts = await listAccounts();
  const query = rest.toLowerCase();
  if (query && accounts.includes(query)) return [];
  return accounts
    .map((email, index) => ({ email, number: String(index + 1) }))
    .filter(({ email, number }) => !query || email.includes(query) || number.startsWith(query))
    .map(({ email, number }) => ({ value: `${action} ${email}`, label: `${number}. ${email}` }));
}

function run(...args: string[]) {
  return new Promise<string>((resolve, reject) => {
    execFile(cli, args, { timeout: 25000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || 'Cannot run agy-pool. Check the installation.'));
      else resolve(stdout.trim());
    }).stdin?.end();
  });
}

export default function (pi: ExtensionAPI) {
  let cachedAccounts: { names: string[]; at: number } | undefined;
  let pendingList: Promise<string[]> | undefined;

  async function listAccounts(): Promise<string[]> {
    const now = Date.now();
    if (cachedAccounts && now - cachedAccounts.at < CACHE_TTL_MS) return cachedAccounts.names;
    pendingList ??= run('list')
      .then(output => {
        const names = output ? output.split('\n').filter(Boolean) : [];
        cachedAccounts = { names, at: Date.now() };
        return names;
      })
      .catch(() => [])
      .finally(() => { pendingList = undefined; });
    return pendingList;
  }

  pi.registerCommand('agy_pool', {
    description: 'AGY accounts: status | add (save current login) | use [email or number] | remove [email or number]',
    getArgumentCompletions: (prefix) => agyPoolArgumentCompletions(prefix, listAccounts),
    async handler(args, ctx) {
      const [action = 'status', target, ...extra] = args.trim() ? args.trim().split(/\s+/) : [];
      if (!AGY_POOL_SUBCOMMANDS.some(cmd => cmd.name === action) || extra.length || target?.startsWith('-') ||
          (target && action !== 'use' && action !== 'remove')) {
        return ctx.ui.notify('Usage: /agy_pool status | add | use [account] | remove [account]', 'error');
      }
      try {
        const argv = [action];
        if (action === 'use' || action === 'remove') {
          let account = target;
          if (!account) {
            const names = await run('list');
            if (!names) return ctx.ui.notify('Run /agy_pool add to save the current login first.', 'warning');
            account = await ctx.ui.select(`AGY: ${action}`, names.split('\n'));
            if (!account) return;
          }
          argv.push(account);
        }
        ctx.ui.notify(await run(...argv), 'info');
      } catch (error) {
        ctx.ui.notify((error as Error).message, 'error');
      } finally {
        cachedAccounts = undefined;
      }
    },
  });
}
