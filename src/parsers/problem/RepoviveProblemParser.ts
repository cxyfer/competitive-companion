import { Sendable } from '../../models/Sendable';
import { TaskBuilder } from '../../models/TaskBuilder';
import { htmlToElement } from '../../utils/dom';
import { Parser } from '../Parser';

export class RepoviveProblemParser extends Parser {
  public getMatchPatterns(): string[] {
    return [
      'https://repovive.com/contests/*/problems/*',
      'https://repovive.com/problems/classics/*',
      'https://repovive.com/problems/faang/*',
      'https://repovive.com/problems/quant/*',
    ];
  }

  public getRegularExpressions(): RegExp[] {
    return [
      /^https:\/\/repovive\.com\/contests\/[^/]+\/problems\/[^/?#]+/,
      /^https:\/\/repovive\.com\/problems\/(classics|faang|quant)\/[^/?#]+/,
    ];
  }

  public async parse(url: string, html: string): Promise<Sendable> {
    const elem = htmlToElement(html);
    const task = new TaskBuilder('Repovive').setUrl(url);

    task.setName(elem.querySelector('h1').textContent.replace(/\s+/g, ' ').trim());

    const category = this.extractCategory(elem, url);
    if (category) {
      task.setCategory(category);
    }

    for (const span of elem.querySelectorAll('span.font-mono')) {
      const text = span.textContent.replace(/\s+/g, ' ').trim();
      const timeMatch = /^([0-9.]+)\s*(ms|s)$/i.exec(text);
      if (timeMatch !== null) {
        const value = parseFloat(timeMatch[1]);
        task.setTimeLimit(Math.round(timeMatch[2].toLowerCase() === 'ms' ? value : value * 1000));
        continue;
      }
      const memoryMatch = /^([0-9.]+)\s*(MB|GB)$/i.exec(text);
      if (memoryMatch !== null) {
        const value = parseFloat(memoryMatch[1]);
        task.setMemoryLimit(Math.round(memoryMatch[2].toUpperCase() === 'GB' ? value * 1024 : value));
      }
    }

    const cards = [...elem.querySelectorAll('.problem-sample-card')];
    const cardsByLabel = (label: string): Element[] =>
      cards.filter(c => c.querySelector('span.problem-sample-card-title')?.textContent?.trim() === label);

    const isInteractive =
      cardsByLabel('Interaction').length > 0 ||
      [...elem.querySelectorAll('h3')].some(h => h.textContent?.trim() === 'Interactions');
    if (isInteractive) {
      task.setInteractive(true);
    }

    const inputCards = cardsByLabel('Input');
    const outputCards = cardsByLabel('Output');

    const joinPres = (card: Element): string => {
      const blocks = [...card.querySelectorAll('.sample-scroll pre')].map(p => p.textContent.replace(/\n+$/, ''));
      return blocks.length === 0 ? '' : blocks.join('\n') + '\n';
    };

    for (let i = 0; i < Math.min(inputCards.length, outputCards.length); i++) {
      task.addTest(joinPres(inputCards[i]), joinPres(outputCards[i]));
    }

    return task.build();
  }

  private extractCategory(elem: Element, url: string): string {
    const contestMatch = /\/contests\/([^/?#]+)/.exec(url);
    if (contestMatch !== null) {
      const breadcrumb = elem.querySelector(`a[data-slot="breadcrumb-link"][href="/contests/${contestMatch[1]}"]`);
      if (breadcrumb !== null && breadcrumb.textContent.trim()) {
        return breadcrumb.textContent.trim();
      }
    }

    const sectionMatch = /\/problems\/(classics|faang|quant)\//.exec(url);
    if (sectionMatch !== null) {
      const breadcrumb = elem.querySelector(`a[data-slot="breadcrumb-link"][href="/problems/${sectionMatch[1]}"]`);
      if (breadcrumb !== null && breadcrumb.textContent.trim()) {
        return breadcrumb.textContent.trim();
      }
    }

    const pageTitle = elem.querySelector('title')?.textContent?.trim() ?? '';
    const beforePipe = pageTitle.split(' | ')[0];
    const separatorIndex = beforePipe.lastIndexOf(' - ');
    if (separatorIndex !== -1) {
      return beforePipe
        .slice(separatorIndex + 3)
        .replace(/^repovive\s+/i, '')
        .trim();
    }

    return '';
  }
}
