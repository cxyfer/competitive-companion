import { Sendable } from '../../models/Sendable';
import { TaskBuilder } from '../../models/TaskBuilder';
import { htmlToElement } from '../../utils/dom';
import { request, requestInBackground } from '../../utils/request';
import { Parser } from '../Parser';

export class NowCoderProblemParser extends Parser {
  public getMatchPatterns(): string[] {
    return [
      'https://ac.nowcoder.com/acm/problem/*',
      'https://ac.nowcoder.com/acm/contest/*/*',
      'https://ac.nowcoder.com/pat/*/problem/*',
      'https://www.nowcoder.com/practice/*',
    ];
  }

  public async parse(url: string, html: string): Promise<Sendable> {
    const elem = htmlToElement(html);
    const task = new TaskBuilder('NowCoder').setUrl(url);

    if (url.includes('/practice/')) {
      await this.parsePractice(elem, task);
    } else if (url.includes('/acm/')) {
      await this.parseACMPage(url, elem, task);
    } else {
      this.parsePAT(elem, task);
    }

    return task.build();
  }

  private async parsePractice(elem: Element, task: TaskBuilder): Promise<void> {
    const problemId = extractNowCoderScriptProperty(elem, 'pageInfo', 'problemId');
    if (problemId === null) {
      throw new Error('Could not find problemId on NowCoder practice page');
    }

    const problemUrl = `https://ac.nowcoder.com/acm/problem/${problemId}`;
    this.setAcmProblemMetadata(task, problemId);

    const acmHtml = await requestInBackground(problemUrl);
    this.parseACM(htmlToElement(acmHtml), task);
  }

  private async parseACMPage(url: string, elem: Element, task: TaskBuilder): Promise<void> {
    if (url.includes('/acm/contest/')) {
      const competitionName = extractNowCoderScriptProperty(elem, 'gioInfo', 'competitionName_var');
      if (competitionName !== null) {
        task.setCategory(competitionName);
      }
    }

    if (extractNowCoderScriptProperty(elem, 'pageInfo', 'isPdfContent') === 'true') {
      throw new Error('NowCoder PDF problems are not supported');
    }

    const problemId =
      extractNowCoderScriptProperty(elem, 'pageInfo', 'problemId') ?? /\/acm\/problem\/(\d+)/.exec(url)?.[1] ?? null;

    if (problemId !== null) {
      this.setAcmProblemMetadata(task, problemId);
    }

    if (this.hasAcmProblemDom(elem)) {
      this.parseACM(elem, task);
      return;
    }

    if (problemId === null) {
      throw new Error('Could not parse NowCoder ACM page and no problemId found');
    }

    const acmHtml = await request(`https://ac.nowcoder.com/acm/problem/${problemId}`);
    const acmElem = htmlToElement(acmHtml);
    if (extractNowCoderScriptProperty(acmElem, 'pageInfo', 'isPdfContent') === 'true') {
      throw new Error('NowCoder PDF problems are not supported');
    }
    if (!this.hasAcmProblemDom(acmElem)) {
      throw new Error(`Could not parse NowCoder ACM problem ${problemId}`);
    }

    this.parseACM(acmElem, task);
  }

  private hasAcmProblemDom(elem: Element): boolean {
    return (
      elem.querySelector('.terminal-topic-title') !== null &&
      elem.querySelector('.question-intr > .subject-item-wrap > span:nth-of-type(2)') !== null
    );
  }

  private setAcmProblemMetadata(task: TaskBuilder, problemId: string): void {
    task.setPid(problemId);
    task.setProblemUrl(`https://ac.nowcoder.com/acm/problem/${problemId}`);
  }

  private parseACM(elem: Element, task: TaskBuilder): void {
    task.setName(elem.querySelector('.terminal-topic-title').textContent.trim());

    const timeLimitStr = elem.querySelector('.question-intr > .subject-item-wrap > span').textContent.split('，').pop();
    task.setTimeLimit(parseInt(/(\d+)/.exec(timeLimitStr)[1], 10) * 1000);

    const memoryLimitStr = elem
      .querySelector('.question-intr > .subject-item-wrap > span:nth-of-type(2)')
      .textContent.split('，')
      .pop();
    task.setMemoryLimit(parseInt(/(\d+)/.exec(memoryLimitStr)[1], 10));

    elem.querySelectorAll('.question-oi-bd').forEach(tests => {
      const blocks = tests.querySelectorAll('pre');
      if (blocks.length >= 2) {
        task.addTest(blocks[0].textContent, blocks[1].textContent);
      }
    });
  }

  private parsePAT(elem: Element, task: TaskBuilder): void {
    task.setName(elem.querySelector('.pat-content h3').textContent.trim().split(' (')[0]);

    const limitsStr = elem.querySelector('.pat-content .pat-detail-info').textContent;
    task.setTimeLimit(parseInt(/(\d+) ms/.exec(limitsStr)[1]));
    task.setMemoryLimit(parseInt(/(\d+) KB/.exec(limitsStr)[1], 10) / 1024);

    const blocks = [...elem.querySelectorAll('.module-body h3 > b')]
      .filter(el => el.textContent.includes('子:'))
      .map(el => el.parentElement.nextElementSibling);

    for (let i = 0; i < blocks.length - 1; i += 2) {
      task.addTest(blocks[i].innerHTML, blocks[i + 1].innerHTML);
    }
  }
}

export function extractNowCoderScriptProperty(elem: Element, globalVarName: string, propName: string): string | null {
  const pattern = new RegExp(`window\\.${globalVarName}\\s*=\\s*\\{`);

  for (const script of elem.querySelectorAll('script')) {
    const content = script.textContent ?? '';
    const match = pattern.exec(content);
    if (match === null) {
      continue;
    }

    const objectBlock = extractObjectLiteral(content, match.index + match[0].length - 1);
    if (objectBlock === null) {
      continue;
    }

    const value = readTopLevelProperty(objectBlock, propName);
    if (value !== null) {
      return value;
    }
  }

  return null;
}

function extractObjectLiteral(source: string, openBraceIndex: number): string | null {
  let depth = 0;
  let quote: string | null = null;

  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i];

    if (quote !== null) {
      if (ch === '\\') {
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIndex, i + 1);
      }
    }
  }

  return null;
}

function skipWhitespaceAndComments(source: string, index: number, end: number, skipCommas: boolean = false): number {
  let i = index;
  while (i < end) {
    const ch = source[i];
    if (/\s/.test(ch) || (skipCommas && ch === ',')) {
      i++;
    } else if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < end && source[i] !== '\n') {
        i++;
      }
    } else if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < end && !(source[i] === '*' && source[i + 1] === '/')) {
        i++;
      }
      i += 2;
    } else {
      break;
    }
  }
  return i;
}

function readQuotedString(source: string, start: number, end: number): { value: string; next: number } | null {
  const quote = source[start];
  if (quote !== "'" && quote !== '"') {
    return null;
  }

  let i = start + 1;
  let out = '';
  while (i < end) {
    const ch = source[i];
    if (ch === '\\') {
      i++;
      if (i >= end) {
        break;
      }
      const esc = source[i];
      if (esc === 'u' && i + 4 < end && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 1, i + 5))) {
        out += String.fromCharCode(parseInt(source.slice(i + 1, i + 5), 16));
        i += 5;
        continue;
      }
      const escapes: Record<string, string> = { n: '\n', r: '\r', t: '\t' };
      out += escapes[esc] ?? esc;
      i++;
    } else if (ch === quote) {
      return { value: out, next: i + 1 };
    } else {
      out += ch;
      i++;
    }
  }

  return null;
}

function skipValue(source: string, start: number, end: number): number {
  let i = start;
  let depth = 0;

  while (i < end) {
    const ch = source[i];
    if (ch === "'" || ch === '"') {
      const str = readQuotedString(source, i, end);
      i = str !== null ? str.next : i + 1;
      continue;
    }
    if (ch === '{' || ch === '[' || ch === '(') {
      depth++;
    } else if (ch === '}' || ch === ']' || ch === ')') {
      if (depth === 0) {
        return i;
      }
      depth--;
    } else if (ch === ',' && depth === 0) {
      return i;
    }
    i++;
  }

  return i;
}

function readTopLevelProperty(objectLiteral: string, targetProp: string): string | null {
  let i = 1;
  const end = objectLiteral.length - 1;

  while (i < end) {
    i = skipWhitespaceAndComments(objectLiteral, i, end, true);
    if (i >= end) {
      break;
    }

    let key: string | null = null;
    if (objectLiteral[i] === "'" || objectLiteral[i] === '"') {
      const quotedKey = readQuotedString(objectLiteral, i, end);
      if (quotedKey !== null) {
        key = quotedKey.value;
        i = quotedKey.next;
      }
    } else {
      const start = i;
      while (i < end && /[a-zA-Z0-9_$]/.test(objectLiteral[i])) {
        i++;
      }
      if (i > start) {
        key = objectLiteral.slice(start, i);
      }
    }

    if (key === null) {
      i++;
      continue;
    }

    i = skipWhitespaceAndComments(objectLiteral, i, end);
    if (objectLiteral[i] !== ':') {
      const next = skipValue(objectLiteral, i, end);
      i = next === i ? i + 1 : next;
      continue;
    }

    i = skipWhitespaceAndComments(objectLiteral, i + 1, end);

    let rawValue: string | null = null;
    if (objectLiteral[i] === "'" || objectLiteral[i] === '"') {
      const quotedVal = readQuotedString(objectLiteral, i, end);
      if (quotedVal !== null) {
        rawValue = quotedVal.value;
        i = quotedVal.next;
      }
    } else {
      const start = i;
      i = skipValue(objectLiteral, i, end);
      const token = objectLiteral.slice(start, i).trim();
      if (/^(?:\d+|true|false)$/.test(token)) {
        rawValue = token;
      }
    }

    if (key === targetProp && rawValue !== null) {
      const trimmed = rawValue.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
  }

  return null;
}
