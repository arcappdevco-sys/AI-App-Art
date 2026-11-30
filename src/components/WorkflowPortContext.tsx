"use client";

import { createContext, useContext } from "react";
import { Position } from "@xyflow/react";

export const WorkflowPortContext = createContext<{ vertical: boolean; inputs: string[] }>({
  vertical: false,
  inputs: [],
});

export function verticalPortOffset(names: string[], name: string) {
  const index = names.indexOf(name);
  return `${((index < 0 ? 0 : index) + 1) * 100 / (names.length + 1)}%`;
}

export function useWorkflowInputPort(name: string) {
  const { vertical, inputs } = useContext(WorkflowPortContext);
  return {
    position: vertical ? Position.Top : Position.Left,
    ...(vertical ? { left: verticalPortOffset(inputs, name) } : {}),
  };
}
