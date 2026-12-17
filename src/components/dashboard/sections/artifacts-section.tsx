'use client';

// 产物（9/14 装验反馈：「在左边加个产物的 tab，照搬插件的产物功能」——方向：
// 插件 Artifacts.tsx → dashboard 侧边栏 section）。
//
// 功能对齐插件 Artifacts tab（v0.4.98 再版 9 形态）：
//   · 主任务与执行节点：/tasks 索引及各节点版本化文件，与任务房间共用下载地址。
//   · 旧版 Controller 项目产物（#1169 端点，dashboard 走 /api/agentteams/
//     projects 代理）——项目 → 任务 → 产物文件树，左右分栏
//   · 排序（时间新→旧/旧→新/名称）+ 团队筛选（纯前端）
//   · 文件按扩展名分类型（图片/文档/数据/代码/其他）+ 图标
//   · 预览（md 走 MarkdownMessage、图片 <img>、文本 <pre>）+ 下载
//     （fetch→blob，代理透传 controller JSON 错误体→显示真实原因）
//   · 降级横幅：api-not-deployed（404 未升级）/ controller-error（5xx）
//
// 9/14 UX 对齐插件（装验反馈五件，插件 Artifacts.tsx 逐项对照落码）：
//   ① 排序空转修复——上游列表端点 v1.2.3 无 created_at/updated_at（插件注释
//     实锤），pluginTs 多源兜底同款：真实字段 → project_id 内嵌日期
//     （YYYYMMDD 段近似）；树节点第二行显 团队·时间，排序结果可感知
//   ② 点文件 = 直接开预览（插件文件名列即 openPreview 链接）——此前点行只
//     选中（列表缩成单条，"像打开文件夹要再开一次"）
//   ③ 面包屑回上级——右栏顶部 全部产物 › 项目 › 任务，段段可点
//   ④ 预览框加宽——672px（max-w-2xl）→ 1024px（max-w-5xl）+ 内容 70vh
//   ⑤ 类型分类——左树加 图片/文档/数据/代码/其他 五分类节点（带计数），
//     选中即按 kind 过滤（插件房间附件按 kind 分组的同款语义）
//
// dashboard 版差异（如实记录，非照搬项）：
//   · 无「房间附件扫描」fallback——插件该 fallback 扫 Matrix 房间 m.file，
//     dashboard 聊天区有独立的文件浏览，不在此 section 重复；
//   · 无树宽拖拽（侧边栏空间有限，固定 280px）；
//   · 插件 projectActivityTs 的第三源（项目房间 last_ts）依赖 Matrix 房间
//     缓存，dashboard 本 section 不持有 → 仅取 字段 + id 内嵌日期两源。
//
// 数据契约（agentteams-projects-api.ts，与 project_handler.go 对齐）：
//   listProjects()            → { projects, degraded, degradedReason, error }
//   getProjectWorkflow(id, { includeTasks: true, teamId })
//                             → tasks_detail[]（deliverables[] + result_path）
//   getTaskArtifactUrl(id, taskId, path?)  → 下载/预览 URL（白名单在 controller）

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { previewMaxBytes, previewMaxBytesLabel } from '@/lib/preview-limit';
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Database,
  Download,
  Eye,
  File,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  Loader2,
  SearchX,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { SectionHeader } from '@/components/dashboard/section-header';
import { listTaskOutputs, taskFileUrl, type TaskFile, type TaskNode } from '@/lib/task-files';
import { ApiError } from '@/lib/api-error';
import { projectTs } from '@/lib/project-time';
import {
  getProjectWorkflow,
  getTaskArtifactUrl,
  listProjects,
  type ProjectListResponse,
  type ProjectSummary,
  type WorkflowTaskDetail,
} from '@/lib/agentteams-projects-api';
import { agentteamsApi } from '@/lib/agentteams-api';
import { MarkdownMessage } from '@/components/dashboard/sections/chat/markdown-message';
import { HtmlPreview } from '@/components/dashboard/html-preview';
import { DocumentPreview } from '@/components/dashboard/document-preview';
import { isSlideDocument } from '@/lib/document-preview';

// ── 文件类型（与插件 Artifacts.kindOf 同款扩展名分组）──────────────────
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp']);
const DOC_EXT = new Set(['md', 'markdown', 'txt', 'rst', 'pdf', 'doc', 'docx', 'html']);
const DATA_EXT = new Set(['json', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'sql']);
const CODE_EXT = new Set(['patch', 'diff', 'mjs', 'cjs', 'css', 'py', 'ts', 'tsx', 'js', 'jsx', 'go', 'rs', 'java', 'c', 'cpp', 'sh', 'toml', 'ini']);

type ArtifactKind = 'image' | 'document' | 'data' | 'code' | 'other';

const KIND_ORDER: ArtifactKind[] = ['image', 'document', 'data', 'code', 'other'];

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function kindOf(name: string): ArtifactKind {
  const ext = extOf(name);
  if (IMAGE_EXT.has(ext)) return 'image';
  if (DOC_EXT.has(ext)) return 'document';
  if (DATA_EXT.has(ext)) return 'data';
  if (CODE_EXT.has(ext)) return 'code';
  return 'other';
}

const KIND_META: Record<ArtifactKind, { label: string; icon: LucideIcon; className: string }> = {
  image: { label: '图片', icon: FileImage, className: 'text-amber-500' },
  document: { label: '文档', icon: FileText, className: 'text-blue-500' },
  data: { label: '数据', icon: Database, className: 'text-emerald-500' },
  code: { label: '代码', icon: FileCode2, className: 'text-violet-500' },
  other: { label: '其他', icon: File, className: 'text-muted-foreground' },
};

/** 统一文件条目（插件 FileEntry 的 dashboard 版：无 mxc 直链 fallback）。 */
interface FileEntry {
  key: string;
  name: string;
  kind: ArtifactKind;
  source: string; // 项目标题
  taskLabel: string; // task_id / 指派人
  projectId: string;
  teamId?: string;
  taskId: string;
  /** 下载/预览参数：path=undefined → 结果文件（result_path）。 */
  path?: string;
  file?: TaskFile;
}

function fileHref(entry: FileEntry) {
  return entry.file
    ? taskFileUrl({ runId: entry.taskId, teamId: entry.teamId }, entry.file)
    : getTaskArtifactUrl(entry.projectId, entry.taskId, entry.path);
}

type TaskGroup = Omit<ProjectSummary, 'status'> & { status?: never; nodes: TaskNode[] };
type ArtifactGroup = ProjectSummary | TaskGroup;

const nodeStatus: Record<string, string> = {
  planned: '待执行', pending: '待执行', in_progress: '执行中', submitted: '已提交',
  completed: '已完成', blocked: '受阻', cancelled: '已取消', failed: '失败',
};

function taskGroups(nodes: TaskNode[]) {
  const groups = new Map<string, TaskGroup>();
  for (const node of nodes) {
    const id = JSON.stringify([node.team_id, node.main_task_id]);
    let group = groups.get(id);
    if (!group) {
      group = { project_id: id, title: node.main_task_id || node.title, team_id: node.team_id, nodes: [] };
      groups.set(id, group);
    }
    if (node.task_id === node.main_task_id) {
      group.title = node.title || node.task_id;
      group.created_at = node.created_at;
    }
    // The main task already has a header. Keep its own files and every child,
    // including pending steps that have yet to publish any outputs.
    if (node.task_id !== node.main_task_id || node.files.length || node.failed) group.nodes.push(node);
  }
  return [...groups.values()];
}

type SortMode = 'time_desc' | 'time_asc' | 'name';

type Selection =
  | { kind: 'root' }
  | { kind: 'type'; artifactKind: ArtifactKind }
  | { kind: 'project'; projectId: string }
  | { kind: 'task'; projectId: string; taskId: string };

interface PreviewState {
  entry: FileEntry;
  status: 'confirm' | 'loading' | 'ready' | 'binary' | 'error' | 'document';
  text?: string;
  error?: string;
}

// 预览拉取上限（F6.1 统一配置，默认 5MB）：更大的文件不做内联预览，引导下载。
const PREVIEW_MAX_BYTES = previewMaxBytes();

// projectTs（多源兜底时间戳）统一在 @/lib/project-time（9/16 抽出，
// projects section 拓扑排序复用）。

/** 时间标签（插件 formatTime 同款：当天 HH:MM，跨天 M月D日 HH:MM）。 */
function formatTime(ts: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

export function ArtifactsSection() {
  const [data, setData] = useState<ProjectListResponse | null>(null);
  const [nodes, setNodes] = useState<TaskNode[]>([]);
  const [nodeError, setNodeError] = useState(false);
  const active = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tasksByProject, setTasksByProject] = useState<Record<string, WorkflowTaskDetail[]>>({});
  const [tasksLoading, setTasksLoading] = useState<Record<string, boolean>>({});
  const [tasksError, setTasksError] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [projectsGroupOpen, setProjectsGroupOpen] = useState(true);
  const [selected, setSelected] = useState<Selection>({ kind: 'root' });
  const [sort, setSort] = useState<SortMode>('time_desc');
  const [teamFilter, setTeamFilter] = useState<string>('all');
  const [teamNames, setTeamNames] = useState<string[]>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  // 已自动加载过 tasks_detail 的项目 id（防重复拉取；手动刷新时清空重拉）。
  const loadedRef = useRef<Set<string>>(new Set());

  const refresh = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setLoading(true);
    setLoadError(null);
    setNodeError(false);
    await Promise.all([
      listProjects().then(list => {
        if (signal.aborted) return;
        loadedRef.current.clear();
        setData(list);
      }).catch(err => {
        if (!signal.aborted) setLoadError(err instanceof Error ? err.message : '项目列表加载失败');
      }),
      listTaskOutputs(signal).then(tasks => {
        if (!signal.aborted) setNodes(tasks);
      }).catch(err => {
        if (!signal.aborted) setNodeError(!(err instanceof ApiError && err.status === 404));
      }),
    ]);
    if (!signal.aborted) setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    agentteamsApi.listTeams()
      .then(teams => setTeamNames(teams.map(t => t.name)))
      .catch(() => setTeamNames([]));
    return () => active.current?.abort();
  }, [refresh]);

  const legacyProjects = useMemo(() => data?.projects ?? [], [data]);
  const projects = useMemo<ArtifactGroup[]>(() => [...legacyProjects, ...taskGroups(nodes)], [legacyProjects, nodes]);
  const failedNodes = nodes.filter(node => node.failed && (teamFilter === 'all' || node.team_id === teamFilter)).length;

  const sortedProjects = useMemo(() => {
    const list = projects.filter(
      (p) => teamFilter === 'all' || p.team_id === teamFilter,
    );
    return [...list].sort((a, b) => {
      if (sort === 'name') return (a.title || a.project_id).localeCompare(b.title || b.project_id);
      const ta = projectTs(a);
      const tb = projectTs(b);
      // 无时间戳的条目垫底
      if (ta === 0 && tb === 0) return a.title.localeCompare(b.title);
      if (ta === 0) return 1;
      if (tb === 0) return -1;
      return sort === 'time_desc' ? tb - ta : ta - tb;
    });
  }, [projects, sort, teamFilter]);

  /** Only legacy projects have a workflow endpoint. */
  const loadTasks = useCallback(async (project: ProjectSummary) => {
    setTasksLoading((prev) => ({ ...prev, [project.project_id]: true }));
    setTasksError((prev) => {
      const next = { ...prev };
      delete next[project.project_id];
      return next;
    });
    try {
      const wf = await getProjectWorkflow(project.project_id, {
        includeTasks: true,
        teamId: project.team_id,
      });
      setTasksByProject((prev) => ({
        ...prev,
        [project.project_id]: wf.tasks_detail ?? [],
      }));
    } catch (err) {
      setTasksError((prev) => ({
        ...prev,
        [project.project_id]: err instanceof Error ? err.message : '任务加载失败',
      }));
    } finally {
      setTasksLoading((prev) => ({ ...prev, [project.project_id]: false }));
    }
  }, []);

  // 主任务和子任务通过 /tasks 及版本化文件接口加载，旧项目继续走 workflow。
  // 分类自动加载（9/16 装验反馈：分类计数需展开具体项目后才出现）：项目列表
  // 就绪后自动拉全部项目的 tasks_detail（并发 3），类型分类计数/全部产物
  // 立即可用，不再依赖手动展开。
  useEffect(() => {
    const pending = legacyProjects.filter((p) => !loadedRef.current.has(p.project_id));
    if (pending.length === 0) return;
    let i = 0;
    const worker = async () => {
      while (i < pending.length) {
        const p = pending[i++];
        loadedRef.current.add(p.project_id);
        await loadTasks(p);
      }
    };
    void Promise.all(
      Array.from({ length: Math.min(3, pending.length) }, () => worker()),
    );
  }, [legacyProjects, loadTasks]);

  const toggleProject = useCallback(
    (project: ArtifactGroup) => {
      const id = project.project_id;
      if (!('nodes' in project) && !expanded[id] && tasksError[id] && !tasksLoading[id]) {
        void loadTasks(project);
      }
      setExpanded(prev => ({ ...prev, [id]: !prev[id] }));
    },
    [expanded, loadTasks, tasksError, tasksLoading],
  );

  /** 全部产物文件条目（仅已展开/已加载的项目——对齐插件按需语义）。 */
  const allFiles = useMemo<FileEntry[]>(() => {
    const out: FileEntry[] = [];
    for (const project of sortedProjects) {
      if ('nodes' in project) {
        for (const task of project.nodes) {
          for (const file of task.files) {
            out.push({
              key: JSON.stringify([project.project_id, task.task_id, file.artifactId, file.name, file.version]),
              name: file.name, kind: kindOf(file.name), source: project.title, file,
              taskLabel: [task.title || task.task_id, task.assigned_to].filter(Boolean).join(' · '),
              projectId: project.project_id, teamId: task.team_id, taskId: task.task_id,
            });
          }
        }
        continue;
      }
      const tasks = tasksByProject[project.project_id];
      if (!tasks) continue;
      const title = project.title || project.project_id;
      for (const task of tasks) {
        const taskLabel = task.assigned_to
          ? `${task.task_id} · ${task.assigned_to}`
          : task.task_id;
        if (task.result_path) {
          out.push({
            key: `${project.project_id}/${task.task_id}/result`,
            name: task.result_path.split('/').pop() || '结果文件',
            kind: kindOf(task.result_path.split('/').pop() || 'result'),
            source: title,
            taskLabel,
            projectId: project.project_id,
            teamId: project.team_id,
            taskId: task.task_id,
          });
        }
        for (const d of Array.isArray(task.deliverables)
          ? task.deliverables.filter((x): x is string => typeof x === 'string')
          : []) {
          const name = d.split('/').pop() || d;
          out.push({
            key: `${project.project_id}/${task.task_id}/${d}`,
            name,
            kind: kindOf(name),
            source: title,
            taskLabel,
            projectId: project.project_id,
            teamId: project.team_id,
            taskId: task.task_id,
            path: d,
          });
        }
      }
    }
    return out;
  }, [sortedProjects, tasksByProject]);

  /** 各类型计数（分类节点角标）。 */
  const kindCounts = useMemo(() => {
    const counts: Record<ArtifactKind, number> = { image: 0, document: 0, data: 0, code: 0, other: 0 };
    for (const f of allFiles) counts[f.kind] += 1;
    return counts;
  }, [allFiles]);

  const visibleFiles = useMemo<FileEntry[]>(() => {
    switch (selected.kind) {
      case 'type':
        return allFiles.filter((f) => f.kind === selected.artifactKind);
      case 'task':
        return allFiles.filter(
          (f) => f.projectId === selected.projectId && f.taskId === selected.taskId,
        );
      case 'project':
        return allFiles.filter((f) => f.projectId === selected.projectId);
      case 'root':
        return allFiles;
    }
  }, [selected, allFiles]);

  const openPreview = useCallback((entry: FileEntry, confirmed = false) => {
    if (entry.file?.sensitive && !confirmed) {
      setPreview({ entry, status: 'confirm' });
      return;
    }
    if (isSlideDocument(entry.name)) {
      setPreview({ entry, status: 'document' });
      return;
    }
    const url = fileHref(entry);
    setPreview({ entry, status: 'loading' });
    // An older response must not reopen a dismissed or replaced preview.
    const finish = (next: PreviewState) => setPreview(current => current?.entry === entry ? next : current);
    void (async () => {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) {
          let detail = `HTTP ${res.status}`;
          try {
            const body = (await res.json()) as { error?: string; message?: string };
            if (typeof body?.message === 'string' && body.message) detail = body.message;
            else if (typeof body?.error === 'string' && body.error) detail = body.error;
          } catch {
            // non-JSON error body; keep the status
          }
          finish({ entry, status: 'error', error: detail });
          return;
        }
        const type = res.headers.get('content-type') ?? '';
        if (entry.kind === 'image' || type.startsWith('image/')) {
          // 图片：<img> 走代理直链（同域，携带会话 cookie）
          finish({ entry, status: 'ready' });
          return;
        }
        const blob = await res.blob();
        if (blob.size > PREVIEW_MAX_BYTES) {
          finish({ entry, status: 'binary' });
          return;
        }
        const text = await blob.text();
        // 文本嗅探：含 NUL 字节视为二进制
        if (text.includes('\u0000')) {
          finish({ entry, status: 'binary' });
          return;
        }
        finish({ entry, status: 'ready', text });
      } catch (err) {
        finish({ entry, status: 'error', error: err instanceof Error ? err.message : '预览失败' });
      }
    })();
  }, []);

  const degraded = data?.degraded ? data : null;

  /** 面包屑（回到上一级）：全部产物 › 项目 › 任务，段段可点。 */
  const breadcrumb = useMemo(() => {
    const segs: { label: string; onSelect: () => void; active: boolean }[] = [
      { label: '全部产物', onSelect: () => setSelected({ kind: 'root' }), active: selected.kind === 'root' },
    ];
    if (selected.kind === 'type') {
      segs.push({
        label: KIND_META[selected.artifactKind].label,
        onSelect: () => setSelected(selected),
        active: true,
      });
    }
    if (selected.kind === 'task') {
      const proj = projects.find((p) => p.project_id === selected.projectId);
      segs.push({
        label: proj?.title || proj?.project_id || selected.projectId,
        onSelect: () => setSelected({ kind: 'project', projectId: selected.projectId }),
        active: false,
      });
      segs.push({
        label: (proj && 'nodes' in proj && proj.nodes.find(node => node.task_id === selected.taskId)?.title) || selected.taskId,
        onSelect: () => setSelected(selected),
        active: true,
      });
    }
    if (selected.kind === 'project') {
      const proj = projects.find((p) => p.project_id === selected.projectId);
      segs.push({
        label: proj?.title || proj?.project_id || selected.projectId,
        onSelect: () => setSelected(selected),
        active: true,
      });
    }
    return segs;
  }, [selected, projects]);

  return (
    <div className="space-y-4">
      <SectionHeader
        title="产物"
        isLive
        onRefresh={() => void refresh()}
        isRefreshing={loading}
        actions={
          <div className="flex items-center gap-2">
            <Select value={sort} onValueChange={(v) => setSort(v as SortMode)}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="time_desc">时间 新→旧</SelectItem>
                <SelectItem value="time_asc">时间 旧→新</SelectItem>
                <SelectItem value="name">名称 A→Z</SelectItem>
              </SelectContent>
            </Select>
            <Select value={teamFilter} onValueChange={value => {
              setTeamFilter(value);
              setSelected({ kind: 'root' });
              setPreview(null);
            }}>
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部团队</SelectItem>
                {teamNames.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      />

      {loadError && (
        <div className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">
          <CircleAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>项目列表加载失败：{loadError}</span>
        </div>
      )}

      {(nodeError || failedNodes > 0) && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">
          {nodeError ? '任务列表加载失败' : `${failedNodes} 个任务的产物加载失败`}，请刷新重试。
        </p>
      )}
      {degraded && (
        <div className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <CircleAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-medium">
              {degraded.degradedReason === 'api-not-deployed'
                ? 'Controller 未升级到含项目产物列表的版本（404）'
                : 'Controller 项目列表请求失败'}
            </p>
            {degraded.error && (
              <p className="mt-1 break-all text-muted-foreground">{degraded.error.slice(0, 220)}</p>
            )}
            <p className="mt-1 text-muted-foreground">
              项目产物暂不可用，任务产物仍可单独加载。
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col lg:flex-row items-stretch overflow-hidden rounded-lg border bg-background/40" style={{ minHeight: 420 }}>
        {/* 左栏：产物树（全部 / 类型分类 / 项目→任务）；小屏改横排整宽，详情在下 */}
        <div className="w-full min-w-0 lg:w-[clamp(18rem,27vw,25rem)] shrink-0 overflow-y-auto border-b lg:border-b-0 lg:border-r bg-muted/20 p-2 lg:max-h-[calc(100vh-320px)]" style={{ minHeight: 420 }}>
          <TreeRow
            label="全部产物"
            icon={FolderOpen}
            selected={selected.kind === 'root'}
            onClick={() => setSelected({ kind: 'root' })}
            trailing={allFiles.length > 0 ? String(allFiles.length) : undefined}
          />
          {KIND_ORDER.map((k) => {
            const meta = KIND_META[k];
            const KindIcon = meta.icon;
            return (
              <TreeRow
                key={k}
                label={meta.label}
                icon={KindIcon}
                depth={1}
                selected={selected.kind === 'type' && selected.artifactKind === k}
                onClick={() => setSelected({ kind: 'type', artifactKind: k })}
                trailing={kindCounts[k] > 0 ? String(kindCounts[k]) : undefined}
              />
            );
          })}
          <button
            type="button"
            className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs cursor-pointer hover:bg-muted"
            onClick={() => setProjectsGroupOpen((v) => !v)}
          >
            {projectsGroupOpen ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">任务与项目产物</span>
            <span className="ml-auto text-xs text-muted-foreground">
              {sortedProjects.length > 0 ? String(sortedProjects.length) : ''}
            </span>
          </button>
          {projectsGroupOpen && (
            <>
              {sortedProjects.length === 0 && !loading && !degraded && (
                <p className="px-2 py-3 text-xs text-muted-foreground">暂无任务产物或项目</p>
              )}
              {sortedProjects.map((project) => {
                const tasks = 'nodes' in project ? project.nodes : tasksByProject[project.project_id];
                const isExpanded = !!expanded[project.project_id];
                const ts = projectTs(project);
                const title = project.title || project.project_id;
                return (
                  <div key={project.project_id} className="ms-10 min-w-0">
                    <div
                      className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-xs cursor-pointer hover:bg-muted ${
                        selected.kind === 'project' && selected.projectId === project.project_id
                          ? 'bg-muted font-medium'
                          : ''
                      }`}
                      onClick={() => {
                        setSelected({ kind: 'project', projectId: project.project_id });
                        if (!isExpanded) toggleProject(project);
                      }}
                    >
                      <button
                        type="button"
                        className="shrink-0 rounded p-0.5 hover:bg-muted-foreground/10"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleProject(project);
                        }}
                        aria-label={isExpanded ? '折叠' : '展开'}
                      >
                        {tasksLoading[project.project_id] ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1">
                          <span className="min-w-0 [overflow-wrap:anywhere]" title={title}>
                            {title}
                          </span>
                          {project.status && project.status !== 'active' && (
                            <Badge variant="secondary" className="ml-auto h-4 px-1 text-xs shrink-0">
                              {project.status}
                            </Badge>
                          )}
                        </div>
                        {(project.team_id || ts > 0) && (
                          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            {project.team_id || ''}
                            {project.team_id && ts > 0 ? ' · ' : ''}
                            {ts > 0 ? formatTime(ts) : ''}
                          </p>
                        )}
                      </div>
                    </div>
                    {isExpanded && (
                      <div className="ms-7 min-w-0 border-s ps-3">
                        {tasksError[project.project_id] && (
                          <p className="px-1.5 py-1 text-xs text-red-600 dark:text-red-400 [overflow-wrap:anywhere]">
                            {tasksError[project.project_id]}
                          </p>
                        )}
                        {tasks && tasks.length === 0 && (
                          <p className="px-1.5 py-1 text-xs text-muted-foreground">无任务</p>
                        )}
                        {tasks?.map((task) => {
                          const taskFiles = allFiles.filter(
                            (f) => f.projectId === project.project_id && f.taskId === task.task_id,
                          );
                          return (
                            <div
                              key={task.task_id}
                              className={`flex items-center gap-1 rounded-md px-1.5 py-1 text-xs cursor-pointer hover:bg-muted ${
                                selected.kind === 'task' && selected.projectId === project.project_id && selected.taskId === task.task_id
                                  ? 'bg-muted font-medium'
                                  : ''
                              }`}
                              onClick={() =>
                                setSelected({
                                  kind: 'task',
                                  projectId: project.project_id,
                                  taskId: task.task_id,
                                })
                              }
                            >
                              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                                <span className="block font-medium" title={task.task_id}>
                                  {('title' in task && task.title) || task.task_id}
                                </span>
                                {task.assigned_to && <span className="block text-muted-foreground">{task.assigned_to}</span>}
                              </span>
                              <span className="shrink-0 text-right text-xs text-muted-foreground">
                                {task.status && <span className="block">{nodeStatus[task.status] || task.status}</span>}
                                {'failed' in task && task.failed ? '加载失败' : `${taskFiles.length} 文件`}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* 右栏：面包屑（回上级）+ 文件列表 */}
        <div className="min-w-0 flex-1 overflow-y-auto p-3" style={{ maxHeight: 'calc(100vh - 320px)', minHeight: 420 }}>
          <nav className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground" aria-label="当前层级">
            {breadcrumb.map((seg, i) => (
              <span key={i} className="flex items-center gap-1 min-w-0">
                {i > 0 && (
                  <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                )}
                <button
                  type="button"
                  className={`min-w-0 text-left [overflow-wrap:anywhere] hover:text-foreground hover:underline ${
                    seg.active ? 'font-medium text-foreground cursor-default' : ''
                  }`}
                  onClick={() => !seg.active && seg.onSelect()}
                  disabled={seg.active}
                >
                  {seg.label}
                </button>
              </span>
            ))}
          </nav>
          {visibleFiles.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
              <SearchX className="h-8 w-8" aria-hidden="true" />
              <p className="text-xs">
                {loading ? '正在加载产物…' : selected.kind === 'task' || selected.kind === 'project'
                  ? '当前节点暂无交付文件'
                  : '该分类下还没有文件'}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {visibleFiles.map((entry) => {
                const meta = KIND_META[entry.kind];
                const KindIcon = meta.icon;
                return (
                  <div
                    key={entry.key}
                    className="flex items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-xs cursor-pointer hover:border-border hover:bg-muted/50"
                    onClick={() => openPreview(entry)}
                    title="点击预览"
                  >
                    <KindIcon className={`h-4 w-4 shrink-0 ${meta.className}`} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium [overflow-wrap:anywhere]" title={entry.name}>
                        {entry.name}
                      </p>
                      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {entry.source}
                        {entry.file ? (entry.file.kind === 'intermediate' ? ' · 中间产物' : '') : entry.path ? '' : ' · 结果文件'}
                      </p>
                    </div>
                    <Badge variant="secondary" className="h-4 px-1 text-xs shrink-0">
                      {meta.label}
                    </Badge>
                    <span className="hidden max-w-[35%] text-xs text-muted-foreground sm:inline [overflow-wrap:anywhere]">
                      {entry.taskLabel}
                    </span>
                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        title="预览"
                        onClick={() => openPreview(entry)}
                      >
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                      <ArtifactDownloadButton
                        href={fileHref(entry)}
                        filename={entry.name}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 预览对话框（9/14 加宽：max-w-2xl→max-w-5xl，内容 70vh） */}
      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className={preview?.status === 'document'
          ? 'inset-y-0 left-auto right-0 top-0 flex h-dvh w-[min(52rem,100vw)] max-w-none translate-x-0 translate-y-0 flex-col rounded-none sm:max-w-none'
          : 'sm:max-w-5xl max-w-[95vw]'}>
          <DialogHeader>
            <DialogTitle className="pr-6 [overflow-wrap:anywhere]">
              {preview ? `${preview.entry.name} — 预览` : ''}
            </DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {preview ? `${preview.entry.source} · ${preview.entry.taskLabel}` : ''}
            </DialogDescription>
          </DialogHeader>
          {preview?.status === 'document' && (
            <div className="min-h-0 flex-1 overflow-hidden rounded-md border">
              <DocumentPreview
                url={fileHref(preview.entry)}
                filename={preview.entry.name}
              />
            </div>
          )}
          {preview && preview.status !== 'document' && (
            <div className="max-h-[70vh] overflow-y-auto rounded-md border bg-muted/20 p-3">
              {preview.status === 'confirm' && (
                <div className="space-y-3">
                  <p>可能含有敏感信息，请确认后查看。</p>
                  <Button onClick={() => openPreview(preview.entry, true)}>确认查看</Button>
                </div>
              )}
              {preview.status === 'loading' && (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  加载中…
                </div>
              )}
              {preview.status === 'error' && (
                <p className="flex items-center gap-2 text-xs text-red-600 dark:text-red-400">
                  <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  预览失败：{preview.error}
                </p>
              )}
              {preview.status === 'binary' && (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <CircleAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {`二进制或超过 ${previewMaxBytesLabel()} 的文件不支持内联预览，请直接用「下载」。`}
                </p>
              )}
              {preview.status === 'ready' &&
                (preview.entry.kind === 'image' ? (
                  <img
                    src={fileHref(preview.entry)}
                    alt={preview.entry.name}
                    className="max-w-full rounded-md"
                  />
                ) : ['md', 'markdown'].includes(extOf(preview.entry.name)) ? (
                  <MarkdownMessage content={preview.text ?? ''} formattedContent={undefined} />
                ) : ['html', 'htm'].includes(extOf(preview.entry.name)) ? (
                  <div className="space-y-2">
                    <div className="flex justify-end">
                      <ArtifactDownloadButton
                        href={fileHref(preview.entry)}
                        filename={preview.entry.name}
                        withLabel
                      />
                    </div>
                    <HtmlPreview
                      html={preview.text ?? ''}
                      title={`${preview.entry.name} 预览`}
                      interactive={preview.entry.file ? false : undefined}
                      baseHref={fileHref(preview.entry)}
                    />
                  </div>
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                    {preview.text}
                  </pre>
                ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TreeRow({
  label,
  icon: Icon,
  depth = 0,
  selected,
  onClick,
  trailing,
}: {
  label: string;
  icon: LucideIcon;
  depth?: number;
  selected: boolean;
  onClick: () => void;
  trailing?: string;
}) {
  return (
    <div
      className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs cursor-pointer hover:bg-muted ${
        selected ? 'bg-muted font-medium' : ''
      }`}
      style={{ marginLeft: depth * 12 }}
      onClick={onClick}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="truncate">{label}</span>
      {trailing && <span className="ml-auto text-xs text-muted-foreground">{trailing}</span>}
    </div>
  );
}

/** 下载（fetch→blob，代理透传 controller JSON 错误体→toast 真实原因）。
 *  与 projects-section 的 ArtifactLink 同款语义（独立实现避免跨 section 耦合）。 */
function ArtifactDownloadButton({
  href,
  filename,
  withLabel = false,
}: {
  href: string;
  filename: string;
  withLabel?: boolean;
}) {
  const [downloading, setDownloading] = useState(false);
  const handleDownload = async () => {
    setDownloading(true);
    try {
      const res = await fetch(href, { cache: 'no-store' });
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const body = (await res.json()) as { error?: string; message?: string };
          if (typeof body?.message === 'string' && body.message) detail = body.message;
          else if (typeof body?.error === 'string' && body.error) detail = body.error;
        } catch {
          // non-JSON error body
        }
        toast.error(`下载失败：${detail}`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(`下载失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDownloading(false);
    }
  };
  return (
    <Button
      variant="ghost"
      size={withLabel ? 'sm' : 'icon'}
      className={withLabel ? 'h-7 text-xs' : 'h-7 w-7'}
      title="下载"
      disabled={downloading}
      onClick={() => void handleDownload()}
    >
      {downloading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      {withLabel && '下载'}
    </Button>
  );
}
