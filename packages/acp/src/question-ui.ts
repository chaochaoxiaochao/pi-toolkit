import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Input, matchesKey, stripTerminalSequences, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { formatAnswers, type AgyQuestion } from './questions.ts';

export function questionDialog(ui: ExtensionContext['ui'], questions: AgyQuestion[], signal: AbortSignal) {
  if (signal.aborted) return;
  return ui.custom<string | undefined>((tui, theme, keys, done) => {
    const rows = questions.map(q => ({ ...q, cursor: 0, selected: new Set<number>(), custom: '' }));
    const input = new Input({ prompt: '  > ', placeholder: 'Your answer' });
    let page = 0;
    let editing = false;
    let focused = false;
    const cancel = () => done(undefined);
    signal.addEventListener('abort', cancel, { once: true });
    const clean = (s: string) => stripTerminalSequences(s).replace(/[\x00-\x1f\x7f]/g, ' ');
    function next() {
      if (page < rows.length - 1) { page++; return; }
      const missing = rows.findIndex(row => !row.multi && !row.selected.size);
      if (missing >= 0) { page = missing; return; }
      done(formatAnswers(questions, rows.map(row => [...row.options, row.custom].filter((_, i) => row.selected.has(i)))));
    }
    function handle(data: string) {
      const row = rows[page];
      const last = row.options.length;
      const confirm = keys.matches(data, 'tui.select.confirm');
      if (keys.matches(data, 'tui.select.cancel')) return cancel();
      if (editing) {
        if (!confirm) return input.handleInput(data);
        const value = input.getValue().trim();
        if (!value) return;
        row.custom = value;
        if (!row.multi) row.selected.clear();
        row.selected.add(last);
        editing = input.focused = false;
        return next();
      }
      if (matchesKey(data, 'left')) page = Math.max(0, page - 1);
      else if (matchesKey(data, 'right')) page = Math.min(rows.length - 1, page + 1);
      else if (keys.matches(data, 'tui.select.up')) row.cursor = (row.cursor + last) % (last + 1);
      else if (keys.matches(data, 'tui.select.down')) row.cursor = (row.cursor + 1) % (last + 1);
      else if (confirm || matchesKey(data, 'space')) {
        if (row.cursor === last) {
          if (!confirm && row.selected.delete(last)) return;
          input.setValue(row.custom);
          editing = true;
          input.focused = focused;
        } else if (row.multi) {
          if (confirm) return next();
          if (!row.selected.delete(row.cursor)) row.selected.add(row.cursor);
        } else {
          row.selected.clear();
          row.selected.add(row.cursor);
          if (confirm) next();
        }
      }
    }
    return {
      get focused() { return focused; },
      set focused(value: boolean) { focused = value; input.focused = editing && value; },
      dispose() { signal.removeEventListener('abort', cancel); },
      invalidate() { input.invalidate(); },
      handleInput(data: string) { handle(data); tui.requestRender(); },
      render(width: number) {
        const row = rows[page];
        const lines = wrapTextWithAnsi(theme.fg('accent', `${page + 1}/${rows.length} · ${clean(row.question)}`), width);
        const choices = [...row.options, `Other…${row.selected.has(row.options.length) ? ' ' + row.custom : ''}`];
        const count = Math.max(3, Math.min(10, tui.terminal.rows - lines.length - 5));
        const start = Math.max(0, Math.min(row.cursor - Math.floor(count / 2), choices.length - count));
        choices.slice(start, start + count).forEach((option, i) => {
          const current = i + start === row.cursor;
          const mark = row.selected.has(i + start) ? '✓' : row.multi ? '□' : '○';
          const label = `${current ? '›' : ' '} ${mark} ${clean(option)}`;
          if (current) lines.push(...wrapTextWithAnsi(theme.fg('accent', label), width));
          else lines.push(truncateToWidth(label, width));
        });
        if (editing) lines.push(...input.render(width));
        const action = page === rows.length - 1 ? 'submit' : 'next';
        const hint = `${editing ? '' : '↑↓ move · Space select · ←→ question · '}Enter ${action} · Esc cancel`;
        lines.push(...wrapTextWithAnsi(theme.fg('dim', hint), width));
        return lines;
      },
    };
  }, { blocked: { kind: 'question', message: 'Answer AGY questions' } });
}
