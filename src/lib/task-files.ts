import { apiUrl, requestJson } from './api-base';
import { ApiError } from './api-error';
import type { IndexedTask } from '@/hooks/use-projects';

export interface TaskFile {
  artifactId?: string;
  name: string;
  kind?: string;
  version: string;
  sensitive?: boolean;
}

export function taskFileUrl(task: { runId: string; teamId?: string }, file?: TaskFile, text = false) {
  const params = new URLSearchParams();
  if (task.teamId) params.set('team', task.teamId);
  if (file) {
    params.set(file.artifactId ? 'artifactId' : 'name', file.artifactId || file.name);
    if (file.version) params.set('version', file.version);
    if (text) params.set('view', 'text');
  }
  const query = params.toString();
  return apiUrl(`/api/agentteams/tasks/${encodeURIComponent(task.runId)}/files${query ? `?${query}` : ''}`);
}

export type TaskNode = IndexedTask & { files: TaskFile[]; failed?: boolean };

export async function listTaskOutputs(signal: AbortSignal): Promise<TaskNode[]> {
  const index = await requestJson<{ tasks: IndexedTask[] | null }>(apiUrl('/api/agentteams/tasks'), signal);
  const nodes: TaskNode[] = (index.tasks ?? []).filter(task => task.main_task_id)
    .map(task => ({ ...task, files: [] }));
  // Limit concurrent requests across all teams, including large task plans.
  let cursor = 0;
  async function load() {
    while (!signal.aborted && cursor < nodes.length) {
      const node = nodes[cursor++];
      const url = taskFileUrl({ runId: node.task_id, teamId: node.team_id });
      try {
        const result = await requestJson<{ taskId: string; files: TaskFile[] | null }>(url, signal);
        if (result.taskId !== node.task_id) throw new Error('任务文件与请求不匹配');
        node.files = (result.files ?? []).filter(file => file.kind !== 'input');
      } catch (error) {
        if (error instanceof ApiError && error.status === 404 && ['planned', 'pending'].includes(node.status)) continue;
        node.failed = true;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, nodes.length) }, load));
  return nodes;
}
