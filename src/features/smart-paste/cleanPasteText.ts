// Keep explicit structure ahead of line-length heuristics. Clipboard text has
// no reliable flag distinguishing PDF line wraps from intentional newlines.
const blockStart = /^(?:#{1,6}\s|>|[-+*]\s|[•●○◆▪‣■]|[-*_]{3,}$|第[一二三四五六七八九十百零〇\d]+[卷章节幕场部]|【|[“「『]|[（(][\d一二三四五六七八九十]+[）)]|(?:\d+|[一二三四五六七八九十]+)[、.．)）]|[a-z][.)]\s)/i;
const stats = /^(?:(?:STR|DEX|CON|INT|WIS|CHA|SIZ|APP|POW|EDU|HP|MP|SAN|MOV|DB|AC|DC|CR)\b|(?:力量|敏捷|体质|体型|外貌|智力|意志|教育|幸运|生命值?|魔法值?|理智值?|移动力?|护甲|技能|伤害加值)\s*[:：+\-\d])/i;
const field = /^[^，。！？：:\n]{1,12}[:：]/u;
const skillScores = /^[\p{Script=Han}（）()]{1,12}\s*\d{1,3}[%％]/u;
const sentenceEnd = /[。！？…；：.!?;:][”’」』）)\]"']*$/u;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}，。、：！？“”「」『』（）]/u;

function structured(line: string) {
  return blockStart.test(line) || stats.test(line) || skillScores.test(line) || field.test(line) || /[\t|]/.test(line);
}

function wraps(left: string, right: string, continuing: boolean) {
  if (structured(left) || structured(right) || sentenceEnd.test(left)) return false;
  if (/[，、,（(“「\u00ad]$/.test(left) || /^[，。！？、；：,.!?）)」”]/.test(right)) return true;
  if (/[a-z]{3}-$/i.test(left) && /^[a-z]/.test(right)) return true;
  if (cjk.test(left)) return continuing || left.length >= 8 || /[的了和与在将被从向到把是却着]$/.test(left) || /^的/.test(right);
  return left.split(/\s+/).length >= 4 && /^[a-z]/.test(right);
}

function joinLine(left: string, right: string) {
  if (left.endsWith('\u00ad') || (/[a-z]{3}-$/i.test(left) && /^[a-z]/.test(right))) {
    return left.slice(0, -1) + right;
  }
  const glue = cjk.test(left.slice(-1) + right[0]) || /[-(/]$/.test(left) || /^[,.!?;:)]/.test(right);
  return left + (glue ? '' : ' ') + right;
}

export function cleanPasteText(text: string, mergeAll = false) {
  const lines = text.replace(/\r\n?|\u2028/g, '\n').replace(/[\f\u2029]/g, '\n\n')
    .replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ').split('\n');
  const paragraphs: string[] = [];
  let previous = '';
  let hardBreak = false;
  let continuing = false;
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) {
      hardBreak = true;
      continue;
    }
    if (!structured(line)) {
      line = line.replace(/ +(?=[，。！？、；：）])/g, '');
      if (/\p{Script=Han} \p{Script=Han} \p{Script=Han}/u.test(line)) {
        line = line.replace(/(\p{Script=Han}) (?=\p{Script=Han})/gu, '$1');
      }
    } else {
      line = line.replace(/ +(?=：)/g, '');
    }
    const last = paragraphs.length - 1;
    const indented = /^(?: {2}|\t|\u3000)/.test(raw);
    continuing = last >= 0 && (mergeAll || (!hardBreak && !indented && wraps(previous, line, continuing)));
    if (continuing) {
      paragraphs[last] = joinLine(paragraphs[last], line);
    } else {
      paragraphs.push(line);
    }
    previous = line;
    hardBreak = / {2,}$/.test(raw);
  }
  return paragraphs.join('\n').replace(/\u00ad/g, '');
}
