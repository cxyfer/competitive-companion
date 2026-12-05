import { Sendable } from '../../models/Sendable';
import { TaskBuilder } from '../../models/TaskBuilder';
import { htmlToElement } from '../../utils/dom';
import { Parser } from '../Parser';

export class FastPrepProblemParser extends Parser {
  public getMatchPatterns(): string[] {
    return ['https://www.fastprep.io/problems/*', 'https://fastprep.io/problems/*'];
  }

  public getRegularExpressions(): RegExp[] {
    return [/^https:\/\/(www\.)?fastprep\.io\/problems\/[^/?#]+/];
  }

  public async parse(url: string, html: string): Promise<Sendable> {
    const elem = htmlToElement(html);
    const task = new TaskBuilder('FastPrep').setUrl(url);

    const nameElem = elem.querySelector('article.fp-desc2 h1, h1');
    task.setName(nameElem.textContent.replace(/\s+/g, ' ').trim());

    const company = elem
      .querySelector('article.fp-desc2 .meta .fp-coch, .fp-coch')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
    if (company) {
      task.setCategory(company);
    }

    for (const pre of elem.querySelectorAll('#problem-examples pre.fp-example-code')) {
      const inputs: string[] = [];
      let output: string | null = null;

      for (const line of pre.querySelectorAll('.fp-code-line')) {
        const valueElem = line.querySelector('.fp-code-token-value');
        if (valueElem === null) {
          continue;
        }

        const value = valueElem.textContent;
        const keyword = line.querySelector('.fp-code-token-keyword')?.textContent?.trim();

        if (keyword === 'return') {
          output = value;
        } else {
          inputs.push(value);
        }
      }

      if (output !== null) {
        task.addTest(inputs.join('\n'), output);
      }
    }

    return task.build();
  }
}
