import { writeFileSync } from 'node:fs';
import { AssistantMessageComponent, SettingsManager, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage } from '@earendil-works/pi-ai';

// Run inside Pi so the test exercises the same renderer and timer lifecycle as a real tool card.
export default function check(pi: ExtensionAPI) {
  pi.on('session_start', () => {
    const settings = SettingsManager.inMemory({ compaction: { keepRecentTokens: 12345 } });
    for (const [provider, api, expected] of [['agy', 'pi-acp', 0], ['other', 'pi-acp', 12345], ['agy', 'other', 12345]] as const) {
      const model = { id: 'fixture', api, provider };
      if (settings.getCompactionSettings(model).keepRecentTokens !== expected) throw new Error('Incorrect compaction scope');
    }
    const component = new AssistantMessageComponent();
    const timers = () => process.getActiveResourcesInfo().filter(name => name === 'Timeout').length;
    const before = timers();
    for (const status of ['in_progress', 'in_progress', 'completed']) {
      const streaming = status !== 'completed';
      const acp = { id: 'timer', title: 'Run command', kind: 'execute', command: 'pwd', status, output: 'test' };
      component.updateContent({ api: 'pi-acp', role: 'assistant', stopReason: streaming ? 'pending' : 'stop',
        content: [{ type: 'text', text: '[Run command]', acp }] } as AssistantMessage, streaming);
      if (!component.render(90).join('').includes('pwd')) throw new Error('Missing native bash card');
    }
    writeFileSync('render-timers.txt', String(timers() - before));
  });
}
