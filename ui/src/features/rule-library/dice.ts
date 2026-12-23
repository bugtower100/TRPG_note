// Keep the grammar bounded. Imported rules can identify dice, never run code.
const term = String.raw`(?:[1-9]\d{0,2})?d[1-9]\d{0,3}`;
const sum = term + String.raw`(?:[+-](?:${term}|\d{1,4}))?`;
export const dicePattern = String.raw`(?:\(${sum}\)[*×x][1-9]\d{0,2}|${sum}(?:[*×x][1-9]\d{0,2})?)`;
const formula = new RegExp('^' + dicePattern + '$', 'i');

export function rollDice(expression: string, random = Math.random): number | undefined {
  const input = expression.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  if (!formula.test(input)) return;
  const [body, multiplier] = input.replace(/[()]/g, '').split(/[*×x]/);
  let total = 0;
  for (const part of body.split(/(?=[+-])/)) {
    if (!part.includes('d')) {
      total += Number(part);
      continue;
    }
    const [count, sides] = part.replace(/^[+-]/, '').split('d');
    const sign = part.startsWith('-') ? -1 : 1;
    for (let i = 0; i < Number(count || 1); i++) total += sign * (1 + Math.floor(random() * Number(sides)));
  }
  return total * Number(multiplier || 1);
}
