/// <reference types="jest" />
import { Contest } from '../src/models/Contest';
import { Sendable } from '../src/models/Sendable';
import { Task } from '../src/models/Task';
import { TaskBuilder } from '../src/models/TaskBuilder';
import { NowCoderContestParser } from '../src/parsers/contest/NowCoderContestParser';
import { NowCoderProblemParser } from '../src/parsers/problem/NowCoderProblemParser';
import { request, requestInBackground, requiredPermissions } from '../src/utils/request';

jest.mock('../src/utils/request', () => {
  const actual = jest.requireActual('../src/utils/request');
  return {
    ...actual,
    request: jest.fn(),
    requestInBackground: jest.fn(),
  };
});

interface TestNode {
  kind: 'element' | 'text';
  tagName?: string;
  classes?: Set<string>;
  rawAttrs?: string;
  text?: string;
  parent?: TestElement;
  children: TestNode[];
}

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'wbr',
]);

class TestElement {
  private readonly node: TestNode;

  public constructor(node: TestNode) {
    this.node = node;
  }

  public get tagName(): string {
    return (this.node.tagName ?? '').toUpperCase();
  }

  public get textContent(): string {
    return collectText(this.node);
  }

  public get innerHTML(): string {
    return this.node.children.map(serializeNode).join('');
  }

  public get parentElement(): TestElement | null {
    return this.node.parent ?? null;
  }

  public get nextElementSibling(): TestElement | null {
    const parent = this.node.parent;
    if (!parent) {
      return null;
    }

    const siblings = parent.node.children.filter(c => c.kind === 'element');
    const idx = siblings.indexOf(this.node);
    if (idx === -1 || idx + 1 >= siblings.length) {
      return null;
    }

    return new TestElement(siblings[idx + 1]);
  }

  public getNode(): TestNode {
    return this.node;
  }

  public querySelector(selector: string): TestElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  public querySelectorAll(selector: string): TestElement[] {
    const groups = selector
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const seen = new Set<TestNode>();
    const results: TestElement[] = [];

    for (const group of groups) {
      for (const el of querySingleSelector(this.node, group)) {
        if (!seen.has(el.getNode())) {
          seen.add(el.getNode());
          results.push(el);
        }
      }
    }

    return results;
  }
}

function collectText(node: TestNode): string {
  if (node.kind === 'text') {
    return node.text ?? '';
  }
  return node.children.map(collectText).join('');
}

function serializeNode(node: TestNode): string {
  if (node.kind === 'text') {
    return node.text ?? '';
  }
  const tag = node.tagName ?? 'div';
  const attrs = node.rawAttrs ? ` ${node.rawAttrs}` : '';
  if (VOID_TAGS.has(tag)) {
    return `<${tag}${attrs}>`;
  }
  return `<${tag}${attrs}>${node.children.map(serializeNode).join('')}</${tag}>`;
}

function parseHtml(html: string): TestElement {
  const root: TestNode = { kind: 'element', tagName: 'html', classes: new Set(), children: [] };
  const stack: TestNode[] = [root];
  let i = 0;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      pushText(stack[stack.length - 1], html.slice(i));
      break;
    }

    if (lt > i) {
      pushText(stack[stack.length - 1], html.slice(i, lt));
    }

    if (html.startsWith('<!--', lt)) {
      const endComment = html.indexOf('-->', lt + 4);
      i = endComment === -1 ? html.length : endComment + 3;
      continue;
    }

    if (html.startsWith('<!', lt)) {
      const endDecl = html.indexOf('>', lt + 2);
      i = endDecl === -1 ? html.length : endDecl + 1;
      continue;
    }

    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) {
      break;
    }

    const rawTag = html.slice(lt + 1, gt).trim();
    i = gt + 1;

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().toLowerCase();
      while (stack.length > 1) {
        const popped = stack.pop();
        if (popped?.tagName === closeName) {
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const cleanTag = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = cleanTag.search(/\s/);
    const tagName = (spaceIdx === -1 ? cleanTag : cleanTag.slice(0, spaceIdx)).toLowerCase();
    const rawAttrs = spaceIdx === -1 ? '' : cleanTag.slice(spaceIdx + 1).trim();

    if (tagName === 'html') {
      continue;
    }

    const classes = extractClasses(rawAttrs);
    const parentNode = stack[stack.length - 1];
    const elementNode: TestNode = {
      kind: 'element',
      tagName,
      classes,
      rawAttrs,
      parent: new TestElement(parentNode),
      children: [],
    };
    parentNode.children.push(elementNode);

    if (tagName === 'script' || tagName === 'style') {
      const closePattern = new RegExp(`</${tagName}\\s*>`, 'i');
      const closeMatch = closePattern.exec(html.slice(i));
      if (closeMatch !== null) {
        pushText(elementNode, html.slice(i, i + closeMatch.index));
        i += closeMatch.index + closeMatch[0].length;
      }
      continue;
    }

    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(elementNode);
    }
  }

  return new TestElement(root);
}

function pushText(parent: TestNode, text: string): void {
  if (text.length > 0) {
    parent.children.push({ kind: 'text', text, children: [] });
  }
}

function extractClasses(rawAttrs: string): Set<string> {
  const match = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(rawAttrs);
  const classStr = match?.[1] ?? match?.[2] ?? '';
  return new Set(classStr.split(/\s+/).filter(Boolean));
}

function matchesSimpleSelector(node: TestNode, selector: string): boolean {
  if (node.kind !== 'element') {
    return false;
  }

  const nthMatch = /:nth-of-type\((\d+)\)$/.exec(selector);
  const baseSelector = nthMatch !== null ? selector.slice(0, nthMatch.index) : selector;

  if (nthMatch !== null) {
    const targetIndex = parseInt(nthMatch[1], 10);
    const siblings = (node.parent?.getNode().children ?? []).filter(
      c => c.kind === 'element' && c.tagName === node.tagName,
    );
    if (siblings[targetIndex - 1] !== node) {
      return false;
    }
  }

  const parts = baseSelector.split('.').filter((_, idx) => idx === 0 || baseSelector.includes('.'));
  const tagPart = baseSelector.startsWith('.') ? '' : parts[0];
  const classParts = baseSelector.startsWith('.') ? baseSelector.slice(1).split('.') : parts.slice(1);

  if (tagPart && node.tagName !== tagPart.toLowerCase()) {
    return false;
  }

  for (const cls of classParts) {
    if (cls && !node.classes?.has(cls)) {
      return false;
    }
  }

  return true;
}

function collectDescendants(node: TestNode, out: TestNode[]): void {
  for (const child of node.children) {
    if (child.kind === 'element') {
      out.push(child);
      collectDescendants(child, out);
    }
  }
}

function querySingleSelector(rootNode: TestNode, selector: string): TestElement[] {
  const tokens = selector
    .replace(/\s*>\s*/g, ' > ')
    .trim()
    .split(/\s+/);
  const candidates: TestNode[] = [];
  collectDescendants(rootNode, candidates);

  let current = candidates.filter(n => matchesSimpleSelector(n, tokens[0]));

  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === '>') {
      const nextPart = tokens[++i];
      const nextNodes: TestNode[] = [];
      for (const node of current) {
        for (const child of node.children) {
          if (child.kind === 'element' && matchesSimpleSelector(child, nextPart)) {
            nextNodes.push(child);
          }
        }
      }
      current = nextNodes;
    } else {
      const nextNodes: TestNode[] = [];
      for (const node of current) {
        const desc: TestNode[] = [];
        collectDescendants(node, desc);
        for (const d of desc) {
          if (matchesSimpleSelector(d, token)) {
            nextNodes.push(d);
          }
        }
      }
      current = nextNodes;
    }
  }

  return current.map(n => new TestElement(n));
}

class TestDOMParser {
  public parseFromString(html: string): { documentElement: TestElement } {
    return { documentElement: parseHtml(html) };
  }
}

function buildAcmHtml(title: string, samples: { input: string; output: string }[], extraScripts: string = ''): string {
  const sampleHtml = samples
    .map(
      sample => `
        <div class="question-oi-bd">
          <pre>${sample.input}</pre>
          <pre>${sample.output}</pre>
        </div>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  ${extraScripts}
</head>
<body>
  <div class="terminal-topic-title">${title}</div>
  <div class="question-intr">
    <div class="subject-item-wrap">
      <span>时间限制：C/C++ 1秒，其他语言2秒</span>
      <span>空间限制：C/C++ 256M，其他语言512M</span>
    </div>
  </div>
  ${sampleHtml}
</body>
</html>`;
}

const mockedRequest = request as jest.MockedFunction<typeof request>;
const mockedRequestInBackground = requestInBackground as jest.MockedFunction<typeof requestInBackground>;

beforeAll(() => {
  (globalThis as any).DOMParser = TestDOMParser;
});

beforeEach(() => {
  mockedRequest.mockReset();
  mockedRequestInBackground.mockReset();
  (globalThis as any).window = { nanoBar: { advance: jest.fn() } };
  (globalThis as any).alert = jest.fn();
});

describe('NowCoderProblemParser', () => {
  const parser = new NowCoderProblemParser();

  test('matches daily practice, contest, ACM, and PAT URLs', () => {
    const regexes = parser.getRegularExpressions();
    const excluded = parser.getExcludedRegularExpressions();
    const matches = (url: string): boolean => regexes.some(r => r.test(url)) && !excluded.some(r => r.test(url));

    expect(matches('https://www.nowcoder.com/practice/d899ed7b98824dc18e09bd13c2be2448?channelPut=tracker2')).toBe(
      true,
    );
    expect(matches('https://ac.nowcoder.com/acm/contest/144191/A')).toBe(true);
    expect(matches('https://ac.nowcoder.com/acm/problem/209820')).toBe(true);
    expect(matches('https://ac.nowcoder.com/pat/1001/problem/1001')).toBe(true);
    expect(matches('https://www.nowcoder.com/discuss/123456')).toBe(false);
  });

  test('configures cross-origin permission for practice pages', () => {
    expect(requiredPermissions['https://www.nowcoder.com/']).toBe('https://ac.nowcoder.com/acm/problem/*');
  });

  test('parses daily practice page via window.pageInfo.problemId and requestInBackground', async () => {
    const practiceUrl = 'https://www.nowcoder.com/practice/d899ed7b98824dc18e09bd13c2be2448?channelPut=tracker2';
    const practiceHtml = `<!DOCTYPE html>
<html>
<head>
  <script>
    window.pageInfo = {
      questionTitle: '核弹剑仙',
      questionId: '1017415',
      problemId: '209820',
      uuid: 'd899ed7b98824dc18e09bd13c2be2448',
    };
  </script>
</head>
<body>
  <div id="app">Practice SPA Shell</div>
</body>
</html>`;

    mockedRequestInBackground.mockResolvedValueOnce(buildAcmHtml('核弹剑仙', [{ input: '3\n1 2 3\n', output: '6\n' }]));

    const result = (await parser.parse(practiceUrl, practiceHtml)) as Task;

    expect(mockedRequestInBackground).toHaveBeenCalledTimes(1);
    expect(mockedRequestInBackground).toHaveBeenCalledWith('https://ac.nowcoder.com/acm/problem/209820');
    expect(mockedRequest).not.toHaveBeenCalled();
    expect(result.name).toBe('核弹剑仙');
    expect(result.group).toBe('NowCoder');
    expect(result.url).toBe(practiceUrl);
    expect(result.pid).toBe('209820');
    expect(result.problemUrl).toBe('https://ac.nowcoder.com/acm/problem/209820');
    expect(result.timeLimit).toBe(2000);
    expect(result.memoryLimit).toBe(512);
    expect(result.tests).toEqual([{ input: '3\n1 2 3\n', output: '6\n' }]);
  });

  test('parses ACM contest page directly and sets group from window.gioInfo.competitionName_var', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191/A';
    const contestHtml = buildAcmHtml(
      '小红的签到题',
      [{ input: '2 3\n', output: '5\n' }],
      `<script>
        window.pageInfo = {
          isPdfContent: false,
          contestId: '144191',
          questionId: '11965869',
          problemId: '329187',
          uuid: '6f077cf746f145c687cc609ce4a3fbd7',
        };
        window.gioInfo = {
          competitionSystem_var: "周赛赛制",
          competitionType_var: "牛客周赛",
          competitionName_var: "牛客周赛 Round 172",
          sponsor_var: "牛客竞赛",
          isOpen_var: '是',
        };
      </script>`,
    );

    const result: Sendable = await parser.parse(contestUrl, contestHtml);
    const task = result as Task;

    expect(mockedRequestInBackground).not.toHaveBeenCalled();
    expect(mockedRequest).not.toHaveBeenCalled();
    expect(task.name).toBe('小红的签到题');
    expect(task.group).toBe('NowCoder - 牛客周赛 Round 172');
    expect(task.url).toBe(contestUrl);
    expect(task.pid).toBe('329187');
    expect(task.problemUrl).toBe('https://ac.nowcoder.com/acm/problem/329187');
    expect(task.timeLimit).toBe(2000);
    expect(task.memoryLimit).toBe(512);
    expect(task.tests).toEqual([{ input: '2 3\n', output: '5\n' }]);
  });

  test('falls back to /acm/problem/{problemId} on ACM contest page when DOM selectors are absent', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191/A';
    const contestHtml = `<!DOCTYPE html>
<html>
<head>
  <script>
    window.pageInfo = {
      isPdfContent: false,
      contestId: '144191',
      nested: { problemId: '999999' },
      problemId: 329187,
    };
    window.gioInfo = {
      competitionName_var: "\\u725b\\u5ba2\\u5468\\u8d5b Round 172",
    };
  </script>
</head>
<body>
  <div class="question-describe">window.pageInfo = { problemId: '111111' };</div>
</body>
</html>`;

    mockedRequest.mockResolvedValueOnce(buildAcmHtml('周赛题目 A', [{ input: '1\n', output: '2\n' }]));

    const result = (await parser.parse(contestUrl, contestHtml)) as Task;

    expect(mockedRequestInBackground).not.toHaveBeenCalled();
    expect(mockedRequest).toHaveBeenCalledTimes(1);
    expect(mockedRequest).toHaveBeenCalledWith('https://ac.nowcoder.com/acm/problem/329187');
    expect(result.name).toBe('周赛题目 A');
    expect(result.group).toBe('NowCoder - 牛客周赛 Round 172');
    expect(result.url).toBe(contestUrl);
    expect(result.pid).toBe('329187');
    expect(result.problemUrl).toBe('https://ac.nowcoder.com/acm/problem/329187');
    expect(result.tests).toEqual([{ input: '1\n', output: '2\n' }]);
  });

  test('handles shorthand properties before problemId in window.pageInfo', async () => {
    const practiceUrl = 'https://www.nowcoder.com/practice/d899ed7b98824dc18e09bd13c2be2448';
    const practiceHtml = `<!DOCTYPE html>
<html>
<head>
  <script>
    window.pageInfo = {
      shorthandProp,
      methodProp() {
        return { problemId: '999999' };
      },
      problemId: '209820',
    };
  </script>
</head>
<body></body>
</html>`;

    mockedRequestInBackground.mockResolvedValueOnce(buildAcmHtml('核弹剑仙', [{ input: '1\n', output: '1\n' }]));

    const result = (await parser.parse(practiceUrl, practiceHtml)) as Task;

    expect(mockedRequestInBackground).toHaveBeenCalledWith('https://ac.nowcoder.com/acm/problem/209820');
    expect(result.name).toBe('核弹剑仙');
  });

  test('throws a clear error when practice page lacks problemId', async () => {
    const practiceUrl = 'https://www.nowcoder.com/practice/d899ed7b98824dc18e09bd13c2be2448';
    const practiceHtml = '<!DOCTYPE html><html><head><script>window.pageInfo = {};</script></head><body></body></html>';

    await expect(parser.parse(practiceUrl, practiceHtml)).rejects.toThrow(
      'Could not find problemId on NowCoder practice page',
    );
  });

  test('throws a clear error when ACM page lacks both DOM selectors and problemId', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191/A';
    const contestHtml = '<!DOCTYPE html><html><head><script>window.pageInfo = {};</script></head><body></body></html>';

    await expect(parser.parse(contestUrl, contestHtml)).rejects.toThrow(
      'Could not parse NowCoder ACM page and no problemId found',
    );
  });

  test('preserves ACM standalone and PAT parsing behavior', async () => {
    const acmUrl = 'https://ac.nowcoder.com/acm/problem/209820';
    const acmHtml = buildAcmHtml('核弹剑仙', [{ input: '1 2\n', output: '3\n' }]);

    const acmResult = (await parser.parse(acmUrl, acmHtml)) as Task;
    expect(mockedRequestInBackground).not.toHaveBeenCalled();
    expect(mockedRequest).not.toHaveBeenCalled();
    expect(acmResult.name).toBe('核弹剑仙');
    expect(acmResult.group).toBe('NowCoder');
    expect(acmResult.url).toBe(acmUrl);
    expect(acmResult.pid).toBe('209820');
    expect(acmResult.problemUrl).toBe('https://ac.nowcoder.com/acm/problem/209820');
    expect(acmResult.tests).toEqual([{ input: '1 2\n', output: '3\n' }]);

    const patUrl = 'https://ac.nowcoder.com/pat/1001/problem/1001';
    const patHtml = `<!DOCTYPE html>
<html>
<body>
  <div class="pat-content">
    <h3>A+B Format (20)</h3>
    <div class="pat-detail-info">时间限制 400 ms 内存限制 65536 KB</div>
  </div>
  <div class="module-body">
    <h3><b>输入例子:</b></h3>
    <pre>-1000000 9</pre>
    <h3><b>输出例子:</b></h3>
    <pre>-999,991</pre>
  </div>
</body>
</html>`;

    const result = (await parser.parse(patUrl, patHtml)) as Task;

    expect(result.name).toBe('A+B Format');
    expect(result.group).toBe('NowCoder');
    expect(result.pid).toBeUndefined();
    expect(result.problemUrl).toBeUndefined();
    expect(result.timeLimit).toBe(400);
    expect(result.memoryLimit).toBe(64);
    expect(result.tests).toEqual([{ input: '-1000000 9\n', output: '-999,991\n' }]);
  });

  test('throws a clear error when ACM problem is PDF-only', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191/A';
    const pdfHtml =
      '<!DOCTYPE html><html><head><script>window.pageInfo = { isPdfContent: true, problemId: 329187 };</script></head><body></body></html>';

    await expect(parser.parse(contestUrl, pdfHtml)).rejects.toThrow('NowCoder PDF problems are not supported');
  });

  test('serializes and deserializes optional pid and problemUrl without affecting other judges', () => {
    const withCustom = new TaskBuilder('NowCoder')
      .setName('核弹剑仙')
      .setUrl('https://www.nowcoder.com/practice/d899ed7b98824dc18e09bd13c2be2448')
      .setPid('209820')
      .setProblemUrl('https://ac.nowcoder.com/acm/problem/209820')
      .addTest('1\n', '1\n')
      .build();

    const serializedWithCustom = JSON.stringify(withCustom);
    const parsedWithCustom = Task.fromJSON(serializedWithCustom);
    expect(parsedWithCustom.pid).toBe('209820');
    expect(parsedWithCustom.problemUrl).toBe('https://ac.nowcoder.com/acm/problem/209820');

    const withoutCustom = new TaskBuilder('Codeforces')
      .setName('A. Theatre Square')
      .setUrl('https://codeforces.com/problemset/problem/1/A')
      .addTest('6 6 4\n', '4\n')
      .build();

    const serializedWithoutCustom = JSON.stringify(withoutCustom);
    const rawWithoutCustom = JSON.parse(serializedWithoutCustom);
    expect('pid' in rawWithoutCustom).toBe(false);
    expect('problemUrl' in rawWithoutCustom).toBe(false);

    const parsedWithoutCustom = Task.fromJSON(serializedWithoutCustom);
    expect(parsedWithoutCustom.pid).toBeUndefined();
    expect(parsedWithoutCustom.problemUrl).toBeUndefined();
  });
});

describe('NowCoderContestParser', () => {
  const parser = new NowCoderContestParser();

  const buildContestShellHtml = (
    contestId: number = 144191,
    name: string = '牛客周赛 Round 172',
  ): string => `<!DOCTYPE html>
<html>
<head>
  <script>
    window.pageInfo = { contestId: ${contestId}, name: "${name}" };
    window.gioInfo = { competitionName_var: "${name}" };
  </script>
</head>
<body>
  <div class="nk-main clearfix js-container">加载中...</div>
</body>
</html>`;

  test('matches contest URLs with fragments/queries and excludes problem or non-contest pages', () => {
    const regexes = parser.getRegularExpressions();
    const excluded = parser.getExcludedRegularExpressions();
    const matches = (url: string): boolean => regexes.some(r => r.test(url)) && !excluded.some(r => r.test(url));

    expect(matches('https://ac.nowcoder.com/acm/contest/144191')).toBe(true);
    expect(matches('https://ac.nowcoder.com/acm/contest/144191/')).toBe(true);
    expect(matches('https://ac.nowcoder.com/acm/contest/144191/#question')).toBe(true);
    expect(matches('https://ac.nowcoder.com/acm/contest/144191#question')).toBe(true);
    expect(matches('https://ac.nowcoder.com/acm/contest/144191#rank')).toBe(true);
    expect(matches('https://ac.nowcoder.com/acm/contest/144191?tab=question')).toBe(true);

    expect(matches('https://ac.nowcoder.com/acm/contest/144191/A')).toBe(false);
    expect(matches('https://ac.nowcoder.com/acm/contest/vip-index')).toBe(false);
    expect(matches('https://ac.nowcoder.com/acm/contest/profile/12345')).toBe(false);
  });

  test('parses contest problems from problem-list API and delegates to NowCoderProblemParser', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191#question';
    const contestHtml = buildContestShellHtml();

    mockedRequest.mockImplementation(async (url: string) => {
      if (url === 'https://ac.nowcoder.com/acm/contest/problem-list?id=144191&page=1&pageSize=100') {
        return JSON.stringify({
          code: 0,
          msg: 'OK',
          data: {
            data: [
              { index: 'A', title: 'qc的等比数列', problemId: 329187 },
              { index: 'B', title: 'qc的乘号', problemId: 329189 },
            ],
            basicInfo: { pageCount: 1 },
          },
        });
      }

      if (url === 'https://ac.nowcoder.com/acm/contest/144191/A') {
        return buildAcmHtml(
          'qc的等比数列',
          [{ input: '1 2\n', output: '3\n' }],
          '<script>window.gioInfo = { competitionName_var: "牛客周赛 Round 172" };</script>',
        );
      }

      if (url === 'https://ac.nowcoder.com/acm/contest/144191/B') {
        return buildAcmHtml('qc的乘号', [{ input: '2 3\n', output: '6\n' }]);
      }

      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = (await parser.parse(contestUrl, contestHtml)) as Contest;

    expect(result.tasks).toHaveLength(2);
    expect(result.tasks[0].name).toBe('qc的等比数列');
    expect(result.tasks[0].url).toBe('https://ac.nowcoder.com/acm/contest/144191/A');
    expect(result.tasks[0].group).toBe('NowCoder - 牛客周赛 Round 172');
    expect(result.tasks[0].tests).toEqual([{ input: '1 2\n', output: '3\n' }]);

    expect(result.tasks[1].name).toBe('qc的乘号');
    expect(result.tasks[1].url).toBe('https://ac.nowcoder.com/acm/contest/144191/B');
    expect(result.tasks[1].group).toBe('NowCoder - 牛客周赛 Round 172');
    expect(result.tasks[1].tests).toEqual([{ input: '2 3\n', output: '6\n' }]);
  });

  test('fetches all pages when problem-list spans multiple pages', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191';
    const contestHtml = buildContestShellHtml();

    mockedRequest.mockImplementation(async (url: string) => {
      if (url === 'https://ac.nowcoder.com/acm/contest/problem-list?id=144191&page=1&pageSize=100') {
        return JSON.stringify({
          code: 0,
          data: {
            data: [{ index: 'A' }],
            basicInfo: { pageCount: 2 },
          },
        });
      }

      if (url === 'https://ac.nowcoder.com/acm/contest/problem-list?id=144191&page=2&pageSize=100') {
        return JSON.stringify({
          code: 0,
          data: {
            data: [{ index: 'B' }],
            basicInfo: { pageCount: 2 },
          },
        });
      }

      return buildAcmHtml(`Problem ${url.split('/').pop()}`, [{ input: '1\n', output: '1\n' }]);
    });

    const result = (await parser.parse(contestUrl, contestHtml)) as Contest;
    expect(result.tasks.map(t => t.url)).toEqual([
      'https://ac.nowcoder.com/acm/contest/144191/A',
      'https://ac.nowcoder.com/acm/contest/144191/B',
    ]);
  });

  test('throws a clear error when problem-list API returns non-zero code or empty list', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191';
    const contestHtml = buildContestShellHtml();

    mockedRequest.mockResolvedValueOnce(JSON.stringify({ code: 1, msg: '未报名' }));
    await expect(parser.parse(contestUrl, contestHtml)).rejects.toThrow(
      'Failed to fetch NowCoder contest problems (code 1): 未报名',
    );

    mockedRequest.mockResolvedValueOnce(JSON.stringify({ code: 0, data: { data: [], basicInfo: { pageCount: 1 } } }));
    await expect(parser.parse(contestUrl, contestHtml)).rejects.toThrow('No problems found in NowCoder contest 144191');
  });

  test('keeps valid problems and alerts when a task is PDF-only', async () => {
    const contestUrl = 'https://ac.nowcoder.com/acm/contest/144191';
    const contestHtml = buildContestShellHtml();
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      mockedRequest.mockImplementation(async (url: string) => {
        if (url.includes('problem-list')) {
          return JSON.stringify({
            code: 0,
            data: { data: [{ index: 'A' }, { index: 'B' }], basicInfo: { pageCount: 1 } },
          });
        }

        if (url.endsWith('/A')) {
          return buildAcmHtml('Problem A', [{ input: '1\n', output: '2\n' }]);
        }

        return '<!DOCTYPE html><html><head><script>window.pageInfo = { isPdfContent: true };</script></head><body></body></html>';
      });

      const result = (await parser.parse(contestUrl, contestHtml)) as Contest;
      expect(result.tasks).toHaveLength(1);
      expect(result.tasks[0].name).toBe('Problem A');
      expect((globalThis as any).alert).toHaveBeenCalledTimes(1);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });
});
