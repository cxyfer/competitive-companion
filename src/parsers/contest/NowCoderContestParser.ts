import { Task } from '../../models/Task';
import { htmlToElement } from '../../utils/dom';
import { request } from '../../utils/request';
import { ContestParser } from '../ContestParser';
import { extractNowCoderScriptProperty, NowCoderProblemParser } from '../problem/NowCoderProblemParser';

interface NowCoderProblemListItem {
  index?: string;
}

interface NowCoderProblemListResponse {
  code: number;
  msg?: string;
  data?: {
    data?: NowCoderProblemListItem[];
    basicInfo?: {
      pageCount?: number;
    };
  };
}

interface NowCoderContestTaskInput {
  url: string;
  contestName: string | null;
}

export class NowCoderContestParser extends ContestParser<NowCoderContestTaskInput> {
  private readonly problemParser = new NowCoderProblemParser();

  public getMatchPatterns(): string[] {
    return ['https://ac.nowcoder.com/acm/contest/*'];
  }

  public getRegularExpressions(): RegExp[] {
    return [/^https:\/\/ac\.nowcoder\.com\/acm\/contest\/(\d+)\/?([?#].*)?$/];
  }

  protected async getTasksToParse(html: string, url: string): Promise<NowCoderContestTaskInput[]> {
    const elem = htmlToElement(html);
    const contestIdMatch = /\/acm\/contest\/(\d+)/.exec(url);
    const contestId = contestIdMatch?.[1] ?? extractNowCoderScriptProperty(elem, 'pageInfo', 'contestId');

    if (contestId === null) {
      throw new Error('Could not determine NowCoder contestId');
    }

    const contestName =
      extractNowCoderScriptProperty(elem, 'gioInfo', 'competitionName_var') ??
      extractNowCoderScriptProperty(elem, 'pageInfo', 'name');

    const firstPage = await this.fetchProblemListPage(contestId, 1);
    const items = [...(firstPage.data?.data ?? [])];
    const pageCount = firstPage.data?.basicInfo?.pageCount ?? 1;

    for (let page = 2; page <= pageCount; page++) {
      const nextPage = await this.fetchProblemListPage(contestId, page);
      items.push(...(nextPage.data?.data ?? []));
    }

    const tasks = items
      .filter(item => typeof item.index === 'string' && item.index.length > 0)
      .map(item => ({
        url: `https://ac.nowcoder.com/acm/contest/${contestId}/${item.index}`,
        contestName,
      }));

    if (tasks.length === 0) {
      throw new Error(`No problems found in NowCoder contest ${contestId}`);
    }

    return tasks;
  }

  protected async parseTask(input: NowCoderContestTaskInput): Promise<Task> {
    const html = await request(input.url);
    const task = (await this.problemParser.parse(input.url, html)) as Task;

    if (task.group === 'NowCoder' && input.contestName !== null) {
      task.group = `NowCoder - ${input.contestName}`;
    }

    return task;
  }

  private async fetchProblemListPage(contestId: string, page: number): Promise<NowCoderProblemListResponse> {
    const apiUrl = `https://ac.nowcoder.com/acm/contest/problem-list?id=${contestId}&page=${page}&pageSize=100`;
    const body = await request(apiUrl);
    const response = JSON.parse(body) as NowCoderProblemListResponse;

    if (response.code !== 0) {
      throw new Error(
        `Failed to fetch NowCoder contest problems (code ${response.code}): ${response.msg ?? 'unknown'}`,
      );
    }

    return response;
  }
}
