/// <reference types="jest" />
import { Task } from '../src/models/Task';
import { FastPrepProblemParser } from '../src/parsers/problem/FastPrepProblemParser';

interface TestNode {
  kind: 'element' | 'text';
  tagName?: string;
  id?: string;
  classes?: Set<string>;
  text?: string;
  children: TestNode[];
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source']);

function decodeEntities(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function collectText(node: TestNode): string {
  if (node.kind === 'text') {
    return node.text ?? '';
  }
  return node.children.map(collectText).join('');
}

function matchesSimpleSelector(node: TestNode, selector: string): boolean {
  if (node.kind !== 'element') {
    return false;
  }

  let remaining = selector.trim();
  const tagMatch = /^[a-zA-Z0-9-]+/.exec(remaining);
  if (tagMatch !== null) {
    if (node.tagName !== tagMatch[0].toLowerCase()) {
      return false;
    }
    remaining = remaining.slice(tagMatch[0].length);
  }

  for (const idMatch of remaining.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if (node.id !== idMatch[1]) {
      return false;
    }
  }

  for (const classMatch of remaining.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!node.classes?.has(classMatch[1])) {
      return false;
    }
  }

  return true;
}

function findDescendants(root: TestNode, parts: string[]): TestNode[] {
  const results: TestNode[] = [];

  const visit = (node: TestNode, partIndex: number): void => {
    for (const child of node.children) {
      if (child.kind !== 'element') {
        continue;
      }

      if (matchesSimpleSelector(child, parts[partIndex])) {
        if (partIndex === parts.length - 1) {
          results.push(child);
        } else {
          visit(child, partIndex + 1);
        }
      }

      visit(child, partIndex);
    }
  };

  visit(root, 0);
  return [...new Set(results)];
}

class TestElement {
  private readonly node: TestNode;

  public constructor(node: TestNode) {
    this.node = node;
  }

  public get textContent(): string {
    return collectText(this.node);
  }

  public querySelectorAll(selector: string): TestElement[] {
    const matched: TestNode[] = [];
    for (const group of selector.split(',')) {
      const parts = group.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) {
        continue;
      }
      for (const node of findDescendants(this.node, parts)) {
        if (!matched.includes(node)) {
          matched.push(node);
        }
      }
    }
    return matched.map(node => new TestElement(node));
  }

  public querySelector(selector: string): TestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function parseHtml(html: string): TestElement {
  const root: TestNode = { kind: 'element', tagName: 'html', classes: new Set(), children: [] };
  const stack: TestNode[] = [root];
  const tokenRegex = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;

  for (const match of html.matchAll(tokenRegex)) {
    const [, closeTag, openTag, rawAttrs, text] = match;

    if (closeTag) {
      const lower = closeTag.toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === lower) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    if (openTag) {
      const lower = openTag.toLowerCase();
      const idMatch = /\bid=(?:"([^"]*)"|'([^']*)')/i.exec(rawAttrs);
      const classMatch = /\bclass=(?:"([^"]*)"|'([^']*)')/i.exec(rawAttrs);
      const classes = new Set((classMatch?.[1] ?? classMatch?.[2] ?? '').split(/\s+/).filter(Boolean));
      const node: TestNode = {
        kind: 'element',
        tagName: lower,
        id: idMatch?.[1] ?? idMatch?.[2],
        classes,
        children: [],
      };
      stack[stack.length - 1].children.push(node);

      const selfClosing = rawAttrs.trimEnd().endsWith('/') || VOID_TAGS.has(lower);
      if (!selfClosing) {
        stack.push(node);
      }
      continue;
    }

    if (text !== undefined) {
      stack[stack.length - 1].children.push({
        kind: 'text',
        text: decodeEntities(text),
        children: [],
      });
    }
  }

  return new TestElement(root);
}

class TestDOMParser {
  public parseFromString(html: string): { documentElement: TestElement } {
    return { documentElement: parseHtml(html) };
  }
}

function buildFastPrepHtml(options: {
  title: string;
  company?: string;
  examples?: Array<{ inputs: Array<[string, string]>; output: string }>;
}): string {
  const companyHtml = options.company
    ? `<span class="fp-coch"><span class="inline-flex"><img alt="${options.company} logo" /></span>${options.company}</span>`
    : '';

  const examplesHtml =
    options.examples !== undefined
      ? `<section id="problem-examples">${options.examples
          .map(
            (ex, idx) => `<div class="fp-ex">
              <div class="fp-example-code-shell">
                <h3 class="fp-example-caption">Example ${idx + 1}</h3>
                <pre class="fp-example-code"><code>${ex.inputs
                  .map(
                    ([name, val]) =>
                      `<span class="fp-code-line"><span class="fp-code-token-identifier">${name}</span><span class="fp-code-token-operator"> = </span><span class="fp-code-token-value">${val}</span></span>`,
                  )
                  .join(
                    '',
                  )}<span class="fp-code-line"><span class="fp-code-token-keyword">return</span><span class="fp-code-token-operator"> = </span><span class="fp-code-token-value">${ex.output}</span></span></code></pre>
              </div>
            </div>`,
          )
          .join('')}</section>`
      : '';

  return `<!DOCTYPE html>
<html>
<body>
  <article class="fp-desc2">
    <header class="hd">
      <div class="fp-problem-title-row"><h1>${options.title}</h1></div>
      <div class="meta">${companyHtml}<span class="fp-diff med">Medium</span></div>
    </header>
    ${examplesHtml}
  </article>
</body>
</html>`;
}

beforeAll(() => {
  (globalThis as any).DOMParser = TestDOMParser;
});

describe('FastPrepProblemParser', () => {
  const parser = new FastPrepProblemParser();

  test('matches FastPrep problem URLs and ignores non-problem pages', () => {
    const regexes = parser.getRegularExpressions();
    const excluded = parser.getExcludedRegularExpressions();
    const matches = (url: string): boolean => regexes.some(r => r.test(url)) && !excluded.some(r => r.test(url));

    expect(matches('https://www.fastprep.io/problems/stripe-request-routing-system')).toBe(true);
    expect(matches('https://fastprep.io/problems/stripe-request-routing-system?tab=description')).toBe(true);
    expect(matches('https://www.fastprep.io/problems/')).toBe(false);
    expect(matches('https://www.fastprep.io/problems')).toBe(false);
    expect(matches('https://www.fastprep.io/stripe-interview')).toBe(false);
  });

  test('parses single-parameter problem with company group and decoded HTML entities', async () => {
    const url = 'https://www.fastprep.io/problems/stripe-request-routing-system';
    const html = buildFastPrepHtml({
      title: 'Request Routing System',
      company: 'Stripe',
      examples: [
        {
          inputs: [['commands', '[&quot;REGISTER us-west 38 -122 100&quot;]']],
          output: '[&quot;OK&quot;]',
        },
        {
          inputs: [['commands', '[&quot;DISTANCE 0 0 0 0&quot;]']],
          output: '[&quot;0&quot;]',
        },
      ],
    });

    const result = (await parser.parse(url, html)) as Task;

    expect(result.name).toBe('Request Routing System');
    expect(result.group).toBe('FastPrep - Stripe');
    expect(result.url).toBe(url);
    expect(result.timeLimit).toBe(1000);
    expect(result.memoryLimit).toBe(1024);
    expect(result.tests).toEqual([
      { input: '["REGISTER us-west 38 -122 100"]\n', output: '["OK"]\n' },
      { input: '["DISTANCE 0 0 0 0"]\n', output: '["0"]\n' },
    ]);
  });

  test('parses multi-parameter problem with each parameter value on its own line', async () => {
    const url = 'https://www.fastprep.io/problems/stripe-maximum-game-score-fixed-jumps';
    const html = buildFastPrepHtml({
      title: 'Maximum Game Score with Fixed Forward Jumps',
      company: 'Stripe',
      examples: [
        {
          inputs: [
            ['gameVal', '[2,-3,4,6,1]'],
            ['k', '2'],
          ],
          output: '7',
        },
      ],
    });

    const result = (await parser.parse(url, html)) as Task;

    expect(result.name).toBe('Maximum Game Score with Fixed Forward Jumps');
    expect(result.group).toBe('FastPrep - Stripe');
    expect(result.tests).toEqual([{ input: '[2,-3,4,6,1]\n2\n', output: '7\n' }]);
  });

  test('falls back to FastPrep group when company badge is absent and handles problems without examples', async () => {
    const url = 'https://www.fastprep.io/problems/millennium-clean-the-tape';
    const html = buildFastPrepHtml({
      title: 'Clean the Tape',
    });

    const result = (await parser.parse(url, html)) as Task;

    expect(result.name).toBe('Clean the Tape');
    expect(result.group).toBe('FastPrep');
    expect(result.tests).toEqual([]);
  });
});
