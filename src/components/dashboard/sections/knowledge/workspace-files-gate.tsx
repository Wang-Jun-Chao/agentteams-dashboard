'use client';

import type { ReactNode } from 'react';
import { useDeploymentMode } from '@/hooks/use-deployment-mode';

// The workspace reader depends on the embedded Controller's Docker proxy.
// Wait before mounting either reader so their effects cannot race mode detection.
export function WorkspaceFilesGate({ children }: { children: ReactNode }) {
  const { mode, isLoading } = useDeploymentMode();
  if (isLoading) {
    return <p role="status" className="text-sm text-muted-foreground">正在确认部署模式…</p>;
  }
  if (mode === 'k8s') {
    return (
      <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
        当前 Kubernetes 部署暂不支持浏览或编辑 Agent 工作区中的知识库文件。此功能需要嵌入式部署。
      </p>
    );
  }
  return children;
}
