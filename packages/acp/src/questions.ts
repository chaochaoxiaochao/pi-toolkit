import type { SessionUpdate } from '@agentclientprotocol/sdk/unstable';

export type AgyQuestion = { question: string; options: string[]; multi: boolean };
type QuestionUI = {
  select(title: string, options: string[], opts: { signal: AbortSignal }): Promise<string | undefined>;
  confirm(title: string, message: string, opts: { signal: AbortSignal }): Promise<boolean>;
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
      typeof item.is_multi_select !== 'boolean') return;
    questions.push({ question: item.question.trim(), options: item.options, multi: item.is_multi_select });
  }
  return questions;
}

export async function answerQuestions(ui: QuestionUI, questions: AgyQuestion[], signal: AbortSignal) {
  const answers: { question: string; answer: string[] }[] = [];
  for (const [index, item] of questions.entries()) {
    const title = questions.length === 1 ? item.question : `${index + 1}/${questions.length} · ${item.question}`;
    if (item.multi) {
      const selected: string[] = [];
      for (const option of item.options) {
        if (await ui.confirm(title, option, { signal })) selected.push(option);
      }
      answers.push({ question: item.question, answer: selected });
      continue;
    }
    const labels = item.options.map((option, optionIndex) => `${optionIndex + 1}. ${option}`);
    const choice = await ui.select(title, labels, { signal });
    if (!choice) return;
    answers.push({ question: item.question, answer: [item.options[labels.indexOf(choice)]] });
  }
  return `Answers to the pending ask_question tool (selected by the user):\n${answers.map((answer, index) =>
    `${index + 1}. ${answer.question}\nAnswer: ${answer.answer.length ? answer.answer.join(', ') : '(none)'}`).join('\n')}`;
}
