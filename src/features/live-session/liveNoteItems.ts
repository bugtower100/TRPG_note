interface Question {
  text: string;
  done: boolean;
}

// Old sessions stored plain lines. Keep tasks in the same field, readable in Markdown exports.
export function readQuestions(value: string): Question[] {
  if (!value) return [];
  return value.split(/\r?\n/).map(line => {
    const prefix = /^- \[([ xX])\] ?/.exec(line);
    return prefix ? { text: line.slice(prefix[0].length), done: prefix[1] !== ' ' } : { text: line, done: false };
  });
}

export function writeQuestions(questions: Question[]) {
  return questions.map(item => `- [${item.done ? 'x' : ' '}] ${item.text}`).join('\n');
}

export function remainingQuestions(value: string) {
  return readQuestions(value).filter(item => !item.done && item.text.trim()).map(item => item.text).join('\n').trim();
}
