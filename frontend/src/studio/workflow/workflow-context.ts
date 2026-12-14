import { createContext } from 'react';
import type { FlowNodeEntity } from '@flowgram.ai/fixed-layout-editor';

export const WorkflowStudioContext = createContext<{
  selectedId: string | null;
  onSelect: (node: FlowNodeEntity) => void;
  onChanged: () => void;
  formFieldLabels: Record<string, string>;
}>({
  selectedId: null,
  onSelect: () => {},
  onChanged: () => {},
  formFieldLabels: {},
});
