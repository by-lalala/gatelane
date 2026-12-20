import { describe, expect, it } from 'vitest';
import {
  fenceBlock,
  renderProjectMarkdown,
  renderWorkspaceMarkdown,
  type ExportProject,
} from '../../../src/core/export/markdown';

const projectA: ExportProject = {
  id: 'alpha',
  name: 'Alpha 服务',
  folder: 'alpha',
  cardsFolder: 'alpha/.gatelane/cards',
  requirements: [
    {
      id: 'req-0001',
      title: '导出需求',
      statusLabel: '任务拆分',
      owner: 'alice',
      createdAt: '2026-12-20T10:00:00+08:00',
      updatedAt: '2026-12-20T11:00:00+08:00',
      filePath: '.gatelane/requirements/req-0001/requirement.md',
      raw: '---\nid: req-0001\ntitle: 导出需求\n---\n\n# 导出需求\n正文内容',
      progress: { done: 1, total: 2, percent: 50 },
      linkedCardIds: ['T1'],
      dag: {
        filePath: '.gatelane/requirements/req-0001/dag.yaml',
        yaml: 'version: 1\nrequirement: req-0001\ncards:\n  - T1\n',
        edges: [
          { from: '__start__', to: 'T1', onFailure: 'stop' },
          { from: 'T1', to: '__end__', onFailure: 'retry' },
        ],
      },
    },
  ],
  cards: [
    {
      id: 'T1',
      title: '契约卡',
      type: 'contract',
      status: 'ready',
      risk: 'low',
      size: 'S',
      requirement: 'req-0001',
      dependsOn: [],
      writeScope: ['src/a.ts'],
      filePath: 'alpha/.gatelane/cards/T1-contract.md',
      raw: '---\nid: T1\n---\n\n## 目标\n包含 ```代码块``` 示例',
    },
    {
      id: 'T2',
      title: '实现卡',
      type: 'feature',
      status: 'backlog',
      risk: 'medium',
      size: 'M',
      requirement: null,
      dependsOn: ['T1'],
      writeScope: ['src/b.ts', 'src/c.ts'],
      filePath: 'alpha/.gatelane/cards/T2-impl.md',
      raw: '---\nid: T2\n---\n\n实现正文',
    },
  ],
  dags: [{ id: 'dag-0001', name: '主线', filePath: 'alpha/.gatelane/dags/dag-0001.yaml', yaml: 'version: 1\nid: dag-0001\nname: 主线\n' }],
};

const projectB: ExportProject = {
  id: 'beta',
  name: 'Beta | 管道',
  folder: 'beta',
  cardsFolder: 'beta/.gatelane/cards',
  requirements: [],
  cards: [],
  dags: [],
};

describe('export markdown renderers', () => {
  it('fenceBlock uses a longer fence when content contains triple backticks', () => {
    const normal = fenceBlock('hello\nworld', 'markdown');
    expect(normal).toBe('```markdown\nhello\nworld\n```');
    const tricky = fenceBlock('before\n```js\ncode\n```\nafter');
    expect(tricky.startsWith('````')).toBe(true);
    expect(tricky).toContain('```js');
    expect(tricky.endsWith('````')).toBe(true);
  });

  it('renderWorkspaceMarkdown includes overview, every project, requirements, cards, DAGs and is deterministic', () => {
    const input = {
      workspaceName: '测试工作台',
      rootFolder: 'gatelane',
      exportedAt: '2026-12-20T12:00:00+08:00',
      projects: [projectA, projectB],
    };
    const md = renderWorkspaceMarkdown(input);
    expect(renderWorkspaceMarkdown(input)).toBe(md);

    expect(md).toContain('# GateLane 全量导出 · 测试工作台');
    expect(md).toContain('导出时间：2026-12-20T12:00:00+08:00');
    expect(md).toContain('项目：2 个 ｜ 任务卡：2 张 ｜ 需求：1 条 ｜ 命名 DAG：1 个');
    expect(md).toContain('## 概览');
    expect(md).toContain('| Alpha 服务 (`alpha`) | `alpha` | 2 | 1 | 1 |');
    expect(md).toContain('| Beta \\| 管道 (`beta`) | `beta` | 0 | 0 | 0 |');

    // project A sections
    expect(md).toContain('## 项目：Alpha 服务（文件夹 alpha）');
    expect(md).toContain('#### req-0001 · 导出需求');
    expect(md).toContain('状态：任务拆分 ｜ 负责人：alice ｜ 任务卡进度：1/2（50%）');
    expect(md).toContain('id: req-0001');
    expect(md).toContain('##### 需求 DAG 编排');
    expect(md).toContain('`__start__ → T1`（就此停止）');
    expect(md).toContain('`T1 → __end__`（重试上级任务）');
    expect(md).toContain('#### T1 · 契约卡');
    expect(md).toContain('#### T2 · 实现卡');
    expect(md).toContain('依赖：`T1`');
    expect(md).toContain('````markdown');
    expect(md).toContain('包含 ```代码块``` 示例');
    expect(md).toContain('### 命名 DAG（1 个）');
    expect(md).toContain('#### dag-0001 · 主线');
    expect(md).toContain('name: 主线');

    // project B placeholders
    expect(md).toContain('（本项目暂无开发需求）');
    expect(md).toContain('（本项目暂无任务卡片）');
    expect(md).toContain('## 项目：Beta | 管道（文件夹 beta）');
  });

  it('renderProjectMarkdown renders a single project document; empty workspace handled', () => {
    const md = renderProjectMarkdown({
      workspaceName: '测试工作台',
      exportedAt: '2026-12-20T12:30:00+08:00',
      project: projectA,
    });
    expect(md).toContain('# GateLane 项目导出 · Alpha 服务');
    expect(md).toContain('项目：`alpha`（文件夹 alpha）');
    expect(md).toContain('#### T1 · 契约卡');
    expect(md).toContain('#### req-0001 · 导出需求');
    expect(md).not.toContain('Beta');

    const empty = renderWorkspaceMarkdown({
      workspaceName: '空工作台',
      rootFolder: 'empty',
      exportedAt: '2026-12-20T12:30:00+08:00',
      projects: [],
    });
    expect(empty).toContain('# GateLane 全量导出 · 空工作台');
    expect(empty).toContain('（当前工作台没有项目）');
    expect(empty).toContain('任务卡：0 张 ｜ 需求：0 条 ｜ 命名 DAG：0 个');
  });
});
