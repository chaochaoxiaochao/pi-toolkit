import type { SessionUpdate } from '@agentclientprotocol/sdk/unstable';

export type AgyQuestion = { question: string; options: string[]; multi: boolean };
type QuestionUI = {
  select(title: string, options: string[], opts: { signal: AbortSignal }): Promise<string | undefined>;
  input(title: string, placeholder: string, opts: { signal: AbortSignal }): Promise<string | undefined>;
};

export function askQuestions(update: SessionUpdate): AgyQuestion[] | undefined {
  if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return;
  const tool = update as typeof update & { name?: unknown; rawInput?: unknown };
  if (tool.name !== 'ask_question' || tool.status !== 'pending') return;
  const input = tool.rawInput as { questions?: unknown } | undefined;
  if (!Array.isArray(input?.questions) || !input.questions.length || input.questions.length > 20) return;
  const questions: AgyQuestion[] = [];
  for (const value of input.questions) {
    if (!value || typeof value !== 'object') return;
    const item = value as { question?: unknown; options?: unknown; is_multi_select?: unknown };
    if (typeof item.question !== 'string' || !item.question.trim() || item.question.length > 8000 ||
      !Array.isArray(item.options) || !item.options.length || item.options.length > 50 ||
      !item.options.every(option => typeof option === 'string' && option.trim() && option.length <= 512) ||
      (item.is_multi_select != null && typeof item.is_multi_select !== 'boolean')) return;
    questions.push({ question: item.question.trim(), options: item.options, multi: item.is_multi_select === true });
  }
  return questions;
}

export function formatAnswers(questions: AgyQuestion[], answers: string[][]) {
  return `Answers to the pending ask_question tool (selected by the user):\n${questions.map((item, index) =>
    `${index + 1}. ${item.question}\nAnswer: ${answers[index].join(', ') || '(none)'}`).join('\n')}`;
}

// RPC clients have select/input dialogs but cannot render a Pi TUI component.
export async function answerQuestions(ui: QuestionUI, questions: AgyQuestion[], signal: AbortSignal) {
  const answers: string[][] = [];
  for (const [index, item] of questions.entries()) {
    const title = `${index + 1}/${questions.length} · ${item.question}`;
    const selected: string[] = [];
    if (item.multi) {
      for (const option of item.options) {
        const choice = await ui.select(`${title} · ${option}`, ['Yes', 'No'], { signal });
        if (!choice) return;
        if (choice === 'Yes') selected.push(option);
      }
    } else {
      const labels = item.options.map((option, i) => `${i + 1}. ${option}`);
      const choice = await ui.select(title, [...labels, 'Other…'], { signal });
      if (!choice) return;
      if (choice !== 'Other…') selected.push(item.options[labels.indexOf(choice)]);
    }
    if (item.multi || !selected.length) {
      const custom = await ui.input(title, item.multi ? 'Additional answer (optional)' : 'Your answer', { signal });
      if (custom === undefined || (!item.multi && !custom.trim())) return;
      if (custom.trim()) selected.push(custom.trim());
    }
    answers.push(selected);
  }
  return formatAnswers(questions, answers);
}
