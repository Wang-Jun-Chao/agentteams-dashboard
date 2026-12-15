import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FilesBrowserPanel } from './worker-files-panel';

vi.mock('../save-to-human-files', () => ({ SaveTaskFile: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderRoom(root: string) {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const fetch = vi.fn(async (input: string) => {
    const url = new URL(input, 'http://dashboard.test');
    if (url.pathname.endsWith('/collaboration-files/')) {
      return Response.json({ root, objects: [{ key: 'artifacts/', isPrefix: true, size: 0 }] });
    }
    const team_id = root.startsWith('teams/') ? 'dev-team' : undefined;
    if (url.pathname.endsWith('/tasks/')) return Response.json({ tasks: [
      { team_id, task_id: 'main', main_task_id: 'main', room_id: '!work:test' },
      { team_id, task_id: 'build', main_task_id: 'main' },
      { team_id, task_id: 'verify', main_task_id: 'main' },
      { team_id: 'other', task_id: 'wrong-team', main_task_id: 'main' },
      { team_id, task_id: 'unrelated', main_task_id: 'unrelated' },
    ] });
    if (url.searchParams.has('view')) return Response.json({ text: 'const app = 1' });
    const id = url.pathname.split('/').at(-3);
    const names = id === 'build' ? ['index.html', 'app.js', 'styles.css', 'data.js', 'README.md', 'favicon.svg']
      : id === 'verify' ? ['verify-report.md'] : ['result.md'];
    return Response.json({ files: names.map(name => ({ name, kind: 'output', artifactId: name, version: 'v1' })) });
  });
  vi.stubGlobal('fetch', fetch);
  render(<QueryClientProvider client={new QueryClient()}>
    <FilesBrowserPanel scope={{ room: '!work:test', taskId: 'unrelated' }} compact />
  </QueryClientProvider>);
  return fetch;
}

it.each(['teams/dev-team/shared/tasks/main/', 'shared/tasks/main/'])('房间按服务端绑定的 %s 汇总产物，支持预览、下载和原目录', async root => {
  const fetch = renderRoom(root);
  expect(await screen.findByText('8 个文件')).toBeVisible();
  const list = within(screen.getByRole('region', { name: '节点产物' }));
  expect(list.getByText('verify-report.md')).toBeVisible();
  expect(list.getByText('result.md')).toBeVisible();
  fireEvent.click(list.getByRole('button', { name: /app\.js/ }));
  expect(await screen.findByText('const app = 1')).toBeVisible();
  const download = list.getByRole('link', { name: '下载 app.js' });
  const query = root.startsWith('teams/') ? 'team=dev-team&' : '';
  expect(download.getAttribute('href')).toContain('/tasks/build/files/?' + query + 'artifactId=app.js&version=v1');
  expect(fetch.mock.calls.some(([url]) => /tasks\/(?:wrong-team|unrelated)\//.test(url))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '存储目录' }));
  expect(await screen.findByRole('button', { name: 'artifacts/' })).toBeVisible();
});

it('项目目录不使用传入的 taskId 猜测任务', async () => {
  const fetch = renderRoom('teams/dev-team/shared/projects/legacy/');
  expect(await screen.findByRole('button', { name: 'artifacts/' })).toBeVisible();
  expect(fetch.mock.calls.some(([url]) => url.includes('/tasks/'))).toBe(false);
});
