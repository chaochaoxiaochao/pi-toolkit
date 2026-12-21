import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

const cli = fileURLToPath(new URL('../bin/agy-pool', import.meta.url));

function run(...args: string[]) {
  return new Promise<string>((resolve, reject) => {
    execFile(cli, args, { timeout: 25000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || 'Cannot run agy-pool. Check the installation.'));
      else resolve(stdout.trim());
    }).stdin?.end();
  });
}

export default function (pi: ExtensionAPI) {
  pi.registerCommand('agy_pool', {
    description: 'AGY accounts: status | add (save current login) | use [email or number] | remove [email or number]',
    async handler(args, ctx) {
      const [action = 'status', target, ...extra] = args.trim() ? args.trim().split(/\s+/) : [];
      if (!['status', 'add', 'use', 'remove'].includes(action) || extra.length || target?.startsWith('-') ||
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
      }
    },
  });
}
