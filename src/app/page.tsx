"use client";

import "@xyflow/react/dist/style.css";
import "./flow.css";
import "./canvas-groups.css";
import "./example-drag.css";
import "./ollama-chat.css";
import "../components/StoryboardTab.css";
import {
  useCallback, useEffect, useMemo, useRef, useState,
  type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent,
} from "react";
import { useRouter } from "next/navigation";
import ApiKeySetupRedirect from "@/components/ApiKeySetupRedirect";
import {
  ReactFlow, Background, Controls, MiniMap, addEdge,
  useNodesState, useEdgesState, type Connection, type Edge, type Node, type ReactFlowInstance,
} from "@xyflow/react";
import { registry } from "@/lib/registry";
import { storyboardConnectionCompatible } from "@/lib/storyboard-connection-compatibility";
import { commercialPlan, commercialRequest, isCommercialType } from "@/lib/commercial";
import { runGraph } from "@/lib/executor";
import { ATLAS_AUDIO_NODE_TYPES, workflowAudioAssetId } from "@/lib/atlas-audio";
import { pollAtlasAudio } from "@/lib/atlas-audio-client";
import { saveGeneratedAudio } from "@/lib/generated-audio-storage";
import { readWorkflowAudioJob, writeWorkflowAudioJob } from "@/lib/atlas-audio-job-storage";
import {
  estimateNodeCost,
  getLowSettingsProfile,
  lowSettingsDescription,
  lowSettingsNodeLabel,
} from "@/lib/runModeLowSettings";
import { normalizeVeoParams } from "@/lib/veo";
import { normalizeOmniParams, OMNI_MODELS, OMNI_TASKS } from "@/lib/omni";
import { normalizeKlingParams, KLING_MODELS, KLING_TASKS } from "@/lib/kling";
import { normalizeWanParams, WAN_NODE_TYPE } from "@/lib/wan";
import { deleteWanDocument } from "@/lib/wan-storage";
import { MINIMAX_NODE_TYPE, normalizeMiniMaxParams } from "@/lib/minimax";
import { FLUX3_DEFAULTS, FLUX3_NODE_TYPE, normalizeFlux3Params } from "@/lib/flux3";
import { FLUX3_VIDEO_NODE_TYPE } from "@/lib/flux3-video";
import {
  createFirstLastFrameWorkflowNodes,
  createImageToVideoWorkflowNodes,
  createWorkflowNodes,
  createCommercialPresetWorkflow,
  availableStoryboardPosition,
  createCharacterSheetWorkflowNodes,
  getFirstLastFrameModelOptions,
  getImageToVideoModelOptions,
  getStoryboardVideoParamOverrides,
  videoModelTypes,
} from "@/lib/workflow-node-factory";
import {
  createVfxRelightWorkflow,
  VFX_EXTRACT_FRAME_NODE_TYPE,
  VFX_LIGHTING_REFERENCE_NODE_TYPE,
  VFX_VIDEO_REFINE_NODE_TYPE,
} from "@/lib/vfx-relight";
import { validateWorkflow, type WorkflowValidationIssue } from "@/lib/workflow-validation";
import type { Graph, NodeStatus } from "@/lib/types";
import WorkflowNode, { WorkflowRunContext, mediaFileType, resolveMediaBlob } from "@/components/WorkflowNode";
import { ConnectionNodeMenu, useConnectionNodeMenu } from "@/components/ConnectionNodeMenu";
import VideoEditor, { type VideoAsset } from "@/components/VideoEditor";
import Compositor from "@/components/Compositor";
import StoryboardTab from "@/components/StoryboardTab";
import WorkspaceHelp from "@/components/WorkspaceHelp";
import VisualizeCanvas from "@/components/VisualizeCanvas";
import { normalizeVisualizeGraph, type VisualizeGraph } from "@/lib/visualize";
import ProjectFolderControl from "@/components/ProjectFolderControl";
import {
  addMediaToProjectFolder,
  loadProjectWorkspaceState,
  readOrCreateProjectManifest,
  saveProjectWorkspaceState,
  type ProjectFolderSession,
} from "@/lib/project-folder-storage";
import { isProjectWorkspaceView, type ProjectWorkspaceView } from "@/lib/project-workspace";
import type { ProjectManifestAsset } from "@/lib/project-manifest";
import {
  archiveLegacyStoryboardNodes, hasValidWorkflowEdgeReferences, normalizeLegacyStoryboardArchive,
  stripInvalidWorkflowConnections, type LegacyStoryboardArchive,
} from "@/lib/workflow-storage";
import {
  createEmptyStoryboard,
  normalizeStoryboard,
  type StoryboardCharacter,
  type StoryboardData,
  type StoryboardGeneratedTake,
} from "@/lib/StoryboardData";
import {
  buildStoryboardVideoPrompt,
  characterWithUnapprovedSheet,
  collectStoryboardVideoCandidates,
  rebindStoryboardWorkflowReferences,
  resolveWorkflowCharacterReferences,
  resolveWorkflowStoryboardFrames,
  resolveCharacterSheetTarget,
  type StoryboardVideoCandidate,
} from "@/lib/storyboard-workflow";
import { loadApprovedCharacterReferenceImage, loadCharacterReferenceFile } from "@/lib/project-character-reference";
import { buildStoryboardCharacterSheetPrompt } from "@/lib/StoryboardFrameGeneration";
import { storyboardImageDataUrl, storyboardReferenceImageDataUrl } from "@/lib/StoryboardImages";
import {
  buildCharacterMultiViewPrompt, buildHeroPrompt, connectedHeroCharacters, HERO_MODELS, HERO_RATIOS, heroCharacterSnapshot, parseHeroAsset,
} from "@/lib/storyboard2-hero";
import { buildReferenceSheetPrompt, connectedSheetSource, parseSheetAsset, SHEET_MODELS } from "@/lib/storyboard2-sheet";
import { connectedCharacterVideoSource } from "@/lib/storyboard2-turnaround";
import { isMultiViewVideoSource, TURNAROUND_VIDEO_MODELS, turnaroundVideoRequest, turnaroundVideoRequestForPrompt, turnaroundVideoSettings, validateMultiViewVideoModel } from "@/lib/storyboard2-turnaround-video";
import {
  appendLocationImageVersion, buildLocationHeroPrompt, buildLocationMultiViewPrompt, buildLocationSheetPrompt, buildLocationVideoPrompt, connectedLocationHeroes,
  connectedLocationSheetSource, connectedLocationVideoSource, locationImageVersions, locationVideoMotion,
} from "@/lib/storyboard2-location-assets";
import { normalizeShotBreakdown, verifyNumberedShots } from "@/lib/storyboard2-shot-breakdown";
import { appendFrameVersion, shotFramePlan, storyboardShotNodes, frameVersions } from "@/lib/storyboard2-frames";
import { firstStoryboardReference, storyboardSheetPlan } from "@/lib/storyboard2-sheet-board";
import { adjustAutomaticStoryboardPosition, automaticUpdatedStoryboard } from "@/lib/storyboard2-auto-board";
import { automaticPanelSplitter } from "@/lib/storyboard-panel-auto";
import { inspectImageDataUrlMetadata, inspectMediaAssetMetadata } from "@/lib/project-media-browser";
import { normalizeStoryboardCharacterAnalysis } from "@/lib/storyboard-character-analysis";
import { applyLocationDescription, approvedLocationOutput, locationDescriptionTarget, normalizeLocationAnalysis } from "@/lib/storyboard2-location-review";
import { splitLocationDescription } from "@/lib/storyboard2-location-description";
import {
  createUnknownMediaAssetMetadata,
  extraWorkflowGeneratedImages,
  projectMediaFromManifest,
  workflowOutputMediaId,
  workflowOutputSnapshotMediaId,
  workflowOutputMediaSource,
  type ProjectMediaAsset,
} from "@/lib/project-media";
import {
  isWorkflowVideoSnapshotSuppressed,
  listProjectMediaAssets,
  loadProjectMediaFile,
  registerProjectMediaAsset,
  restoreWorkflowVideoSnapshot,
} from "@/lib/project-media-storage";
import { saveGeneratedWorkflowImage } from "@/lib/workflow-generated-image";
import CanvasGroups from "@/components/CanvasGroups";
import { ExampleDragPreview, useExampleDrag } from "@/components/ExampleDrag";
import OllamaChat from "@/components/OllamaChat";
import { createCanvasGroup, groupBoundsForNodes, normalizeCanvasGroups, type CanvasGroup } from "@/lib/canvas-groups";
import { autoLayoutWorkflow } from "@/lib/workflow-layout";
import { CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM } from "@/lib/canvas-zoom";
import { useCanvasNodeWheelZoom } from "@/lib/use-canvas-node-wheel-zoom";
import {
  type OllamaApplyResult,
  type OllamaPromptApplyResult,
  type OllamaPromptContext,
  type OllamaPromptContextInput,
} from "@/lib/ollama-chat";
import {
  createOllamaStoryboardContext,
  OLLAMA_STORYBOARD_PROMPT_MAX_LENGTH,
  type OllamaStoryboardContext,
} from "@/lib/ollama-storyboard-context";
import { createOllamaWorkflowContext } from "@/lib/ollama-workflow-context";
import {
  findPromptAssistantTargets,
  validatePromptAssistantCandidate,
} from "@/lib/prompt-assistant-profiles";

const nodeTypes = { workflow: WorkflowNode };
const storyboardVideoModelOptions = getImageToVideoModelOptions(registry);
const storyboardFirstLastFrameModelOptions = getFirstLastFrameModelOptions(registry);
const WORKFLOWS_STORAGE_KEY = "fal-flow:workflows";
const LEGACY_WORKFLOW_STORAGE_KEY = "fal-flow:workflow";
const UI_THEME_STORAGE_KEY = "fal-flow:ui-theme";
const UI_BUTTON_COLOR_STORAGE_KEY = "fal-flow:ui-button-color";
const UI_RUN_MODE_STORAGE_KEY = "fal-flow:run-mode";
const DEFAULT_WORKFLOW_NAME = "Untitled workflow";
const UI_THEMES = ["midnight", "ocean", "violet", "light"] as const;
type UiTheme = (typeof UI_THEMES)[number];
const UI_BUTTON_COLORS = ["blue", "violet", "coral", "amber", "slate"] as const;
type UiButtonColor = (typeof UI_BUTTON_COLORS)[number];
const RUN_MODES = ["all", "low"] as const;
type RunMode = (typeof RUN_MODES)[number];
const UI_THEME_LABELS: Record<UiTheme, string> = {
  midnight: "Midnight",
  ocean: "Ocean",
  violet: "Violet",
  light: "Light",
};
const UI_BUTTON_COLOR_LABELS: Record<UiButtonColor, string> = {
  blue: "Blue",
  violet: "Violet",
  coral: "Coral",
  amber: "Amber",
  slate: "Slate",
};
const imageModelGroups = [
  { provider: "Google", access: "FREE TIER", types: ["google/gemini-image"] },
  { provider: "fal", access: "PAID · API CONNECTED", types: ["fal/nano-banana"] },
  { provider: "Atlas Cloud", access: "ATLAS CLOUD API · FLUX 3", types: [FLUX3_NODE_TYPE] },
  {
    provider: "OpenAI",
    access: "PAID · API CONNECTED",
    types: ["openai/gpt-image"],
  },
] as const;
const utilityGroups = [
  { title: "Inputs", types: ["input/prompt", "input/image", "input/video", "input/number"] },
  { title: "Outputs", types: ["output/preview"] },
  { title: "Advanced", types: ["fal/model"] },
  { title: "VFX", types: [VFX_EXTRACT_FRAME_NODE_TYPE, VFX_LIGHTING_REFERENCE_NODE_TYPE, VFX_VIDEO_REFINE_NODE_TYPE] },
] as const;

type SavedWorkflow = {
  id: string;
  name: string;
  nodes: Node[];
  edges: Edge[];
  groups: CanvasGroup[];
  storyboard: StoryboardData;
  updatedAt: number;
  workspace?: "storyboard2";
  legacyStoryboardArchive?: LegacyStoryboardArchive;
};

type WorkflowLibrary = {
  version: 1;
  activeWorkflowId: string;
  workflows: SavedWorkflow[];
  characters: StoryboardCharacter[];
  activeView: ProjectWorkspaceView;
  lastWorkflowId?: string;
  lastStoryboard2WorkflowId?: string;
  visualize?: VisualizeGraph;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeWorkflow(value: unknown): Pick<SavedWorkflow, "name" | "nodes" | "edges" | "groups" | "storyboard" | "legacyStoryboardArchive"> {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    throw new Error("Workflow file must contain nodes and edges arrays.");
  }
  if (value.version !== undefined && value.version !== 1) {
    throw new Error(`Workflow version ${String(value.version)} is not supported.`);
  }
  const rawWanNodeIds = new Set(value.nodes.flatMap((item) =>
    isRecord(item) && typeof item.id === "string" && isRecord(item.data) && item.data.type === WAN_NODE_TYPE
      ? [item.id]
      : []
  ));
  const rawMiniMaxNodeIds = new Set(value.nodes.flatMap((item) =>
    isRecord(item) && typeof item.id === "string" && isRecord(item.data) && item.data.type === MINIMAX_NODE_TYPE
      ? [item.id]
      : []
  ));
  const rawFlux3NodeIds = new Set(value.nodes.flatMap((item) =>
    isRecord(item) && typeof item.id === "string" && isRecord(item.data) && item.data.type === FLUX3_NODE_TYPE
      ? [item.id]
      : []
  ));
  const nodeIds = new Set<string>();
  const normalizedNodes = value.nodes.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id
      || !isRecord(item.position) || typeof item.position.x !== "number" || !Number.isFinite(item.position.x)
      || typeof item.position.y !== "number" || !Number.isFinite(item.position.y)
      || !isRecord(item.data) || typeof item.data.type !== "string"
      || (item.data.params !== undefined && !isRecord(item.data.params))) {
      throw new Error(`Workflow node ${index + 1} is invalid.`);
    }
    if (nodeIds.has(item.id)) throw new Error(`Workflow contains a duplicate node ID: ${item.id}.`);
    nodeIds.add(item.id);

    const data = item.data;
    const savedType = data.type as string;
    const legacyType = savedType === "openai/gpt-image-2.6-flare"
      || savedType === "openai/gpt-image-2.6-sunburst";
    const type = legacyType ? "openai/gpt-image" : savedType;
    if (!registry[type]) throw new Error(`Workflow contains an unsupported node type: ${type}.`);
    const legacyModel = savedType === "openai/gpt-image-2.6-flare"
      ? "GPT Image 2.6 · Flare"
      : savedType === "openai/gpt-image-2.6-sunburst"
        ? "GPT Image 2.6 · Sunburst"
        : undefined;
    const params = isRecord(data.params) ? data.params : {};
    const autoOwner = data.autoCreatedFor ?? data.wanAutoCreatedFor;
    const autoRole = data.autoCreatedRole ?? data.wanAutoCreatedRole;
    const isWanAutoImage = type === "input/image" && typeof autoOwner === "string" && rawWanNodeIds.has(autoOwner);
    const isMiniMaxAutoImage = type === "input/image" && typeof autoOwner === "string" && rawMiniMaxNodeIds.has(autoOwner);
    const isFlux3AutoImage = type === "input/image" && typeof autoOwner === "string" && rawFlux3NodeIds.has(autoOwner);
    const minNodeHeight = type === "input/prompt" ? 220 : 160;
    const width = typeof item.width === "number" && Number.isFinite(item.width)
      && item.width >= 250 && item.width <= 900 ? item.width : undefined;
    const height = typeof item.height === "number" && Number.isFinite(item.height)
      && item.height >= minNodeHeight && item.height <= 1200 ? item.height : undefined;
    return {
      id: item.id,
      type: "workflow",
      position: item.position as Node["position"],
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
      data: {
        ...data,
        type,
        params: type === WAN_NODE_TYPE
          ? normalizeWanParams(params)
          : type === MINIMAX_NODE_TYPE
            ? normalizeMiniMaxParams(params)
          : type === FLUX3_NODE_TYPE
            ? normalizeFlux3Params(params)
          : {
            ...params,
            ...(legacyModel ? { model: legacyModel } : {}),
            ...(type === "video/veo" ? normalizeVeoParams(params) : {}),
            ...(type === "video/google-omni" ? normalizeOmniParams(params) : {}),
            ...(type === "video/kling" ? normalizeKlingParams(params) : {}),
          },
        ...(isWanAutoImage || isMiniMaxAutoImage || isFlux3AutoImage ? {
          autoCreatedFor: autoOwner,
          autoCreatedRole: autoRole,
        } : {}),
        status: "idle",
        log: "",
      },
    } as Node;
  });
  const seenWanAutoRoles = new Set<string>();
  const duplicateWanAutoIds = new Set<string>();
  const seenMiniMaxAutoRoles = new Set<string>();
  const duplicateMiniMaxAutoIds = new Set<string>();
  const seenFlux3AutoRoles = new Set<string>();
  const duplicateFlux3AutoIds = new Set<string>();
  for (const node of normalizedNodes) {
    const data = node.data as { autoCreatedFor?: string; autoCreatedRole?: string; type?: string };
    if (data.type !== "input/image" || !data.autoCreatedFor || !data.autoCreatedRole) continue;
    const key = `${data.autoCreatedFor}\u0000${data.autoCreatedRole}`;
    if (rawWanNodeIds.has(data.autoCreatedFor)) {
      if (seenWanAutoRoles.has(key)) duplicateWanAutoIds.add(node.id);
      else seenWanAutoRoles.add(key);
    }
    if (rawMiniMaxNodeIds.has(data.autoCreatedFor)) {
      if (seenMiniMaxAutoRoles.has(key)) duplicateMiniMaxAutoIds.add(node.id);
      else seenMiniMaxAutoRoles.add(key);
    }
    if (rawFlux3NodeIds.has(data.autoCreatedFor)) {
      if (seenFlux3AutoRoles.has(key)) duplicateFlux3AutoIds.add(node.id);
      else seenFlux3AutoRoles.add(key);
    }
  }
  const duplicateAutoIds = new Set([...duplicateWanAutoIds, ...duplicateMiniMaxAutoIds, ...duplicateFlux3AutoIds]);
  const nodes = normalizedNodes.filter((node) => !duplicateAutoIds.has(node.id));
  const edgeIds = new Set<string>();
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const edges = value.edges.filter((item) =>
    !isRecord(item) || !duplicateAutoIds.has(String(item.source))
  ).map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id
      || typeof item.source !== "string" || !nodeIds.has(item.source)
      || typeof item.target !== "string" || !nodeIds.has(item.target)
      || typeof item.sourceHandle !== "string" || typeof item.targetHandle !== "string") {
      throw new Error(`Workflow connection ${index + 1} is invalid or references a missing node.`);
    }
    if (edgeIds.has(item.id)) throw new Error(`Workflow contains a duplicate connection ID: ${item.id}.`);
    edgeIds.add(item.id);
    const sourceType = (nodesById.get(item.source)!.data as { type: string }).type;
    const targetType = (nodesById.get(item.target)!.data as { type: string }).type;
    const sourcePort = registry[sourceType].outputs[item.sourceHandle];
    const targetPort = registry[targetType].inputs[item.targetHandle];
    if (!sourcePort || !targetPort
      || (sourcePort !== targetPort && sourcePort !== "any" && targetPort !== "any")) {
      throw new Error(`Workflow connection ${index + 1} uses incompatible or unknown ports.`);
    }
    return item as unknown as Edge;
  });
  return {
    name: typeof value.name === "string" && value.name.trim()
      ? value.name.trim().slice(0, 80)
      : DEFAULT_WORKFLOW_NAME,
    nodes,
    edges,
    groups: normalizeCanvasGroups(value.groups),
    storyboard: normalizeStoryboard(value.storyboard),
    ...(value.legacyStoryboardArchive !== undefined
      ? { legacyStoryboardArchive: normalizeLegacyStoryboardArchive(value.legacyStoryboardArchive) } : {}),
  };
}

function normalizeWorkflowLibrary(value: unknown): {
  library: WorkflowLibrary;
  removedConnections: number;
  archivedNodes: number;
} {
  if (!isRecord(value) || (value.version !== undefined && value.version !== 1)
    || !Array.isArray(value.workflows) || value.workflows.length === 0) {
    throw new Error("Saved workflow library is invalid.");
  }
  let removedConnections = 0;
  let archivedNodes = 0;
  const workflows = value.workflows.map((item, index) => {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id) {
      throw new Error(`Saved workflow ${index + 1} is invalid.`);
    }
    const archived = item.workspace === "storyboard2" ? archiveLegacyStoryboardNodes(item) : { workflow: item, removed: 0 };
    archivedNodes += archived.removed;
    const sanitized = stripInvalidWorkflowConnections(archived.workflow);
    removedConnections += sanitized.removed;
    return {
      id: item.id,
      ...normalizeWorkflow(sanitized.workflow),
      ...(item.workspace === "storyboard2" ? { workspace: "storyboard2" as const } : {}),
      updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
    };
  });
  if (new Set(workflows.map((workflow) => workflow.id)).size !== workflows.length) {
    throw new Error("Saved workflow library contains duplicate workflow IDs.");
  }
  if (value.characters !== undefined && !Array.isArray(value.characters)) {
    throw new Error("Saved character library is invalid.");
  }
  const seenCharacterIds = new Set<string>();
  const characterValues = [
    ...(Array.isArray(value.characters) ? value.characters : []),
    ...workflows.flatMap((workflow) => workflow.storyboard.characters ?? []),
  ].filter((character) => {
    if (!isRecord(character) || typeof character.id !== "string" || !character.id.trim()) return true;
    if (seenCharacterIds.has(character.id)) return false;
    seenCharacterIds.add(character.id);
    return true;
  });
  const characters = normalizeStoryboard({
    version: 1,
    characters: characterValues,
    scenes: [],
  }).characters ?? [];
  const workflowsWithoutEmbeddedCharacters = workflows.map((workflow) => ({
    ...workflow,
    storyboard: { ...workflow.storyboard, characters: [] },
  }));
  const activeWorkflowId = workflows.some((workflow) => workflow.id === value.activeWorkflowId)
    ? value.activeWorkflowId as string
    : workflows[0].id;
  return {
    library: {
      version: 1,
      activeWorkflowId,
      workflows: workflowsWithoutEmbeddedCharacters,
      characters,
      visualize: normalizeVisualizeGraph(value.visualize),
      activeView: value.activeView === "storyboard" ? "workflow"
        : isProjectWorkspaceView(value.activeView) ? value.activeView : "workflow",
      lastWorkflowId: workflows.find((workflow) => workflow.id === value.lastWorkflowId && !workflow.workspace)?.id
        ?? workflows.find((workflow) => workflow.id === activeWorkflowId && !workflow.workspace)?.id
        ?? workflows.find((workflow) => !workflow.workspace)?.id,
      lastStoryboard2WorkflowId: workflows.find((workflow) => workflow.id === value.lastStoryboard2WorkflowId && workflow.workspace === "storyboard2")?.id
        ?? workflows.find((workflow) => workflow.id === activeWorkflowId && workflow.workspace === "storyboard2")?.id
        ?? workflows.find((workflow) => workflow.workspace === "storyboard2")?.id,
    },
    removedConnections,
    archivedNodes,
  };
}

function createDefaultWorkflowLibrary(): WorkflowLibrary {
  const id = crypto.randomUUID();
  return {
    version: 1,
    activeWorkflowId: id,
    activeView: "workflow",
    characters: [],
    workflows: [{
      id,
      name: DEFAULT_WORKFLOW_NAME,
      nodes: [],
      edges: [],
      groups: [],
      storyboard: createEmptyStoryboard(),
      updatedAt: Date.now(),
    }],
  };
}

function readBrowserWorkflowLibrary(): {
  library: WorkflowLibrary;
  restored: boolean;
  legacyKey: boolean;
  removedConnections: number;
  archivedNodes: number;
} {
  const saved = window.localStorage.getItem(WORKFLOWS_STORAGE_KEY);
  if (saved) {
    const normalized = normalizeWorkflowLibrary(JSON.parse(saved));
    return {
      ...normalized,
      restored: true,
      legacyKey: false,
    };
  }
  const legacy = window.localStorage.getItem(LEGACY_WORKFLOW_STORAGE_KEY);
  if (!legacy) {
    return { library: createDefaultWorkflowLibrary(), restored: false, legacyKey: false, removedConnections: 0, archivedNodes: 0 };
  }
  const sanitized = stripInvalidWorkflowConnections(JSON.parse(legacy));
  const normalized = normalizeWorkflow(sanitized.workflow);
  const id = crypto.randomUUID();
  const characters = normalized.storyboard.characters ?? [];
  return {
    library: {
      version: 1,
      activeWorkflowId: id,
      activeView: "workflow",
      characters,
      workflows: [{
        id,
        ...normalized,
        storyboard: { ...normalized.storyboard, characters: [] },
        updatedAt: Date.now(),
      }],
    },
    restored: true,
    legacyKey: true,
    removedConnections: sanitized.removed,
    archivedNodes: 0,
  };
}

function workflowGenerationNodes(nodes: Node[]) {
  return nodes.flatMap((node) => {
    const data = node.data as { type?: string; params?: unknown };
    const type = data.type ?? "";
    const definition = registry[type];
    if (!definition || ["Input", "Output", "Assistant"].includes(definition.category)) return [];
    return [{
      id: node.id,
      type,
      label: lowSettingsNodeLabel(type, definition.label, isRecord(data.params) ? data.params : {}),
      params: isRecord(data.params) ? data.params : {},
    }];
  });
}

function formatRunCost(total: number, withoutEstimate: number) {
  const missing = withoutEstimate
    ? `; ${withoutEstimate} ${withoutEstimate === 1 ? "node has" : "nodes have"} no estimate`
    : "";
  return `~$${total.toFixed(3)}${missing}`;
}

export default function Page() {
  const router = useRouter();
  const [activeView, setActiveView] = useState<ProjectWorkspaceView>("workflow");
  const [workflowSection, setWorkflowSection] = useState<"builder" | "commercials">("builder");
  const [uiTheme, setUiTheme] = useState<UiTheme>("midnight");
  const [uiButtonColor, setUiButtonColor] = useState<UiButtonColor>("blue");
  const [runMode, setRunMode] = useState<RunMode>("all");
  const [runModeMenuOpen, setRunModeMenuOpen] = useState(false);
  const [runModeMenuPosition, setRunModeMenuPosition] = useState({ top: 0, right: 12 });
  const [themeError, setThemeError] = useState("");
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [fitInitialCanvas, setFitInitialCanvas] = useState(true);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [groups, setGroups] = useState<CanvasGroup[]>([]);
  const [visualize, setVisualize] = useState<VisualizeGraph>({ nodes: [], edges: [] });
  const [storyboard, setStoryboard] = useState<StoryboardData>(() => createEmptyStoryboard());
  const [projectCharacters, setProjectCharacters] = useState<StoryboardCharacter[]>([]);
  const [storyboardClearKey, setStoryboardClearKey] = useState(0);
  const [characterSheetReturnKey, setCharacterSheetReturnKey] = useState(0);
  const characterReviewDirty = useRef(false);
  const onCharacterReviewDirtyChange = useCallback((dirty: boolean) => {
    characterReviewDirty.current = dirty;
  }, []);

  const clearStoryboard = () => {
    setStoryboard(createEmptyStoryboard());
    setProjectCharacters([]);
    setStoryboardClearKey((k) => k + 1);
  };
  const [projectMediaAssets, setProjectMediaAssets] = useState<ProjectMediaAsset[]>([]);
  const [projectMediaScope, setProjectMediaScope] = useState<{ sessionKey: string; assets: ProjectManifestAsset[] } | null>(null);
  const [projectSession, setProjectSession] = useState<ProjectFolderSession | null>(null);
  const [projectSessionReady, setProjectSessionReady] = useState(false);
  const [projectSessionEpoch, setProjectSessionEpoch] = useState(0);
  const [projectSaving, setProjectSaving] = useState(false);
  const [projectSaveError, setProjectSaveError] = useState("");
  const [projectSaveStatus, setProjectSaveStatus] = useState("");
  const [registeredSaveHandlers, setRegisteredSaveHandlers] = useState({ editor: false, compositor: false });
  const groupCanvasRef = useRef<HTMLElement>(null);
  const groupFlowRef = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  useCanvasNodeWheelZoom(groupCanvasRef, groupFlowRef);
  const [workflowName, setWorkflowName] = useState(DEFAULT_WORKFLOW_NAME);
  const [workflows, setWorkflows] = useState<SavedWorkflow[]>([]);
  const [activeWorkflowId, setActiveWorkflowId] = useState("");
  const [ollamaPromptContext, setOllamaPromptContext] = useState<OllamaPromptContext | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageStatus, setStorageStatus] = useState("Loading saved workflow…");
  const [storageError, setStorageError] = useState("");
  const [generationSaveError, setGenerationSaveError] = useState("");
  const [isRunning, setIsRunning] = useState(false);
  const [lowSettingsNodeIds, setLowSettingsNodeIds] = useState<string[]>([]);
  const [lowRunSummary, setLowRunSummary] = useState("");
  const [validationIssues, setValidationIssues] = useState<WorkflowValidationIssue[]>([]);
  const [showValidation, setShowValidation] = useState(false);
  const cache = useRef(new Map());
  const abort = useRef<AbortController | null>(null);
  const runModeMenuRef = useRef<HTMLDivElement>(null);
  const runModeArrowRef = useRef<HTMLButtonElement>(null);
  const runModeOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lowRunSummaryTimer = useRef<number | null>(null);
  const runInProgress = useRef(false);
  const lastSavedPayload = useRef("");
  const workflowsRef = useRef<SavedWorkflow[]>([]);
  const projectCharactersRef = useRef<StoryboardCharacter[]>([]);
  const activeWorkflowIdRef = useRef("");
  const lastWorkflowIdRef = useRef("");
  const lastStoryboard2WorkflowIdRef = useRef("");
  const ollamaPromptContextRef = useRef<OllamaPromptContext | null>(null);
  const projectSessionRef = useRef<ProjectFolderSession | null>(null);
  const registeredMediaUrls = useRef(new Map<string, string>());
  const generatedImageSaves = useRef(new Map<string, Promise<void>>());
  const generatedVideoSaves = useRef(new Map<string, Promise<{
    asset: ProjectMediaAsset;
    file: File;
    projectName: string;
  }>>());
  const workflowSessionKey = projectSession?.sessionKey ?? "local";
  const connectionMenu = useConnectionNodeMenu(`${workflowSessionKey}:${activeWorkflowId}:${activeView}`);
  const ollamaStoryboardContext = useMemo(() => activeView === "storyboard" && activeWorkflowId
    ? createOllamaStoryboardContext(
      storyboard,
      activeWorkflowId,
      `${workflowSessionKey}:${activeWorkflowId}`,
    )
    : null, [activeView, activeWorkflowId, storyboard, workflowSessionKey]);
  const ollamaWorkflowContext = useMemo(() => (activeView === "workflow" || activeView === "storyboard2") && activeWorkflowId
    ? createOllamaWorkflowContext(
      nodes,
      edges,
      activeWorkflowId,
      `${workflowSessionKey}:${activeWorkflowId}`,
    )
    : null, [activeView, activeWorkflowId, edges, nodes, workflowSessionKey]);
  const loadedWorkflowSessionKey = useRef<string | null>(null);
  const workflowSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const editorSaveHandler = useRef<(() => Promise<void>) | null>(null);
  const compositorSaveHandler = useRef<(() => Promise<void>) | null>(null);

  const refreshProjectMediaAssets = useCallback(async () => {
    setProjectMediaAssets(await listProjectMediaAssets());
  }, []);
  useEffect(() => {
    projectCharactersRef.current = projectCharacters;
  }, [projectCharacters]);
  const saveCharacterReferenceAsset = useCallback(async (
    file: File,
    metadata: ProjectMediaAsset["metadata"],
    kind: "character-reference" | "storyboard-panel" | "commercial-reference" = "character-reference",
  ) => {
    if (!file.type.startsWith("image/") || file.size <= 0 || file.size > 20 * 1024 * 1024) {
      throw new Error("Character reference images must be non-empty image files of 20 MB or less.");
    }
    const sessionAtStart = projectSessionRef.current;
    const id = `${kind}:${crypto.randomUUID()}`;
    const asset: ProjectMediaAsset = {
      id,
      name: file.name,
      mediaKind: "image",
      mimeType: file.type,
      source: { kind: "storage", storageKey: id },
      metadata,
    };
    if (sessionAtStart) {
      const { manifest } = await readOrCreateProjectManifest(sessionAtStart.handle);
      if (manifest.id !== sessionAtStart.projectId) {
        throw new Error("The project folder changed before this character reference could be saved.");
      }
      if (projectSessionRef.current?.sessionKey !== sessionAtStart.sessionKey) {
        throw new Error("The active project changed before this character reference could be saved. Try again.");
      }
      if (!manifest.assets.some((entry) => entry.id === id)) {
        await addMediaToProjectFolder(sessionAtStart.handle, manifest, asset, file);
        setProjectSessionEpoch((current) => current + 1);
      }
    }
    const registered = await registerProjectMediaAsset(asset, file);
    if ((projectSessionRef.current?.sessionKey ?? null) !== (sessionAtStart?.sessionKey ?? null)) {
      throw new Error("The active project changed while this character reference was being saved. Try again.");
    }
    await refreshProjectMediaAssets();
    return registered.id;
  }, [refreshProjectMediaAssets]);
  const loadStoryboard2Hero = useCallback(async (assetId: string) => {
    const session = projectSessionRef.current;
    const file = await loadCharacterReferenceFile(assetId, session);
    if ((projectSessionRef.current?.sessionKey ?? null) !== (session?.sessionKey ?? null)) {
      throw new Error("The project changed while loading this hero image.");
    }
    if (!file.type.startsWith("image/")) throw new Error("The saved hero is not an image.");
    return file;
  }, []);
  const loadStoryboard2Video = useCallback(async (assetId: string) => {
    const session = projectSessionRef.current;
    const file = await loadCharacterReferenceFile(assetId, session);
    if ((projectSessionRef.current?.sessionKey ?? null) !== (session?.sessionKey ?? null)) {
      throw new Error("The project changed while loading the turnaround video.");
    }
    return file;
  }, []);
  const registerEditorSaveHandler = useCallback((handler: (() => Promise<void>) | null) => {
    editorSaveHandler.current = handler;
    setRegisteredSaveHandlers((current) => current.editor === (handler !== null)
      ? current
      : { ...current, editor: handler !== null });
  }, []);
  const registerCompositorSaveHandler = useCallback((handler: (() => Promise<void>) | null) => {
    compositorSaveHandler.current = handler;
    setRegisteredSaveHandlers((current) => current.compositor === (handler !== null)
      ? current
      : { ...current, compositor: handler !== null });
  }, []);
  const ensureWorkflowVideoSaved = useCallback((
    workflowId: string,
    nodeId: string,
    port: string,
    url: string,
    name: string,
    sessionAtStart = projectSessionRef.current,
  ) => {
    const taskKey = `${workflowId}:${nodeId}:${port}:${url}:${sessionAtStart?.sessionKey ?? "local"}`;
    const existingTask = generatedVideoSaves.current.get(taskKey);
    if (existingTask) return existingTask;

    const saving = (async () => {
      const assetId = await workflowOutputSnapshotMediaId(workflowId, nodeId, port, url);
      const existingAsset = (await listProjectMediaAssets()).find((asset) => asset.id === assetId);
      if (existingAsset?.source.kind === "url" && existingAsset.source.url !== url) {
        throw new Error("The generated video URL does not match its saved media record.");
      }
      const extension = /\.webm(?:$|[?#])/i.test(url) ? "webm"
        : /\.mov(?:$|[?#])/i.test(url) ? "mov" : "mp4";
      const safeName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
        .replace(/[. ]+$/g, "")
        .slice(0, 100) || "Generated video";
      const asset = existingAsset ?? await registerProjectMediaAsset({
        id: assetId,
        name: `${safeName} - ${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`,
        mediaKind: "video",
        mimeType: null,
        source: { kind: "url", url },
        metadata: createUnknownMediaAssetMetadata(),
      });
      const file = await loadProjectMediaFile(assetId, asset.revision);
      if (!file.type.startsWith("video/")) {
        throw new Error("The generated output is not a video file.");
      }

      let projectName = "";
      if (sessionAtStart) {
        const { manifest } = await readOrCreateProjectManifest(sessionAtStart.handle);
        if (manifest.id !== sessionAtStart.projectId) {
          throw new Error("The project folder changed before this video could be saved.");
        }
        if (projectSessionRef.current?.sessionKey !== sessionAtStart.sessionKey) {
          throw new Error("The active project changed while this video was being saved. Try again.");
        }
        if (!manifest.assets.some((entry) => entry.id === assetId)) {
          await addMediaToProjectFolder(sessionAtStart.handle, manifest, asset, file);
          setProjectSessionEpoch((current) => current + 1);
        }
        projectName = manifest.name;
      }
      return { asset, file, projectName };
    })();
    generatedVideoSaves.current.set(taskKey, saving);
    void saving.catch(() => {
      if (generatedVideoSaves.current.get(taskKey) === saving) generatedVideoSaves.current.delete(taskKey);
    });
    return saving;
  }, []);
  const ensureWorkflowVideoSavedUnlessDeleted = useCallback(async (
    workflowId: string,
    nodeId: string,
    port: string,
    url: string,
    name: string,
    sessionAtStart = projectSessionRef.current,
  ) => {
    const assetId = await workflowOutputSnapshotMediaId(workflowId, nodeId, port, url);
    if (await isWorkflowVideoSnapshotSuppressed(assetId)) return null;
    return ensureWorkflowVideoSaved(workflowId, nodeId, port, url, name, sessionAtStart);
  }, [ensureWorkflowVideoSaved]);
  const ensureWorkflowImageSaved = useCallback((
    workflowId: string,
    nodeId: string,
    port: string,
    value: string,
    name: string,
    session: ProjectFolderSession,
  ) => {
    const key = JSON.stringify([workflowId, nodeId, port, value, session.sessionKey]);
    const existing = generatedImageSaves.current.get(key);
    if (existing) return existing;
    const saving = saveGeneratedWorkflowImage(
      session, () => projectSessionRef.current?.sessionKey === session.sessionKey,
      workflowId, nodeId, port, value, name,
    ).then(() => {
      if (projectSessionRef.current?.sessionKey === session.sessionKey) {
        setProjectSessionEpoch((current) => current + 1);
      }
    });
    generatedImageSaves.current.set(key, saving);
    void saving.catch(() => {
      if (generatedImageSaves.current.get(key) === saving) generatedImageSaves.current.delete(key);
    });
    return saving;
  }, []);
  const updateProjectSession = useCallback((session: ProjectFolderSession | null) => {
    if ((projectSessionRef.current?.sessionKey ?? "local") !== (session?.sessionKey ?? "local")) {
      loadedWorkflowSessionKey.current = null;
      setStorageReady(false);
    }
    projectSessionRef.current = session;
    setProjectSession(session);
    setProjectSessionReady(true);
    setProjectSessionEpoch((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!projectSession) return;
    let active = true;
    void readOrCreateProjectManifest(projectSession.handle).then(({ manifest }) => {
      if (manifest.id !== projectSession.projectId) throw new Error("The selected project folder changed.");
      if (active) setProjectMediaScope({
        sessionKey: projectSession.sessionKey,
        assets: manifest.assets,
      });
    }).catch((error: unknown) => {
      if (!active) return;
      setProjectMediaScope(null);
      setStorageError(error instanceof Error ? error.message : "Could not load project media.");
      setStorageStatus("Unable to load project media");
    });
    return () => { active = false; };
  }, [projectSession, projectSessionEpoch, projectMediaAssets]);

  useEffect(() => {
    let active = true;
    listProjectMediaAssets().then((assets) => {
      if (active) setProjectMediaAssets(assets);
    }).catch((error: unknown) => {
      if (!active) return;
      setStorageError(error instanceof Error ? error.message : "Could not load shared media.");
      setStorageStatus("Unable to load shared media");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const savedTheme = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
        if (savedTheme && UI_THEMES.includes(savedTheme as UiTheme)) setUiTheme(savedTheme as UiTheme);
        const savedRunMode = window.localStorage.getItem(UI_RUN_MODE_STORAGE_KEY);
        if (savedRunMode && RUN_MODES.includes(savedRunMode as RunMode)) setRunMode(savedRunMode as RunMode);
        const savedButtonColor = window.localStorage.getItem(UI_BUTTON_COLOR_STORAGE_KEY);
        if (savedButtonColor && UI_BUTTON_COLORS.includes(savedButtonColor as UiButtonColor)) {
          setUiButtonColor(savedButtonColor as UiButtonColor);
        }
      } catch (error) {
        console.error("Could not load saved appearance preferences.", error);
        setThemeError("Could not load saved appearance preferences.");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const changeUiTheme = (theme: UiTheme) => {
    setUiTheme(theme);
    setThemeError("");
    try {
      window.localStorage.setItem(UI_THEME_STORAGE_KEY, theme);
    } catch (error) {
      console.error("Could not save the selected UI theme.", error);
      setThemeError("Theme change could not be saved.");
    }
  };
  const changeUiButtonColor = (color: UiButtonColor) => {
    setUiButtonColor(color);
    setThemeError("");
    try {
      window.localStorage.setItem(UI_BUTTON_COLOR_STORAGE_KEY, color);
    } catch (error) {
      console.error("Could not save the selected button color.", error);
      setThemeError("Button color change could not be saved.");
    }
  };
  const changeRunMode = (mode: RunMode) => {
    setRunMode(mode);
    setRunModeMenuOpen(false);
    setThemeError("");
    try {
      window.localStorage.setItem(UI_RUN_MODE_STORAGE_KEY, mode);
    } catch (error) {
      console.error("Could not save the selected run mode.", error);
      setThemeError("Run mode preference could not be saved.");
    }
  };
  useEffect(() => {
    if (!runModeMenuOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof window.Node && !runModeMenuRef.current?.contains(event.target)) {
        setRunModeMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [runModeMenuOpen]);
  const scopedMediaAssets = useMemo(() => {
    if (!projectSessionReady) return [];
    if (!projectSession) return projectMediaAssets;
    if (projectMediaScope?.sessionKey !== projectSession.sessionKey) return [];
    return projectMediaFromManifest(projectMediaAssets, projectMediaScope.assets);
  }, [projectMediaAssets, projectMediaScope, projectSession, projectSessionReady]);
  const videoAssets = useMemo<VideoAsset[]>(() => {
    const savedOutputBases = new Set(scopedMediaAssets.flatMap((asset) => {
      const marker = asset.id.lastIndexOf(":saved:");
      const hash = marker >= 0 ? asset.id.slice(marker + 7) : "";
      return asset.mediaKind === "video" && /^[a-f0-9]{64}$/.test(hash)
        ? [asset.id.slice(0, marker)]
        : [];
    }));
    return scopedMediaAssets
      .filter((asset) => asset.mediaKind === "video"
        && (asset.id.startsWith("storyboard-take:")
          || (asset.id.startsWith("workflow-output:")
            && (asset.id.includes(":saved:") || !savedOutputBases.has(asset.id)))))
      .map((asset) => ({
        id: asset.id,
        name: asset.name,
        src: asset.source.kind === "url" ? asset.source.url : "",
        mediaId: asset.id,
        projectAssetId: asset.id,
        projectAssetRevision: asset.revision ?? 0,
        metadata: asset.metadata,
      }));
  }, [scopedMediaAssets]);
  const audioAssets = useMemo<VideoAsset[]>(() => scopedMediaAssets
    .filter((asset) => asset.mediaKind === "audio"
      && (asset.id.startsWith("workflow-output:") || asset.id.startsWith("generated-audio:")))
    .map((asset) => ({
      id: asset.id, name: asset.name, src: "", mediaId: asset.id,
      projectAssetId: asset.id, projectAssetRevision: asset.revision ?? 0, metadata: asset.metadata,
    })), [scopedMediaAssets]);
  const storyboardVideoCandidates = useMemo(() => activeWorkflowId
    ? collectStoryboardVideoCandidates(activeWorkflowId, nodes, edges, registry)
    : [], [activeWorkflowId, edges, nodes]);

  useEffect(() => {
    if (!storageReady || activeView !== "storyboard2" || !activeWorkflowId
      || loadedWorkflowSessionKey.current !== workflowSessionKey || isRunning) return;
    const frame = window.requestAnimationFrame(() => {
      const flow = groupFlowRef.current;
      if (!flow || activeWorkflowIdRef.current !== activeWorkflowId) return;
      try {
        const plan = automaticUpdatedStoryboard(flow.getNodes(), flow.getEdges());
        if (!plan) {
          const adjustment = adjustAutomaticStoryboardPosition(flow.getNodes(), flow.getEdges());
          if (adjustment) setNodes((current) => current.map((node) =>
            node.id === adjustment.boardId && isRecord(node.data.params)
              ? { ...node, position: adjustment.position,
                data: { ...node.data, params: { ...node.data.params, autoPlacement: adjustment.position } } }
              : node));
          return;
        }
        const previousBoard = flow.getNode(plan.board.id);
        const focusBoard = plan.isNew || (previousBoard && (previousBoard.position.x !== plan.board.position.x
          || previousBoard.position.y !== plan.board.position.y));
        setNodes((current) => [
          ...current.map((node) => node.id === plan.imageId && isRecord(node.data.params)
            ? { ...node, data: { ...node.data, params: { ...node.data.params, autoUpdatedStoryboardHandled: true } } }
            : node.id === plan.board.id && !plan.isNew ? { ...node, position: plan.board.position, data: plan.board.data } : node),
          ...(plan.isNew ? [plan.board] : []),
        ]);
        if (plan.edges.length) setEdges((current) => [...current, ...plan.edges]);
        if (focusBoard) window.requestAnimationFrame(() => {
          void flow.fitView({ nodes: [{ id: plan.board.id }], padding: 0.2, duration: 300 });
        });
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : "Could not prepare the updated storyboard.");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeView, activeWorkflowId, edges, isRunning, nodes, setEdges, setNodes, storageReady, workflowSessionKey]);

  useEffect(() => {
    if (!storageReady || activeView !== "storyboard2" || !activeWorkflowId
      || loadedWorkflowSessionKey.current !== workflowSessionKey || isRunning) return;
    const frame = window.requestAnimationFrame(() => {
      const flow = groupFlowRef.current;
      if (!flow || activeWorkflowIdRef.current !== activeWorkflowId) return;
      try {
        const plan = automaticPanelSplitter(flow.getNodes(), flow.getEdges());
        if (!plan) return;
        setNodes((current) => [
          ...current.map((node) => node.id === plan.imageId && isRecord(node.data.params)
            ? { ...node, data: { ...node.data, params: { ...node.data.params, autoPanelSplitterHandled: true } } } : node),
          ...(plan.node ? [plan.node] : []),
        ]);
        const newEdge = plan.edge;
        if (newEdge) setEdges((current) => [...current, newEdge]);
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : "Could not prepare the panel splitter.");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeView, activeWorkflowId, edges, isRunning, nodes, setEdges, setNodes, storageReady, workflowSessionKey]);

  useEffect(() => {
    if (!storageReady || !activeWorkflowId) return;
    const pending: Array<{
      kind: "video" | "image";
      promise: Promise<ProjectMediaAsset | undefined>;
    }> = [];
    for (const node of nodes) {
      const data = node.data as {
        type?: string;
        title?: string;
        params?: { title?: string; last_output_urls?: unknown };
        outputs?: Record<string, unknown>;
      };
      const definition = data.type ? registry[data.type] : undefined;
      if (!data.type || !definition || ["Input", "Output", "Assistant"].includes(definition.category)) continue;
      const session = projectSessionRef.current;
      const name = data.params?.title || data.title || definition.label || "Generated media";
      if (session && (data.type === FLUX3_NODE_TYPE || data.type === FLUX3_VIDEO_NODE_TYPE)
        && Array.isArray(data.params?.last_output_urls)) {
        const kind = data.type === FLUX3_NODE_TYPE ? "image" : "video";
        for (const value of data.params.last_output_urls) {
          if (typeof value !== "string" || value === data.outputs?.[kind] || !workflowOutputMediaSource(kind, value)) continue;
          const saveKey = JSON.stringify([activeWorkflowId, node.id, kind, value, session.sessionKey]);
          const videoSaveKey = `${activeWorkflowId}:${node.id}:${kind}:${value}:${session.sessionKey}`;
          if (kind === "image" && !generatedImageSaves.current.has(saveKey)) {
            pending.push({
              kind: "image",
              promise: ensureWorkflowImageSaved(activeWorkflowId, node.id, kind, value, name, session)
                .then(() => undefined),
            });
          } else if (kind === "video" && !generatedVideoSaves.current.has(videoSaveKey)) {
            pending.push({
              kind: "video",
              promise: ensureWorkflowVideoSavedUnlessDeleted(activeWorkflowId, node.id, kind, value, name, session)
                .then((saved) => saved?.asset),
            });
          }
        }
      }
      for (const [port, value] of Object.entries(data.outputs ?? {})) {
        const mediaKind = definition.outputs[port];
        if ((mediaKind !== "video" && mediaKind !== "image")
          || typeof value !== "string") continue;
        const source = workflowOutputMediaSource(mediaKind, value);
        if (!source) continue;
        const id = workflowOutputMediaId(activeWorkflowId, node.id, port);
        if (mediaKind === "image" && session) {
          const saveKey = JSON.stringify([activeWorkflowId, node.id, port, value, session.sessionKey]);
          if (!generatedImageSaves.current.has(saveKey)) {
            pending.push({
              kind: "image",
              promise: ensureWorkflowImageSaved(activeWorkflowId, node.id, port, value, name, session)
                .then(() => undefined),
            });
          }
          continue;
        }
        const sourceId = `${activeWorkflowId}:${node.id}:${port}`;
        const alreadySavedAsTake = mediaKind === "video"
          && workflowsRef.current.some((workflow) => workflow.id === activeWorkflowId
            && workflow.storyboard.scenes.some((scene) => scene.shots.some((shot) =>
              shot.generatedTakes?.some((take) =>
                take.sourceId === sourceId && take.videoUrl === value && Boolean(take.mediaAssetId)),
            )));
        if (registeredMediaUrls.current.get(id) === value) {
          const saveTaskKey =
            `${activeWorkflowId}:${node.id}:${port}:${value}:${projectSessionRef.current?.sessionKey ?? "local"}`;
          if (mediaKind === "video" && !alreadySavedAsTake
            && !generatedVideoSaves.current.has(saveTaskKey)) {
            pending.push({
              kind: "video",
              promise: ensureWorkflowVideoSavedUnlessDeleted(
                activeWorkflowId,
                node.id,
                port,
                value,
                data.params?.title || data.title || definition.label || "Generated video",
              ).then((saved) => saved?.asset),
            });
          }
          continue;
        }
        registeredMediaUrls.current.set(id, value);
        if (mediaKind === "video") {
          if (alreadySavedAsTake) continue;
          const saving = ensureWorkflowVideoSavedUnlessDeleted(activeWorkflowId, node.id, port, value, name)
            .then((saved) => saved?.asset)
            .catch((error: unknown) => {
              if (registeredMediaUrls.current.get(id) === value) registeredMediaUrls.current.delete(id);
              throw error;
            });
          pending.push({ kind: "video", promise: saving });
          continue;
        }
        const asset: ProjectMediaAsset = {
          id,
          name: port === "video" ? name : `${name} · ${port.replaceAll("_", " ")}`,
          mediaKind,
          mimeType: null,
          source: source.kind === "data-url" ? { kind: "storage", storageKey: id } : source,
          metadata: createUnknownMediaAssetMetadata(),
        };
        const registration = (async () => {
          if (source.kind !== "data-url") return registerProjectMediaAsset(asset);
          const response = await fetch(source.dataUrl);
          if (!response.ok) throw new Error(`Could not read inline workflow image "${name}".`);
          const downloaded = await response.blob();
          const declaredMime = /^data:([^;,]+)/i.exec(source.dataUrl)?.[1] ?? "";
          const mimeType = downloaded.type || declaredMime;
          if (!mimeType.startsWith("image/") || (downloaded.type && !downloaded.type.startsWith("image/"))) {
            throw new Error(`Inline workflow output "${name}" is not a supported image.`);
          }
          asset.mimeType = mimeType;
          return registerProjectMediaAsset(asset, new Blob([downloaded], { type: mimeType }));
        })();
        pending.push({
          kind: "image",
          promise: registration.catch((error: unknown) => {
            if (registeredMediaUrls.current.get(id) === value) registeredMediaUrls.current.delete(id);
            throw error;
          }),
        });
      }
    }
    if (!pending.length) return;
    void Promise.allSettled(pending.map((item) => item.promise)).then(async (results) => {
      const failureIndex = results.findIndex((result) => result.status === "rejected");
      if (failureIndex >= 0) {
        const failure = results[failureIndex];
        const message = failure.status === "rejected" && failure.reason instanceof Error
          ? failure.reason.message : "Could not save generated media.";
        setStorageError(message);
        setStorageStatus(pending[failureIndex].kind === "video"
          ? "Unable to save generated video locally"
          : "Unable to register shared media");
        if (projectSessionRef.current) {
          setGenerationSaveError(`Some generated media could not be saved to the project: ${message} To retry available media, select All media in current workflow in the Project menu and click Copy into project.`);
        }
      }
      await refreshProjectMediaAssets();
    }).catch((error: unknown) => {
      setStorageError(error instanceof Error ? error.message : "Could not refresh shared media.");
      setStorageStatus("Unable to refresh shared media");
    });
  }, [activeWorkflowId, ensureWorkflowImageSaved, ensureWorkflowVideoSavedUnlessDeleted, nodes, projectSession?.sessionKey, refreshProjectMediaAssets, storageReady]);

  useEffect(() => {
    if (!projectSessionReady) return;
    loadedWorkflowSessionKey.current = null;
    let active = true;
    const timeout = window.setTimeout(() => {
      setStorageReady(false);
      setStorageStatus(projectSession ? "Loading project workflows…" : "Loading saved workflow…");
      void (async () => {
        try {
          let library: WorkflowLibrary;
          let restoredFromDevice = false;
          let removedConnections = 0;
          let archivedNodes = 0;
          if (projectSession) {
            const saved = await loadProjectWorkspaceState(projectSession.handle, projectSession.projectId);
            if (saved) {
              const normalized = normalizeWorkflowLibrary(saved);
              library = normalized.library;
              removedConnections = normalized.removedConnections;
              archivedNodes = normalized.archivedNodes;
              restoredFromDevice = true;
            } else {
              library = createDefaultWorkflowLibrary();
              await saveProjectWorkspaceState(projectSession.handle, projectSession.projectId, library);
            }
          } else {
            const local = readBrowserWorkflowLibrary();
            library = local.library;
            restoredFromDevice = local.restored;
            removedConnections = local.removedConnections;
            archivedNodes = local.archivedNodes;
            const serialized = JSON.stringify(library);
            window.localStorage.setItem(WORKFLOWS_STORAGE_KEY, serialized);
            if (local.legacyKey) window.localStorage.removeItem(LEGACY_WORKFLOW_STORAGE_KEY);
            lastSavedPayload.current = serialized;
          }
          if (!active) return;
          library = { ...library, workflows: library.workflows.map((workflow) => ({
            ...workflow,
            nodes: workflow.nodes.map((node) => {
              if (registry[String(node.data.type)]?.category !== "Audio" || !isRecord(node.data.params)) return node;
              const savedJob = readWorkflowAudioJob(projectSession?.projectId ?? null, workflow.id, node.id);
              return savedJob ? { ...node, data: { ...node.data, params: { ...node.data.params, ...savedJob } } } : node;
            }),
          })) };
          const current = library.workflows.find((workflow) => workflow.id === library.activeWorkflowId);
          if (!current) throw new Error("The active workflow could not be restored.");
          workflowsRef.current = library.workflows;
          projectCharactersRef.current = library.characters;
          activeWorkflowIdRef.current = library.activeWorkflowId;
          lastWorkflowIdRef.current = library.lastWorkflowId ?? library.workflows.find((workflow) => !workflow.workspace)?.id ?? "";
          lastStoryboard2WorkflowIdRef.current = library.lastStoryboard2WorkflowId ?? "";
          setWorkflows(library.workflows);
          setProjectCharacters(library.characters);
          setVisualize(normalizeVisualizeGraph(library.visualize));
          setActiveWorkflowId(library.activeWorkflowId);
          setWorkflowName(current.name);
          setNodes(current.nodes);
          setEdges(current.edges);
          setGroups(current.groups);
          setStoryboard(current.storyboard);
          setActiveView(library.activeView);
          loadedWorkflowSessionKey.current = workflowSessionKey;
          setStorageError("");
          const restoreStatus = projectSession
            ? restoredFromDevice ? "Restored from project folder" : "Created new project workspace"
            : restoredFromDevice ? "Restored from this device" : "Auto-saved on this device";
          const notices = [
            removedConnections > 0 ? `removed ${removedConnections} invalid connection${removedConnections === 1 ? "" : "s"}` : "",
            archivedNodes > 0 ? `archived ${archivedNodes} obsolete storyboard node${archivedNodes === 1 ? "" : "s"}` : "",
          ].filter(Boolean);
          setStorageStatus(notices.length ? `${restoreStatus}; ${notices.join("; ")}` : restoreStatus);
          setStorageReady(true);
        } catch (error) {
          if (!active) return;
          setStorageError(error instanceof Error ? error.message : "Could not restore workflows.");
          setStorageStatus(projectSession ? "Unable to restore project workflows" : "Unable to restore workflow");
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [projectSession, projectSessionReady, setEdges, setNodes, workflowSessionKey]);

  const queueProjectWorkspaceSave = (
    library: WorkflowLibrary,
    session: ProjectFolderSession,
    manual = false,
    removedConnections = 0,
  ) => {
    const sessionKey = session.sessionKey;
    const cleanupNotice = removedConnections > 0
      ? `; removed ${removedConnections} invalid connection${removedConnections === 1 ? "" : "s"}`
      : "";
    setStorageStatus(`Saving to project folder…${cleanupNotice}`);
    const saving = workflowSaveQueue.current.catch(() => {})
      .then(() => saveProjectWorkspaceState(session.handle, session.projectId, library));
    workflowSaveQueue.current = saving;
    void saving.then(() => {
      if (loadedWorkflowSessionKey.current !== sessionKey) return;
      setStorageError("");
      setStorageStatus(`${manual ? "Saved just now" : "Saved to project folder"}${cleanupNotice}`);
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Could not save project workflows.";
      setStorageError(message);
      setStorageStatus("Unable to save project workflows");
    });
  };

  const saveWorkflowLocally = useCallback((manual = false) => {
    if (!activeWorkflowIdRef.current || loadedWorkflowSessionKey.current !== workflowSessionKey) return false;
    const savedNodes = nodes.map((node) => ({
      ...node,
      data: { ...node.data, status: "idle", log: "" },
    }));
    const savedNodeIds = new Set(savedNodes.map((node) => node.id));
    const savedEdges = edges.filter((edge) => hasValidWorkflowEdgeReferences(edge, savedNodeIds));
    const removedConnections = edges.length - savedEdges.length;
    if (removedConnections > 0) {
      console.warn(`Removed ${removedConnections} invalid workflow connection${removedConnections === 1 ? "" : "s"} before saving.`);
      setEdges(savedEdges);
    }
    const activeId = activeWorkflowIdRef.current;
    const savedWorkflow = workflowsRef.current.find((workflow) => workflow.id === activeId);
    const current: SavedWorkflow = {
      id: activeId,
      name: workflowName.trim() || DEFAULT_WORKFLOW_NAME,
      nodes: savedNodes,
      edges: savedEdges,
      groups,
      storyboard: { ...storyboard, characters: [] },
      updatedAt: Date.now(),
      ...(savedWorkflow?.workspace === "storyboard2"
        ? { workspace: "storyboard2" as const } : {}),
      ...(savedWorkflow?.legacyStoryboardArchive !== undefined ? { legacyStoryboardArchive: savedWorkflow.legacyStoryboardArchive } : {}),
    };
    const nextWorkflows = workflowsRef.current.some((workflow) => workflow.id === activeId)
      ? workflowsRef.current.map((workflow) => workflow.id === activeId ? current : workflow)
      : [...workflowsRef.current, current];
    const library: WorkflowLibrary = {
      version: 1,
      activeWorkflowId: activeId,
      workflows: nextWorkflows,
      characters: projectCharacters,
      visualize: normalizeVisualizeGraph(visualize),
      activeView,
      lastWorkflowId: lastWorkflowIdRef.current || undefined,
      lastStoryboard2WorkflowId: lastStoryboard2WorkflowIdRef.current || undefined,
    };
    if (projectSession) {
      workflowsRef.current = nextWorkflows;
      setWorkflows(nextWorkflows);
      queueProjectWorkspaceSave(library, projectSession, manual, removedConnections);
      return true;
    }
    const payload = JSON.stringify(library);
    try {
      if (lastSavedPayload.current !== payload) {
        window.localStorage.setItem(WORKFLOWS_STORAGE_KEY, payload);
        lastSavedPayload.current = payload;
      }
      workflowsRef.current = nextWorkflows;
      setWorkflows(nextWorkflows);
      setStorageError("");
      const cleanupNotice = removedConnections > 0
        ? `; removed ${removedConnections} invalid connection${removedConnections === 1 ? "" : "s"}`
        : "";
      setStorageStatus(`${manual ? "Saved just now" : "Auto-saved on this device"}${cleanupNotice}`);
      setStorageReady(true);
      return true;
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error));
      setStorageStatus("Unable to save workflow");
      return false;
    }
  }, [activeView, edges, groups, nodes, projectCharacters, projectSession, setEdges, storyboard, visualize, workflowName, workflowSessionKey]);
  const saveWorkflowLocallyRef = useRef(saveWorkflowLocally);
  useEffect(() => {
    saveWorkflowLocallyRef.current = saveWorkflowLocally;
  }, [saveWorkflowLocally]);

  const saveProjectNow = useCallback(async () => {
    if (!projectSession) throw new Error("Open a project folder before saving the project.");
    if (!projectSessionReady) throw new Error("The project workspace is still loading.");
    if (runInProgress.current) throw new Error("Wait for the workflow and generated media to finish saving.");
    setProjectSaving(true);
    setProjectSaveError("");
    setProjectSaveStatus("Saving project…");
    const failures: string[] = [];
    const saveTasks: Array<[string, () => Promise<void>]> = [
      ["Generated media", async () => {
        await Promise.all([
          ...Array.from(generatedImageSaves.current.entries())
            .filter(([key]) => JSON.parse(key)[4] === projectSession.sessionKey)
            .map(([, saving]) => saving),
          ...Array.from(generatedVideoSaves.current.entries())
            .filter(([key]) => key.endsWith(`:${projectSession.sessionKey}`))
            .map(([, saving]) => saving),
        ]);
      }],
      ["Workflow and storyboard", async () => {
        if (!saveWorkflowLocally(true)) {
          throw new Error("The workflow is still loading and cannot be saved.");
        }
        await workflowSaveQueue.current;
      }],
      ["Video editor", async () => {
        if (!editorSaveHandler.current) throw new Error("The video editor save handler is not ready.");
        await editorSaveHandler.current();
      }],
      ["Compositor", async () => {
        if (!compositorSaveHandler.current) throw new Error("The compositor save handler is not ready.");
        await compositorSaveHandler.current();
      }],
    ];

    try {
      for (const [label, save] of saveTasks) {
        try {
          await save();
        } catch (caught) {
          failures.push(`${label}: ${caught instanceof Error ? caught.message : "save failed"}`);
        }
      }
      if (failures.length) throw new Error(failures.join(" "));
      setProjectSaveStatus("Project saved");
      window.setTimeout(() => {
        setProjectSaveStatus((current) => current === "Project saved" ? "" : current);
      }, 3000);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not save the project.";
      setProjectSaveError(message);
      setProjectSaveStatus("Project save failed");
      throw new Error(message);
    } finally {
      setProjectSaving(false);
    }
  }, [projectSession, projectSessionReady, saveWorkflowLocally]);

  const prepareProjectPackageExport = useCallback(async () => {
    await saveProjectNow();
  }, [saveProjectNow]);

  const saveBeforeProjectSwitch = useCallback(async () => {
    if (!projectSessionReady || !storageReady) throw new Error("Wait for the current workspace to finish loading.");
    if (projectSession) {
      await saveProjectNow();
      return;
    }
    if (!editorSaveHandler.current || !compositorSaveHandler.current) {
      throw new Error("Wait for the editor and compositor to finish loading.");
    }
    if (!saveWorkflowLocally(true)) throw new Error("Could not save the current workflow before switching projects.");
    await editorSaveHandler.current();
    await compositorSaveHandler.current();
  }, [projectSession, projectSessionReady, saveProjectNow, saveWorkflowLocally, storageReady]);

  const clearCanvas = () => {
    if (!window.confirm("Clear this canvas? Its nodes, connections, and groups will be removed. Saved media and other workflows will be kept. This cannot be undone.")) return;
    setNodes([]);
    setEdges([]);
    setGroups([]);
    setShowValidation(false);
    setValidationIssues([]);
    cache.current.clear();
  };

  const autoLayout = () => {
    if (!nodes.length) return;
    const layout = autoLayoutWorkflow(nodes, edges, groups, (node) => {
      const type = (node.data as { type?: string }).type;
      if (!type || type.startsWith("input/") || type.startsWith("output/")) return undefined;
      return registry[type]?.label ?? type;
    }, activeView === "storyboard2" ? "vertical" : "horizontal");
    setNodes(layout.nodes);
    setGroups(layout.groups);
    setStorageStatus("Canvas organized");
    setStorageError("");
    window.requestAnimationFrame(() => {
      groupFlowRef.current?.fitView({ duration: 300, padding: 0.2 });
    });
  };

  useEffect(() => {
    if (!storageReady || loadedWorkflowSessionKey.current !== workflowSessionKey) return;
    const timeout = window.setTimeout(saveWorkflowLocally, 300);
    const saveOnPageHide = () => saveWorkflowLocally();
    window.addEventListener("pagehide", saveOnPageHide);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pagehide", saveOnPageHide);
    };
  }, [saveWorkflowLocally, storageReady, workflowSessionKey]);

  const addNode = (type: string, groupExample = false, dropPosition?: { x: number; y: number }) => {
    const def = registry[type];
    if (!def) return;
    const position = dropPosition ?? (activeView === "storyboard2"
      ? {
        x: nodes[0]?.position.x ?? 120,
        y: Math.max(80, ...nodes.map((node) =>
          node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100,
      }
      : { x: 100 + nodes.length * 30, y: 100 + nodes.length * 30 });
    const additions = createWorkflowNodes(type, registry, position);
    if (activeView === "storyboard2" && additions.nodes.length > 1) {
      const layout = autoLayoutWorkflow(additions.nodes, additions.edges, [], () => undefined, "vertical");
      additions.nodes = layout.nodes.map((node) => ({
        ...node, position: { x: node.position.x + position.x - 80, y: node.position.y + position.y - 80 },
      }));
    }
    if (dropPosition) {
      const droppedNode = additions.nodes.find((node) => node.data.type === type);
      if (droppedNode) {
        const offset = { x: dropPosition.x - droppedNode.position.x, y: dropPosition.y - droppedNode.position.y };
        additions.nodes = additions.nodes.map((node) => ({
          ...node, position: { x: node.position.x + offset.x, y: node.position.y + offset.y },
        }));
      }
    }
    setNodes((ns) => [...ns, ...additions.nodes]);
    if (additions.edges.length) setEdges((es) => [...es, ...additions.edges]);
    if (groupExample && additions.nodes.length) {
      const workflowId = activeWorkflowIdRef.current;
      const nodeIds = new Set(additions.nodes.map((node) => node.id));
      const edgeIds = new Set(additions.edges.map((edge) => edge.id));
      let deadline = 0;
      const groupExampleWhenMeasured = (timestamp: number) => {
        if (!deadline) deadline = timestamp + 10000;
        if (activeWorkflowIdRef.current !== workflowId) return;
        const flow = groupFlowRef.current;
        const created = flow?.getNodes().filter((node) => nodeIds.has(node.id)) ?? [];
        const edgesReady = flow && [...edgeIds].every((id) => flow.getEdges().some((edge) => edge.id === id));
        if (created.length === nodeIds.size && edgesReady
          && created.every((node) => (node.measured?.width ?? 0) > 0 && (node.measured?.height ?? 0) > 0)) {
          const bounds = groupBoundsForNodes(created);
          if (bounds) setGroups((current) => [...current, { ...createCanvasGroup(bounds), title: def.label }]);
        } else if (timestamp < deadline) {
          window.requestAnimationFrame(groupExampleWhenMeasured);
        } else {
          console.error(`Could not create a group for ${def.label}: the example did not finish loading.`);
        }
      };

      window.requestAnimationFrame(groupExampleWhenMeasured);
    }
  };

  const addCommercialPreset = (kind: "product" | "character" | "location", dropPosition?: { x: number; y: number }) => {
    const position = dropPosition ?? availableStoryboardPosition(nodes, { x: 100, y: 100 });
    const preset = createCommercialPresetWorkflow(kind, registry, position);
    setNodes((current) => [...current, ...preset.nodes]);
    if (preset.edges.length) setEdges((current) => [...current, ...preset.edges]);
  };

  const addVfxRelightWorkflow = (dropPosition?: { x: number; y: number }) => {
    try {
      const position = dropPosition ?? (activeView === "storyboard2"
        ? {
          x: nodes[0]?.position.x ?? 120,
          y: Math.max(80, ...nodes.map((node) =>
            node.position.y + (node.measured?.height ?? node.height ?? 500))) + 100,
        }
        : { x: 100 + nodes.length * 30, y: 100 + nodes.length * 20 });
      const additions = createVfxRelightWorkflow(registry, position);
      if (activeView === "storyboard2") {
        const layout = autoLayoutWorkflow(additions.nodes, additions.edges, [], () => undefined, "vertical");
        additions.nodes = layout.nodes.map((node) => ({
          ...node, position: { x: node.position.x + position.x - 80, y: node.position.y + position.y - 80 },
        }));
      }
      setNodes((current) => [...current, ...additions.nodes]);
      setEdges((current) => [...current, ...additions.edges]);
      if (activeView !== "storyboard2") setActiveView("workflow");
      setStorageStatus("VFX relighting workflow added");
      setStorageError("");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error));
      setStorageStatus("Unable to add VFX relighting workflow");
    }
  };

  const addCompositorFrameToWorkflow = (dataUrl: string, time: number) => {
    if (!storageReady || !dataUrl.startsWith("data:image/png;base64,")) {
      const message = !storageReady
        ? "Workflow storage is still loading; try sending the frame again."
        : "The compositor frame is not a valid PNG image.";
      setStorageError(message);
      setStorageStatus("Unable to add compositor frame");
      throw new Error(message);
    }
    const node: Node = {
      id: `input/image-${crypto.randomUUID()}`,
      type: "workflow",
      position: { x: 100 + nodes.length * 30, y: 100 + nodes.length * 20 },
      data: {
        type: "input/image",
        params: { url: dataUrl },
        status: "idle",
        outputs: {},
        log: "",
        title: `Compositor frame · ${time.toFixed(1)} s`,
      },
    };
    const target = nodes.find((candidate) =>
      (candidate.data as { type?: string }).type === VFX_LIGHTING_REFERENCE_NODE_TYPE
      && !edges.some((edge) => edge.target === candidate.id && edge.targetHandle === "image"));
    setNodes((current) => [...current, node]);
    if (target) {
      setEdges((current) => [...current, {
        id: `${node.id}-${target.id}-compositor-frame`,
        source: node.id,
        sourceHandle: "image",
        target: target.id,
        targetHandle: "image",
      }]);
    }
    setActiveView("workflow");
    setStorageError("");
    setStorageStatus(target
      ? "Compositor frame added to the lighting reference"
      : "Compositor frame added as a workflow image input");
  };

  const exampleDrag = useExampleDrag(groupCanvasRef, (type, screenPosition) => {
    const flow = groupFlowRef.current;
    if (!flow) {
      setStorageStatus("Unable to add node");
      setStorageError("The canvas is not ready. Try dragging the node again.");
      return;
    }
    const position = flow.screenToFlowPosition(screenPosition);
    if (nodes.length === 0) setFitInitialCanvas(false);
    const commercialPreset = type === "__commercial-product__" ? "product"
      : type === "__commercial-character__" ? "character"
        : type === "__commercial-location__" ? "location" : null;
    if (type === "__vfx-relight-workflow__") addVfxRelightWorkflow(position);
    else if (commercialPreset) addCommercialPreset(commercialPreset, position);
    else addNode(type, videoModelTypes.some((videoType) => videoType === type), position);
  });
  const nodeDragProps = (type: string, label = registry[type].label) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => exampleDrag.onPointerDown(event, type, label),
    onPointerMove: exampleDrag.onPointerMove,
    onPointerUp: exampleDrag.onPointerUp,
    onPointerCancel: exampleDrag.onPointerCancel,
    onLostPointerCapture: exampleDrag.onPointerCancel,
    onClickCapture: exampleDrag.onClickCapture,
    onDragStart: (event: ReactDragEvent<HTMLButtonElement>) => event.preventDefault(),
  });

  const isValidConnection = useCallback(
    (c: Connection | Edge, graphNodes = nodes, graphEdges = edges) => {
      const s = graphNodes.find((n) => n.id === c.source);
      const t = graphNodes.find((n) => n.id === c.target);
      if (!s || !t || !c.sourceHandle || !c.targetHandle) return false;
      const sourceType = (s.data as { type: string }).type;
      const targetType = (t.data as { type: string }).type;
      if (targetType === "commercial/sheet") {
        const targetParams = isRecord(t.data.params) ? t.data.params : {};
        if (c.targetHandle !== "hero" || sourceType !== `commercial/${targetParams.kind}`) return false;
      }
      if (targetType === "commercial/product") {
        const sourceParams = isRecord(s.data.params) ? s.data.params : {};
        const expected = c.targetHandle === "character" ? "character" : c.targetHandle === "location" ? "location" : "";
        if (!expected || !(sourceType === `commercial/${expected}`
          || sourceType === "commercial/sheet" && sourceParams.kind === expected)) return false;
      }
      const a = registry[sourceType]?.outputs[c.sourceHandle];
      const targetDef = registry[targetType];
      if (!a || !targetDef || targetDef.disabledInputs?.[c.targetHandle]) return false;
      const condition = targetDef.conditionalInputs?.[c.targetHandle];
      const targetParams = (t.data as { params?: Record<string, unknown> }).params ?? {};
      if (condition && targetParams[condition.param] !== condition.value) return false;
      if (targetType === "video/google-omni") {
        const task = String(targetParams.task);
        const original = normalizeOmniParams(targetParams).model === OMNI_MODELS["Gemini Omni Flash (original)"];
        const handle = c.targetHandle;
        const available = handle === "prompt"
          || (task === OMNI_TASKS["Image to video"] && (handle === "image" || (handle === "last_image" && !original)))
          || (task === OMNI_TASKS["Ingredients to video"]
            && (handle === "reference_images" || (!original && /^reference_video_[1-3]$/.test(handle))))
          || ([OMNI_TASKS["Edit video"], OMNI_TASKS["Extend video"]].includes(task as never)
            && (handle === "video" || handle === "reference_images"));
        if (!available) return false;
        if (handle === "reference_images") {
          const currentCount = graphEdges.filter((edge) => edge.target === c.target && edge.targetHandle === handle
            && edge.source !== c.source).length;
          const maximum = original ? 5 : 10;
          if (currentCount >= maximum) return false;
        }
      }
      if (targetType === "video/kling") {
        const params = targetParams;
        const task = String(params.task);
        const model = String(params.model);
        const v3 = model !== KLING_MODELS["Kling 4.0"];
        const handle = c.targetHandle;
        const isImageTask = task === KLING_TASKS["Image to video"];
        const isIngredients = task === KLING_TASKS["Ingredients to video"];
        const isEdit = task === KLING_TASKS["Edit video"];
        const isMotion = task === KLING_TASKS["Motion control"] && model === KLING_MODELS["Kling 2.6 Pro Motion Control"];
        const available = handle === "prompt"
          || (isMotion && ["image", "video"].includes(handle))
          || (isImageTask && ["image", "middle_images", v3 ? "end_image" : "last_image"].includes(handle))
          || (isIngredients && ["image", "middle_images", "last_image", "reference_images"].includes(handle)
            || isIngredients && /^reference_video_[1-5]$/.test(handle))
          || (isEdit && (handle === "video" || handle === "reference_images" || /^reference_video_[1-4]$/.test(handle)));
        if (!available) return false;
        const imageHandles = ["image", "middle_images", "last_image", "end_image", "reference_images"];
        if (imageHandles.includes(handle)) {
          const currentImages = graphEdges.filter((edge) => edge.target === c.target
            && imageHandles.includes(edge.targetHandle ?? "")
            && !(edge.source === c.source && edge.targetHandle === handle)).length;
          if (currentImages >= 10) return false;
          if (handle === "middle_images" && currentImages >= 10) return false;
        }
        const referenceVideos = graphEdges.filter((edge) => edge.target === c.target
          && /^reference_video_[1-5]$/.test(edge.targetHandle ?? "")
          && !(edge.source === c.source && edge.targetHandle === handle)).length;
        if (handle.startsWith("reference_video_")
          && referenceVideos >= (isEdit ? 4 : 5)) return false;
      }
      const b = targetDef.inputs[c.targetHandle];
      return Boolean(b && (a === b || a === "any" || b === "any"));
    },
    [edges, nodes]
  );

  const onConnect = useCallback(
    (c: Connection) => {
      const target = nodes.find((node) => node.id === c.target);
      const targetType = (target?.data as { type?: string } | undefined)?.type;
      const targetHandle = c.targetHandle ?? "";
      const replacedSeedanceImageIds = targetType === "video/seedance"
        && ["image", "last_image"].includes(targetHandle)
        ? edges
          .filter((edge) => edge.target === c.target && edge.targetHandle === targetHandle && edge.source !== c.source)
          .map((edge) => nodes.find((node) => node.id === edge.source))
          .filter((node) => {
            const data = node?.data as { autoCreatedFor?: string; autoCreatedRole?: string } | undefined;
            return data?.autoCreatedFor === c.target
              && ["first_frame", "last_frame"].includes(data.autoCreatedRole ?? "");
          })
          .map((node) => node!.id)
        : [];
      const isWanImageTarget = targetType === WAN_NODE_TYPE
        && (["image", "last_image"].includes(targetHandle) || /^reference_image_\d+$/.test(targetHandle));
      const replacedWanImageIds = isWanImageTarget
        ? edges
          .filter((edge) => edge.target === c.target && edge.targetHandle === targetHandle && edge.source !== c.source)
          .map((edge) => nodes.find((node) => node.id === edge.source))
          .filter((node) => {
            const data = node?.data as { autoCreatedFor?: string; autoCreatedRole?: string } | undefined;
            const role = data?.autoCreatedRole ?? "";
            return data?.autoCreatedFor === c.target
              && (["first_frame", "last_frame"].includes(role) || /^reference_image_\d+$/.test(role));
          })
          .map((node) => node!.id)
        : [];
      const isMiniMaxFrameTarget = targetType === MINIMAX_NODE_TYPE
        && ["image", "end_image"].includes(targetHandle);
      const replacedMiniMaxImageIds = isMiniMaxFrameTarget
        ? edges
          .filter((edge) => edge.target === c.target && edge.targetHandle === targetHandle && edge.source !== c.source)
          .map((edge) => nodes.find((node) => node.id === edge.source))
          .filter((node) => {
            const data = node?.data as { autoCreatedFor?: string; autoCreatedRole?: string } | undefined;
            return data?.autoCreatedFor === c.target
              && ["first_frame", "last_frame"].includes(data.autoCreatedRole ?? "");
          })
          .map((node) => node!.id)
        : [];
      const replacedImageIds = new Set([
        ...replacedSeedanceImageIds,
        ...replacedWanImageIds,
        ...replacedMiniMaxImageIds,
      ]);
      if (replacedImageIds.size > 0) {
        setNodes((current) => current.filter((node) => !replacedImageIds.has(node.id)));
      }
      const allowsMultipleReferences = ["video/seedance", "video/google-omni"].includes(targetType ?? "")
        && c.targetHandle === "reference_images";
      const allowsMultipleKlingInputs = targetType === "video/kling"
        && ["reference_images", "middle_images"].includes(c.targetHandle ?? "");
      const allowsMultipleMiniMaxReferences = targetType === MINIMAX_NODE_TYPE
        && c.targetHandle === "references";
      const allowsMultipleFlux3References = targetType === FLUX3_NODE_TYPE
        && c.targetHandle === "reference_images";
      setEdges((current) => {
        const withoutReplacedInputs = current.filter((edge) => !replacedImageIds.has(edge.source));
        return addEdge(
          c,
          allowsMultipleReferences || allowsMultipleKlingInputs || allowsMultipleMiniMaxReferences
            || allowsMultipleFlux3References
            ? withoutReplacedInputs
            : withoutReplacedInputs.filter((edge) => !(edge.target === c.target && edge.targetHandle === c.targetHandle))
        );
      });
    },
    [edges, nodes, setEdges, setNodes]
  );

  type ConnectionChoice = {
    key: string; label: string; detail: string; type: string; handle: string;
    params: Record<string, unknown>;
  };
  const connectionChoices: ConnectionChoice[] = [];
  const pendingConnection = connectionMenu.menu;
  const originalNode = nodes.find((node) => node.id === pendingConnection?.nodeId);
  if (pendingConnection && originalNode) {
    const types = [
      ...(activeView === "storyboard2" ? Object.keys(registry).filter((type) =>
        type.startsWith("storyboard2/") && !["storyboard2/turnaround", "storyboard2/storyboard-image"].includes(type)) : []),
      ...(activeView === "workflow" ? ["commercial/character", "commercial/location", "commercial/product"] : []),
      ...imageModelGroups.flatMap((group) => group.types), ...videoModelTypes,
      ...utilityGroups.flatMap((group) => group.types),
    ];
    const imageToVideoOptions = pendingConnection.handleType === "source"
      ? getImageToVideoModelOptions(registry) : [];
    const occupied = pendingConnection.handleType === "target" && edges.some((edge) =>
      edge.target === pendingConnection.nodeId && edge.targetHandle === pendingConnection.handleId);
    if (!occupied) for (const type of types) {
      const def = registry[type];
      if (!def) continue;
      const defaults = Object.fromEntries(def.params.map((param) => [param.key, param.default ?? ""]));
      const variants: { params: Record<string, unknown>; input?: string; suffix?: string }[] = [{ params: defaults }];
      if (pendingConnection.handleType === "source") {
        const video = imageToVideoOptions.find((option) => option.type === type);
        if (video) variants.push({ params: { ...defaults, ...video.params }, input: video.imageHandle, suffix: "image to video" });
        if (type === FLUX3_NODE_TYPE) variants.push({
          params: normalizeFlux3Params({ ...FLUX3_DEFAULTS, task: "edit" }),
          input: "reference_images", suffix: "image edit",
        });
      }
      for (const variant of variants) {
        const candidate: Node = { id: "__connection_candidate__", position: { x: 0, y: 0 },
          data: { type, params: variant.params } };
        const ports = pendingConnection.handleType === "source" ? def.inputs : def.outputs;
        for (const handle of Object.keys(ports)) {
          if (variant.input && handle !== variant.input) continue;
          if (pendingConnection.handleType === "source") {
            if (def.disabledInputs?.[handle]) continue;
            const condition = def.conditionalInputs?.[handle];
            if (condition && variant.params[condition.param] !== condition.value) continue;
            if (!variant.input && [WAN_NODE_TYPE, MINIMAX_NODE_TYPE, FLUX3_NODE_TYPE, FLUX3_VIDEO_NODE_TYPE]
              .includes(type) && handle !== "prompt") continue;
            if (type === "storyboard2/storyboard-sheet" && handle === "storyboard") continue;
            if (["storyboard2/hero", "storyboard2/location-hero"].includes(type) && handle === "storyboard") continue;
          }
          const connection: Connection = pendingConnection.handleType === "source"
            ? { source: originalNode.id, sourceHandle: pendingConnection.handleId, target: candidate.id, targetHandle: handle }
            : { source: candidate.id, sourceHandle: handle, target: originalNode.id, targetHandle: pendingConnection.handleId };
          const sourceType = String((pendingConnection.handleType === "source" ? originalNode : candidate).data.type);
          const targetType = String((pendingConnection.handleType === "source" ? candidate : originalNode).data.type);
          if (!storyboardConnectionCompatible(sourceType, connection.sourceHandle!, targetType, connection.targetHandle!)) continue;
          if (!isValidConnection(connection, [...nodes, candidate], edges)) continue;
          connectionChoices.push({
            key: `${type}:${handle}:${variant.suffix ?? "default"}`, type, handle, params: variant.params,
            label: variant.suffix ? `${def.label} · ${variant.suffix}` : def.label,
            detail: `${pendingConnection.handleType === "source" ? "Input" : "Output"}: ${handle.replaceAll("_", " ")}`,
          });
        }
      }
    }
  }
  const addConnectedNode = (key: string) => {
    const choice = connectionChoices.find((item) => item.key === key);
    const menu = connectionMenu.menu;
    const flow = groupFlowRef.current;
    if (!choice || !menu || !flow || !nodes.some((node) => node.id === menu.nodeId)) {
      setStorageStatus("Unable to add node");
      setStorageError("The canvas or connector is no longer available.");
      connectionMenu.closeMenu();
      return;
    }
    const position = flow.screenToFlowPosition({ x: menu.x, y: menu.y });
    const additions = createWorkflowNodes(choice.type, registry, position);
    const selected = additions.nodes.find((node) => node.data.type === choice.type);
    if (!selected) {
      setStorageStatus("Unable to add node");
      setStorageError("The selected node could not be created.");
      connectionMenu.closeMenu();
      return;
    }
    selected.data = { ...selected.data, params: choice.params };
    if (menu.handleType === "source" && choice.handle === "prompt") {
      const autoPromptIds = new Set(additions.edges.filter((edge) =>
        edge.target === selected.id && edge.targetHandle === "prompt").map((edge) => edge.source));
      additions.nodes = additions.nodes.filter((node) => !autoPromptIds.has(node.id));
      additions.edges = additions.edges.filter((edge) => !autoPromptIds.has(edge.source));
    }
    if (activeView === "storyboard2" && additions.nodes.length > 1) {
      additions.nodes = autoLayoutWorkflow(additions.nodes, additions.edges, [], () => undefined, "vertical").nodes;
    }
    const selectedPosition = additions.nodes.find((node) => node.id === selected.id)!.position;
    const offset = { x: position.x - selectedPosition.x, y: position.y - selectedPosition.y };
    additions.nodes = additions.nodes.map((node) => ({
      ...node, position: { x: node.position.x + offset.x, y: node.position.y + offset.y },
    }));
    const connection: Connection = menu.handleType === "source"
      ? { source: menu.nodeId, sourceHandle: menu.handleId, target: selected.id, targetHandle: choice.handle }
      : { source: selected.id, sourceHandle: choice.handle, target: menu.nodeId, targetHandle: menu.handleId };
    if (!isValidConnection(connection, [...nodes, ...additions.nodes], [...edges, ...additions.edges])) {
      setStorageStatus("Unable to add node");
      setStorageError("The connector is no longer compatible.");
      connectionMenu.closeMenu();
      return;
    }
    setNodes((current) => [...current, ...additions.nodes]);
    setEdges((current) => addEdge(connection, [...current, ...additions.edges]));
    setStorageError("");
    connectionMenu.closeMenu();
  };

  const patch = (id: string, data: object) =>
    setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n)));

  const openPromptChat = (input: OllamaPromptContextInput) => {
    const workflowId = activeWorkflowIdRef.current;
    if (!workflowId) return;
    const context: OllamaPromptContext = {
      ...input,
      id: crypto.randomUUID(),
      workflowId,
      lastUserRequest: "",
    };
    ollamaPromptContextRef.current = context;
    setOllamaPromptContext(context);
  };

  const endPromptHelp = () => {
    ollamaPromptContextRef.current = null;
    setOllamaPromptContext(null);
  };

  const applyOllamaPrompt = (
    context: OllamaPromptContext,
    candidate: string,
    request: string,
  ): OllamaPromptApplyResult => {
    if (ollamaPromptContextRef.current?.id !== context.id) {
      return { ok: false, error: "This prompt-help session has ended. Reopen it from the Prompt node." };
    }
    if (activeWorkflowIdRef.current !== context.workflowId) {
      return { ok: false, error: "The active workflow changed. Reopen prompt help from the original Prompt node." };
    }
    const node = groupFlowRef.current?.getNode(context.nodeId);
    const data = node?.data as { type?: string; params?: Record<string, unknown> } | undefined;
    if (!data || data.type !== "input/prompt") {
      return { ok: false, error: "The original Prompt node no longer exists." };
    }
    const currentPrompt = typeof data.params?.text === "string" ? data.params.text : "";
    if (currentPrompt !== context.currentPrompt) {
      return { ok: false, error: "The Prompt node changed while Ollama was helping. Reopen prompt help to use its latest text." };
    }
    const connectedTargets = findPromptAssistantTargets(context.nodeId, nodes, edges);
    if (JSON.stringify(connectedTargets) !== JSON.stringify(context.connectedTargets)) {
      return { ok: false, error: "The connected model settings changed while Ollama was helping. Reopen prompt help." };
    }
    const validationError = validatePromptAssistantCandidate(
      context.currentPrompt,
      request,
      candidate,
      context.connectedTargets,
    );
    if (validationError) return { ok: false, error: validationError };

    const prompt = candidate.trim();
    patch(context.nodeId, {
      params: { ...data.params, text: prompt, refined_prompt: "" },
      outputs: {},
      status: "idle",
      log: "",
    });
    const nextContext = { ...context, currentPrompt: prompt, lastUserRequest: request };
    ollamaPromptContextRef.current = nextContext;
    setOllamaPromptContext(nextContext);
    return { ok: true };
  };

  const applyOllamaStoryboardShot = (
    context: Pick<OllamaStoryboardContext, "workflowId" | "scopeId">,
    shotId: string,
    expectedNumber: number,
    expectedDescription: string,
    expectedPrompt: string,
    candidate: string,
  ): OllamaApplyResult => {
    if (activeView !== "storyboard" || !ollamaStoryboardContext
      || ollamaStoryboardContext.workflowId !== context.workflowId
      || ollamaStoryboardContext.scopeId !== context.scopeId
      || activeWorkflowIdRef.current !== context.workflowId) {
      return { ok: false, error: "The active storyboard changed. Reopen storyboard chat before applying a suggestion." };
    }
    const prompt = candidate.trim();
    if (!prompt) return { ok: false, error: "The suggested shot Prompt is empty." };
    if (prompt.length > OLLAMA_STORYBOARD_PROMPT_MAX_LENGTH) {
      return { ok: false, error: `Shot Prompts must be ${OLLAMA_STORYBOARD_PROMPT_MAX_LENGTH.toLocaleString()} characters or fewer.` };
    }
    const currentShots = storyboard.scenes.flatMap((scene) => scene.shots);
    const shotIndex = currentShots.findIndex((item) => item.id === shotId);
    if (shotIndex < 0) return { ok: false, error: "That shot no longer exists in the storyboard." };
    if (shotIndex + 1 !== expectedNumber) {
      return { ok: false, error: "That shot was reordered while Ollama was helping. Ask again using its current shot number." };
    }
    const shot = currentShots[shotIndex];
    if (shot.description !== expectedDescription || shot.prompt !== expectedPrompt) {
      return { ok: false, error: "The shot's Description or Prompt changed while Ollama was helping. Ask again to use the latest text." };
    }
    setStoryboard((current) => ({
      ...current,
      scenes: current.scenes.map((scene) => ({
        ...scene,
        shots: scene.shots.map((item) => item.id === shotId
          ? { ...item, prompt }
          : item),
      })),
    }));
    return { ok: true };
  };

  const pendingIntegration = nodes.some((n) => {
    const type = (n.data as { type?: string }).type;
    return type ? registry[type]?.integration === "pending" : false;
  });
  const generationSettings = useMemo(() => workflowGenerationNodes(nodes).map((node) => {
    const lowProfile = getLowSettingsProfile(node.type, node.params);
    return {
      ...node,
      lowProfile,
      lowParams: { ...node.params, ...lowProfile.overrides },
      description: lowSettingsDescription(node.type, node.label, node.params),
    };
  }), [nodes]);
  const runModeEstimates = useMemo(() => {
    let currentTotal = 0;
    let lowTotal = 0;
    let currentMissing = 0;
    let lowMissing = 0;
    for (const node of generationSettings) {
      const current = estimateNodeCost(node.type, node.params);
      const low = estimateNodeCost(node.type, node.lowParams);
      if (current === null) currentMissing++;
      else currentTotal += current;
      if (low === null) lowMissing++;
      else lowTotal += low;
    }
    return { currentTotal, lowTotal, currentMissing, lowMissing };
  }, [generationSettings]);

  const executeGraph = async (targetIds?: string[], lowSettings = false) => {
    if (runInProgress.current) return;
    const shouldUseLowSettings = lowSettings && !targetIds;
    let graph: Graph;
    try {
      const referenceScopeIds = new Set<string>();
      {
        const pending = targetIds ? [...targetIds] : nodes.filter((node) => !isCommercialType(String(node.data.type))).map((node) => node.id);
        while (pending.length) {
          const currentId = pending.pop();
          if (!currentId || referenceScopeIds.has(currentId)) continue;
          referenceScopeIds.add(currentId);
          const currentNode = nodes.find((node) => node.id === currentId);
          if (currentNode && isCommercialType(String(currentNode.data.type))) continue;
          for (const edge of edges) {
            if (edge.target === currentId) pending.push(edge.source);
          }
        }
      }
      const sourceWorkflows = workflowsRef.current.map((workflow) => workflow.id === activeWorkflowIdRef.current
        ? { ...workflow, storyboard }
        : workflow);
      graph = {
        nodes: resolveWorkflowStoryboardFrames(nodes.map((n) => {
          const data = n.data as { type: string; params: Record<string, unknown> };
          return { id: n.id, type: data.type, params: data.params };
        }), sourceWorkflows, referenceScopeIds),
        edges: edges.map((e) => ({
          source: e.source, sourceHandle: e.sourceHandle!, target: e.target, targetHandle: e.targetHandle!,
        })),
      };
      graph.nodes = await resolveWorkflowCharacterReferences(
        graph.nodes,
        projectCharactersRef.current,
        (character) => loadApprovedCharacterReferenceImage(character, projectSessionRef.current),
        referenceScopeIds,
      );
      const sessionAtStart = projectSessionRef.current;
      graph.nodes = await Promise.all(graph.nodes.map(async (node) => {
        if (!isCommercialType(node.type) || (referenceScopeIds && !referenceScopeIds.has(node.id))) return node;
        const approved = node.params.approved;
        if (!isRecord(approved) || typeof approved.assetId !== "string" || !approved.assetId) return node;
        const file = await loadCharacterReferenceFile(approved.assetId, sessionAtStart);
        const image = await storyboardReferenceImageDataUrl(file);
        if ((projectSessionRef.current?.sessionKey ?? null) !== (sessionAtStart?.sessionKey ?? null)) {
          throw new Error("The project changed while loading an approved commercial image.");
        }
        return { ...node, params: { ...node.params, resolvedCommercialImage: image } };
      }));
      graph.nodes = await Promise.all(graph.nodes.map(async (node) => {
        if (!["storyboard2/hero", "storyboard2/location-hero"].includes(node.type) || (referenceScopeIds && !referenceScopeIds.has(node.id))
          || !node.params.approvedHero) return node;
        const asset = parseHeroAsset(node.params.approvedHero);
        const file = await loadCharacterReferenceFile(asset.assetId, sessionAtStart);
        const image = await storyboardReferenceImageDataUrl(file);
        if ((projectSessionRef.current?.sessionKey ?? null) !== (sessionAtStart?.sessionKey ?? null)) {
          throw new Error("The project changed while loading an approved hero image.");
        }
        return { ...node, params: { ...node.params, resolvedHeroImage: image } };
      }));
      graph.nodes = await Promise.all(graph.nodes.map(async (node) => {
        if (!["storyboard2/reference-sheet", "storyboard2/location-sheet"].includes(node.type) || (referenceScopeIds && !referenceScopeIds.has(node.id))
          || !node.params.approvedSheet) return node;
        const source = (node.type === "storyboard2/location-sheet" ? connectedLocationSheetSource : connectedSheetSource)(node.id, nodes, edges);
        const asset = parseSheetAsset(node.params.approvedSheet);
        const file = await loadCharacterReferenceFile(asset.assetId, sessionAtStart);
        const image = await storyboardReferenceImageDataUrl(file);
        if ((projectSessionRef.current?.sessionKey ?? null) !== (sessionAtStart?.sessionKey ?? null)) {
          throw new Error("The project changed while loading an approved reference sheet.");
        }
        return { ...node, params: { ...node.params, resolvedSheetImage: image,
          sourceHeroAssetId: source.asset.assetId, sourceHeroSnapshot: source.asset.characterSnapshot } };
      }));
      graph.nodes = await Promise.all(graph.nodes.map(async (node) => {
        if (node.type !== "storyboard2/storyboard-image" || (referenceScopeIds && !referenceScopeIds.has(node.id))) return node;
        const asset = parseHeroAsset(node.params.asset);
        const file = await loadCharacterReferenceFile(asset.assetId, sessionAtStart);
        const image = await storyboardImageDataUrl(file);
        if ((projectSessionRef.current?.sessionKey ?? null) !== (sessionAtStart?.sessionKey ?? null)) {
          throw new Error("The project changed while loading a storyboard image.");
        }
        return { ...node, params: { ...node.params, resolvedStoryboardImage: image } };
      }));
    } catch (error) {
      alert(error instanceof Error ? error.message : "Could not resolve a storyboard or character reference.");
      return;
    }
    const issues = validateWorkflow(graph, targetIds);
    setValidationIssues(issues);
    setShowValidation(issues.length > 0);
    if (issues.some((issue) => issue.severity === "error")) return;
    if (nodes.some((node) => (node.data as { status?: string }).status === "running")) {
      alert("Wait for the current node generation to finish or stop waiting before running the workflow.");
      return;
    }
    const inScope = new Set<string>();
    const addUpstream = (id: string) => {
      if (inScope.has(id)) return;
      inScope.add(id);
      const currentNode = graph.nodes.find((node) => node.id === id);
      if (currentNode && isCommercialType(currentNode.type)) return;
      graph.edges.filter((edge) => edge.target === id).forEach((edge) => addUpstream(edge.source));
    };
    (targetIds ?? graph.nodes.map((node) => node.id)).forEach(addUpstream);
    const generators = graph.nodes.filter((node) => {
      const def = registry[node.type];
      return inScope.has(node.id) && def && !["Input", "Output", "Assistant"].includes(def.category);
    });
    if (generators.length && !window.confirm(
      `This run may submit ${generators.length} AI generation node${generators.length === 1 ? "" : "s"} (${generators.map((node) => registry[node.type].label).join(", ")}). Provider charges may apply. Stopping only stops waiting; submitted jobs may still be billed. Continue?`,
    )) return;
    const loweredNodes = shouldUseLowSettings
      ? generationSettings.filter((node) => Object.keys(node.lowProfile.overrides).length > 0)
      : [];
    if (lowRunSummaryTimer.current !== null) window.clearTimeout(lowRunSummaryTimer.current);
    setLowRunSummary("");
    setLowSettingsNodeIds(loweredNodes.map((node) => node.id));
    runInProgress.current = true;
    setIsRunning(true);
    abort.current = new AbortController();
    const generationSession = projectSessionRef.current;
    const generationWorkflowId = activeWorkflowIdRef.current;
    const generationSaves = new Map<string, Promise<unknown>>();
    const audioPredictions = new Map<string, string>();
    const audioSaves = new Map<string, Promise<unknown>[]>();
    try {
      await runGraph(graph, {
        cache: cache.current,
        fresh: !targetIds,
        lowSettings: shouldUseLowSettings,
        ...(targetIds ? { targetIds } : {}),
        signal: abort.current.signal,
        onStatus: (id, status: NodeStatus, info) =>
          patch(id, info === undefined ? { status } : { status, log: info }),
        onOutput: (id, outputs) => {
          const node = graph.nodes.find((item) => item.id === id);
          if (!node || ["storyboard2/hero", "storyboard2/reference-sheet", "storyboard2/turnaround", "storyboard2/location-hero", "storyboard2/location-sheet", "storyboard2/storyboard-image"].includes(node.type)) return;
          patch(id, { outputs });
          const definition = registry[node.type];
          if (!definition || ["Input", "Output", "Assistant"].includes(definition.category)) return;
          const name = String(node.params.title || definition.label || "Generated media");
          if (definition.category === "Audio") {
            for (const [port, value] of Object.entries(outputs)) {
              if (!/^audio(?:_\d+)?$/.test(port) || typeof value !== "string") continue;
              const key = JSON.stringify(["audio", id, port, value]);
              const predictionId = audioPredictions.get(id) || String(node.params.prediction_id ?? "");
              const saving = Promise.resolve().then(() => saveGeneratedAudio(
                workflowAudioAssetId(generationWorkflowId, id, port, predictionId), value, `${name} - ${predictionId} - ${port}`,
                generationSession, () => (projectSessionRef.current?.sessionKey ?? null) === (generationSession?.sessionKey ?? null)));
              generationSaves.set(key, saving);
              audioSaves.set(id, [...(audioSaves.get(id) ?? []), saving]);
              void saving.catch(() => {});
            }
            return;
          }
          if (!generationSession) return;
          const queue = (kind: "image" | "video", port: string, value: string) => {
            if (!workflowOutputMediaSource(kind, value)) return;
            const key = JSON.stringify([kind, id, port, value]);
            if (generationSaves.has(key)) return;
            let saving: Promise<unknown> | undefined;
            if (kind === "image") {
              saving = ensureWorkflowImageSaved(
                generationWorkflowId, id, port, value, name, generationSession,
              );
            } else {
              const sourceId = `${generationWorkflowId}:${id}:${port}`;
              const savedAsTake = workflowsRef.current.some((workflow) => workflow.id === generationWorkflowId
                && workflow.storyboard.scenes.some((scene) => scene.shots.some((shot) =>
                  shot.generatedTakes?.some((take) =>
                    take.sourceId === sourceId && take.videoUrl === value && Boolean(take.mediaAssetId)))));
              if (!savedAsTake) saving = ensureWorkflowVideoSavedUnlessDeleted(
                generationWorkflowId, id, port, value, name, generationSession,
              );
            }
            if (saving) {
              generationSaves.set(key, saving);
              void saving.catch(() => {});
            }
          };
          for (const [port, value] of Object.entries(outputs)) {
            const kind = definition.outputs[port];
            if ((kind === "image" || kind === "video") && typeof value === "string") queue(kind, port, value);
          }
          try {
            for (const value of extraWorkflowGeneratedImages(node.type, outputs)) queue("image", "image", value);
          } catch (error) {
            const failed = Promise.reject(error);
            void failed.catch(() => {});
            generationSaves.set(JSON.stringify(["response", id]), failed);
          }
        },
        onParams: (id, params) => {
          if (registry[graph.nodes.find((node) => node.id === id)?.type ?? ""]?.category === "Audio") {
            writeWorkflowAudioJob(generationSession?.projectId ?? null, generationWorkflowId, id, params);
            if (typeof params.prediction_id === "string" && params.prediction_id) audioPredictions.set(id, params.prediction_id);
          }
          setNodes((current) => current.map((node) => {
          if (node.id !== id) return node;
          const currentParams = isRecord(node.data.params) ? node.data.params : {};
          return {
            ...node,
            data: {
              ...node.data,
              params: { ...currentParams, ...params },
              ...(params.prediction_id ? { outputs: {} } : {}),
            },
          };
          }));
        },
      });
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      const results = await Promise.allSettled(generationSaves.values());
      const failures = results.flatMap((result) => result.status === "rejected"
        ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : []);
      for (const [nodeId, saves] of audioSaves) {
        const saved = await Promise.allSettled(saves);
        if (saved.some((result) => result.status === "rejected")) continue;
        try {
          writeWorkflowAudioJob(generationSession?.projectId ?? null, generationWorkflowId, nodeId, { last_status: "completed" });
          setNodes((current) => current.map((node) => node.id === nodeId && isRecord(node.data.params)
            ? { ...node, data: { ...node.data, params: { ...node.data.params, last_status: "completed" } } } : node));
        } catch (error) {
          failures.push(error instanceof Error ? error.message : String(error));
        }
      }
      if (failures.length) {
        setGenerationSaveError(`Some generated media could not be saved: ${failures.join(" ")} For audio, use Check job / retry saving on the node. For other media, use Copy into project.`);
      }
      if (generationSaves.size > 0) {
        setProjectSessionEpoch((current) => current + 1);
        try {
          await refreshProjectMediaAssets();
        } catch (error) {
          const message = `The media list could not be refreshed: ${error instanceof Error ? error.message : String(error)}`;
          setGenerationSaveError((current) => current ? `${current} ${message}` : message);
        }
      }
      abort.current = null;
      runInProgress.current = false;
      setIsRunning(false);
      setLowSettingsNodeIds([]);
      if (shouldUseLowSettings) {
        const asSetCount = generationSettings.length - loweredNodes.length;
        setLowRunSummary(
          `Test run at lowest settings. ${loweredNodes.length} nodes lowered, ${asSetCount} ran as set. Full quality is a separate paid run.`
        );
        lowRunSummaryTimer.current = window.setTimeout(() => setLowRunSummary(""), 8000);
      }
    }
  };
  const run = () => { void executeGraph(undefined, runMode === "low"); };
  const runNode = (nodeId: string) => { void executeGraph([nodeId]); };
  const onEditorAudioBusyChange = (busy: boolean) => {
    runInProgress.current = busy;
    setIsRunning(busy);
  };
  const clearAudioWarning = (nodeId: string) => {
    try {
      const patch = { submission_uncertain: false, last_status: "failed" };
      writeWorkflowAudioJob(projectSessionRef.current?.projectId ?? null, activeWorkflowIdRef.current, nodeId, patch);
      setNodes((current) => current.map((node) => node.id === nodeId && isRecord(node.data.params)
        ? { ...node, data: { ...node.data, params: { ...node.data.params, ...patch } } } : node));
    } catch (error) {
      patch(nodeId, { status: "error", log: error instanceof Error ? error.message : String(error) });
    }
  };
  const resumeAudio = async (nodeId: string) => {
    if (runInProgress.current) return;
    const node = nodes.find((item) => item.id === nodeId);
    if (!node || !isRecord(node.data.params) || registry[String(node.data.type)]?.category !== "Audio") return;
    const id = node.data.params.prediction_id;
    if (typeof id !== "string" || !id) return;
    const session = projectSessionRef.current;
    const workflowId = activeWorkflowIdRef.current;
    const name = String(node.data.params.title || registry[String(node.data.type)].label);
    runInProgress.current = true;
    setIsRunning(true);
    abort.current = new AbortController();
    patch(nodeId, { status: "running", log: "Checking Atlas job…" });
    try {
      const urls = await pollAtlasAudio(id, {
        signal: abort.current.signal,
        onStatus: (status) => patch(nodeId, { status: "running", log: `Atlas status: ${status}` }),
        onPrediction: (_id, status) => {
          writeWorkflowAudioJob(session?.projectId ?? null, workflowId, nodeId, { last_status: status });
          setNodes((current) => current.map((item) =>
            item.id === nodeId && isRecord(item.data.params)
              ? { ...item, data: { ...item.data, params: { ...item.data.params, last_status: status } } } : item));
        },
      });
      const outputs = Object.fromEntries(urls.map((url, index) => [index ? `audio_${index + 1}` : "audio", url]));
      writeWorkflowAudioJob(session?.projectId ?? null, workflowId, nodeId, { last_status: "saving", last_audio_urls: urls });
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, outputs, status: "done", log: "",
          params: { ...item.data.params, last_status: "saving", last_audio_urls: urls } } } : item));
      const saves = await Promise.allSettled(Object.entries(outputs).map(async ([port, url]) => {
        const assetId = workflowAudioAssetId(workflowId, nodeId, port, id);
        await saveGeneratedAudio(assetId, url, `${name} - ${id} - ${port}`, session,
          () => (projectSessionRef.current?.sessionKey ?? null) === (session?.sessionKey ?? null));
      }));
      const failures = saves.flatMap((result) => result.status === "rejected" ? [String(result.reason)] : []);
      if (failures.length) throw new Error(`Could not save all audio: ${failures.join(" ")}. Use Check job / retry saving.`);
      writeWorkflowAudioJob(session?.projectId ?? null, workflowId, nodeId, { last_status: "completed" });
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, last_status: "completed" } } } : item));
      setProjectSessionEpoch((current) => current + 1);
      await refreshProjectMediaAssets();
    } catch (error) {
      patch(nodeId, { status: "error", log: error instanceof Error ? error.message : String(error) });
    } finally {
      abort.current = null;
      runInProgress.current = false;
      setIsRunning(false);
    }
  };
  const addCharacterReferenceToWorkflow = (characterId: string) => {
    const character = projectCharactersRef.current.find((candidate) => candidate.id === characterId);
    if (!character?.referenceImageApproved || !character.referenceImageMediaAssetId) {
      setStorageError("Choose a character with an approved reference before adding it to Workflow.");
      setStorageStatus("Unable to add character reference");
      return;
    }
    const nodeId = `input/image-${crypto.randomUUID()}`;
    const node: Node = {
      id: nodeId,
      type: "workflow",
      position: { x: 100 + nodes.length * 30, y: 100 + nodes.length * 30 },
      data: {
        type: "input/image",
        params: {
          url: "",
          projectCharacterRef: { kind: "project-character", characterId },
        },
        status: "idle",
        outputs: {},
        log: "",
        title: `Character reference · ${character.name}`,
        paramLabels: { url: "Approved reference image" },
      },
    };
    setNodes((current) => [...current, node]);
    setActiveView("workflow");
    setStorageError("");
    setStorageStatus(`Added ${character.name}'s reference to Workflow; connect it to a reference-image input.`);
  };
  const addStoryboardFrameToWorkflow = (
    sceneId: string,
    shotId: string,
    videoType: string,
    lastFrameReference?: { sceneId: string; shotId: string },
  ) => {
    const workflowId = activeWorkflowIdRef.current;
    const scene = storyboard.scenes.find((candidate) => candidate.id === sceneId);
    const shot = scene?.shots.find((candidate) => candidate.id === shotId);
    if (!storageReady || !workflowId || !scene || !shot?.frame) return;
    const lastScene = lastFrameReference
      ? storyboard.scenes.find((candidate) => candidate.id === lastFrameReference.sceneId)
      : undefined;
    const lastShot = lastScene?.shots.find((candidate) => candidate.id === lastFrameReference?.shotId);
    if (lastFrameReference && (!lastScene || !lastShot?.frame
      || (lastScene.id === scene.id && lastShot.id === shot.id))) {
      setStorageError("Choose a different storyboard shot with a frame as the last frame.");
      setStorageStatus("Unable to add storyboard video model");
      return;
    }
    let additions: ReturnType<typeof createImageToVideoWorkflowNodes>
      | ReturnType<typeof createFirstLastFrameWorkflowNodes>;
    try {
      const position = { x: 100 + nodes.length * 30, y: 100 + nodes.length * 30 };
      additions = lastFrameReference
        ? createFirstLastFrameWorkflowNodes(videoType, registry, position)
        : createImageToVideoWorkflowNodes(videoType, registry, position);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error));
      setStorageStatus("Unable to add storyboard video model");
      return;
    }
    const shotIndex = scene.shots.findIndex((candidate) => candidate.id === shotId);
    const shotName = shot.title.trim() || `Shot ${shotIndex + 1}`;
    const lastShotIndex = lastScene?.shots.findIndex((candidate) => candidate.id === lastShot?.id) ?? -1;
    const lastShotName = lastShot?.title.trim() || `Shot ${lastShotIndex + 1}`;
    const modelNode = additions.nodes.find((node) => node.data.type === videoType);
    if (!modelNode) {
      setStorageError(`Unable to create the ${additions.label} workflow node`);
      setStorageStatus("Unable to add storyboard video model");
      return;
    }
    const promptText = buildStoryboardVideoPrompt(
      scene,
      shot,
      lastScene && lastShot ? { scene: lastScene, shot: lastShot } : undefined,
      storyboard.styleBible,
    );
    const storyboardDurations = [shot.durationSeconds, lastShot?.durationSeconds]
      .filter((duration): duration is number => typeof duration === "number");
    const storyboardDurationSeconds = storyboardDurations.length
      ? storyboardDurations.reduce((total, duration) => total + duration, 0)
      : null;
    const workflowNodes = additions.nodes.map((node) => {
      if (node.data.type === videoType) {
        const params = isRecord(node.data.params) ? node.data.params : {};
        return {
          ...node,
          data: {
            ...node.data,
            params: {
              ...params,
              ...getStoryboardVideoParamOverrides(videoType, registry, params, {
                aspectRatio: storyboard.aspectRatio,
                durationSeconds: storyboardDurationSeconds,
                hasLastFrame: Boolean(lastShot),
              }),
            },
          },
        };
      }
      if (node.data.type !== "input/prompt") return node;
      return {
        ...node,
        data: {
          ...node.data,
          params: {
            ...(isRecord(node.data.params) ? node.data.params : {}),
            text: promptText,
          },
        },
      };
    });
    const firstFrameHandle = "firstFrameHandle" in additions
      ? additions.firstFrameHandle
      : additions.imageHandle;
    const lastFrameHandle = "lastFrameHandle" in additions ? additions.lastFrameHandle : undefined;
    const createStoryboardImageNode = (
      frameScene: NonNullable<typeof scene>,
      frameShot: NonNullable<typeof shot>,
      frameShotName: string,
      role: "guide" | "first" | "last",
      verticalOffset: number,
    ): Node => ({
      id: `input/image-${crypto.randomUUID()}`,
      type: "workflow",
      position: { x: modelNode.position.x - 360, y: modelNode.position.y + verticalOffset },
      data: {
        type: "input/image",
        params: {
          url: "",
          storyboardFrameRef: {
            kind: "storyboard-frame",
            workflowId,
            sceneId: frameScene.id,
            shotId: frameShot.id,
          },
        },
        status: "idle",
        outputs: {},
        log: "",
        title: `${role === "guide" ? "Storyboard guide" : role === "first" ? "Storyboard first frame" : "Storyboard last frame"} · ${frameScene.title} / ${frameShotName}`,
        paramLabels: { url: "Image (upload or paste URL)" },
      },
    });
    const frameNodes = [
      createStoryboardImageNode(scene, shot, shotName, lastShot ? "first" : "guide", 220),
      ...(lastScene && lastShot ? [
        createStoryboardImageNode(lastScene, lastShot, lastShotName, "last", 390),
      ] : []),
    ];
    const frameEdges = frameNodes.flatMap((imageNode, index) => {
      const targetHandle = index === 0 ? firstFrameHandle : lastFrameHandle;
      return targetHandle ? [{
        id: `${imageNode.id}-${modelNode.id}-storyboard-frame`,
        source: imageNode.id,
        sourceHandle: "image",
        target: modelNode.id,
        targetHandle,
      }] : [];
    });
    if (frameEdges.length !== frameNodes.length) {
      setStorageError(`The ${additions.label} model does not support a last-frame input.`);
      setStorageStatus("Unable to add storyboard video model");
      return;
    }
    setNodes((current) => [...current, ...frameNodes, ...workflowNodes]);
    setEdges((current) => [...current, ...additions.edges, ...frameEdges]);
    setActiveView("workflow");
    setStorageError("");
    setStorageStatus(lastShot
      ? `Added ${additions.label} first-and-last-frame workflow from ${shotName} to ${lastShotName}`
      : `Added ${additions.label} image-to-video workflow from ${shotName}`);
  };

  const persistWorkflowList = (nextWorkflows: SavedWorkflow[], nextActiveId: string) => {
    if (loadedWorkflowSessionKey.current !== workflowSessionKey) return false;
    const library: WorkflowLibrary = {
      version: 1,
      activeWorkflowId: nextActiveId,
      workflows: nextWorkflows,
      characters: projectCharactersRef.current,
      visualize: normalizeVisualizeGraph(visualize),
      activeView,
      lastWorkflowId: nextWorkflows.find((workflow) => workflow.id === nextActiveId && !workflow.workspace)?.id
        ?? nextWorkflows.find((workflow) => workflow.id === lastWorkflowIdRef.current && !workflow.workspace)?.id,
      lastStoryboard2WorkflowId: nextWorkflows.find((workflow) => workflow.id === nextActiveId && workflow.workspace === "storyboard2")?.id
        ?? nextWorkflows.find((workflow) => workflow.id === lastStoryboard2WorkflowIdRef.current && workflow.workspace === "storyboard2")?.id,
    };
    if (projectSession) {
      workflowsRef.current = nextWorkflows;
      activeWorkflowIdRef.current = nextActiveId;
      lastWorkflowIdRef.current = library.lastWorkflowId ?? "";
      lastStoryboard2WorkflowIdRef.current = library.lastStoryboard2WorkflowId ?? "";
      setWorkflows(nextWorkflows);
      setActiveWorkflowId(nextActiveId);
      queueProjectWorkspaceSave(library, projectSession);
    } else {
      const serialized = JSON.stringify(library);
      try {
        window.localStorage.setItem(WORKFLOWS_STORAGE_KEY, serialized);
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : String(error));
        setStorageStatus("Unable to save workflow library");
        return false;
      }
      workflowsRef.current = nextWorkflows;
      activeWorkflowIdRef.current = nextActiveId;
      lastWorkflowIdRef.current = library.lastWorkflowId ?? "";
      lastStoryboard2WorkflowIdRef.current = library.lastStoryboard2WorkflowId ?? "";
      setWorkflows(nextWorkflows);
      setActiveWorkflowId(nextActiveId);
      lastSavedPayload.current = serialized;
    }
    return true;
  };

  const switchWorkflow = (nextId: string) => {
    if (nextId === activeWorkflowIdRef.current) return;
    if (!saveWorkflowLocally()) return;
    const next = workflowsRef.current.find((workflow) => workflow.id === nextId);
    if (!next) return;
    cache.current.clear();
    activeWorkflowIdRef.current = next.id;
    if (next.workspace === "storyboard2") lastStoryboard2WorkflowIdRef.current = next.id;
    else lastWorkflowIdRef.current = next.id;
    setActiveWorkflowId(next.id);
    setWorkflowName(next.name);
    setNodes(next.nodes);
    setEdges(next.edges);
    setGroups(next.groups);
    setStoryboard(next.storyboard);
    setShowValidation(false);
    setValidationIssues([]);
    setStorageStatus("Switched workflow");
    setStorageError("");
  };

  const openWorkspace = (view: ProjectWorkspaceView) => {
    if (runInProgress.current) {
      setStorageStatus("Wait for the current operation to finish before switching workspaces");
      return;
    }
    if (!storageReady) return;
    const active = workflowsRef.current.find((workflow) => workflow.id === activeWorkflowIdRef.current);
    if (view === "storyboard2" && active?.workspace !== "storyboard2") {
      const existing = workflowsRef.current.find((workflow) => workflow.id === lastStoryboard2WorkflowIdRef.current
        && workflow.workspace === "storyboard2")
        ?? workflowsRef.current.find((workflow) => workflow.workspace === "storyboard2");
      if (existing) {
        switchWorkflow(existing.id);
        if (activeWorkflowIdRef.current !== existing.id) return;
      } else {
        if (!saveWorkflowLocally()) return;
        const starter = createWorkflowNodes("storyboard2/script", registry, { x: 120, y: 80 });
        const workflow: SavedWorkflow = {
          id: crypto.randomUUID(), name: "Storyboard 2", ...starter, groups: [],
          storyboard: createEmptyStoryboard(), updatedAt: Date.now(), workspace: "storyboard2",
        };
        if (!persistWorkflowList([...workflowsRef.current, workflow], workflow.id)) return;
        cache.current.clear();
        setWorkflowName(workflow.name);
        setNodes(workflow.nodes);
        setEdges(workflow.edges);
        setGroups([]);
        setStoryboard(workflow.storyboard);
        setShowValidation(false);
        setValidationIssues([]);
      }
    } else if (view !== "storyboard2" && view !== "visualize" && active?.workspace === "storyboard2") {
      const original = workflowsRef.current.find((workflow) => workflow.id === lastWorkflowIdRef.current && !workflow.workspace)
        ?? workflowsRef.current.find((workflow) => !workflow.workspace);
      if (!original) {
        setStorageStatus("Unable to find the original workflow");
        setStorageError("The original workflow is unavailable.");
        return;
      }
      switchWorkflow(original.id);
      if (activeWorkflowIdRef.current !== original.id) return;
    }
    setActiveView(view);
  };

  const analyzeStoryboardScript = async (nodeId: string, locationsOnly = false) => {
    if (runInProgress.current) return;
    const node = groupFlowRef.current?.getNodes().find((item) => item.id === nodeId);
    const params = isRecord(node?.data.params) ? node.data.params : {};
    const script = typeof params.script === "string" ? params.script : "";
    if (!script.trim()) return;
    const previousAnalysis = typeof params.analysis === "string" ? params.analysis : "";
    if (locationsOnly && !previousAnalysis) {
      patch(nodeId, { status: "error", log: "Analyze characters first, or analyze characters and locations together." });
      return;
    }
    if (!window.confirm(`Send this script to Gemini via Atlas Cloud, or Google Gemini if Atlas fails, to identify ${locationsOnly ? "locations without changing character analysis" : "characters and locations"}? Provider charges may apply, including for unsuccessful requests; longer responses may cost more.${!locationsOnly && previousAnalysis ? " Reanalysis may make existing character reviews and references inactive; their edits and saved media will be preserved." : ""}${params.locationAnalysis ? " Existing location reviews may also become inactive." : ""}`)) return;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    const workflowId = activeWorkflowIdRef.current;
    runInProgress.current = true;
    setIsRunning(true);
    abort.current = new AbortController();
    patch(nodeId, { status: "running", log: "" });
    try {
      const response = await fetch("/api/storyboard/analyze-characters-cloud", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script, includeLocations: true, locationsOnly }), signal: abort.current.signal,
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(isRecord(result) && typeof result.error === "string"
        ? result.error : `Cloud script analysis failed (${response.status}).`);
      const analysis = locationsOnly ? previousAnalysis : JSON.stringify(normalizeStoryboardCharacterAnalysis(result, script));
      const locationAnalysis = JSON.stringify(normalizeLocationAnalysis(result, script));
      const provider = isRecord(result) && typeof result.provider === "string" ? result.provider : "Gemini";
      const errors = isRecord(result) && Array.isArray(result.previousErrors)
        ? result.previousErrors.filter((item): item is string => typeof item === "string") : [];
      if (activeWorkflowIdRef.current !== workflowId
        || (projectSessionRef.current?.sessionKey ?? "local") !== sessionKey) {
        throw new Error("The project or workflow changed during analysis. Analyze the script again.");
      }
      setNodes((current) => current.map((item) => {
        const currentParams = isRecord(item.data.params) ? item.data.params : {};
        if (item.id !== nodeId || currentParams.script !== script
          || (locationsOnly && currentParams.analysis !== previousAnalysis)) return item;
        return {
          ...item,
          data: {
            ...item.data,
            params: { ...currentParams, analysis, locationAnalysis, provider: [...errors, `Analysis completed with ${provider}.`].join(" ") },
            outputs: { script, characters: analysis, locations: locationAnalysis },
            status: "done", log: "",
          },
        };
      }));
      cache.current.clear();
    } catch (caught) {
      patch(nodeId, { status: "error", log: caught instanceof Error ? caught.message : "Character analysis failed." });
    } finally {
      abort.current = null;
      runInProgress.current = false;
      setIsRunning(false);
    }
  };

  const generateLocationDescription = async (nodeId: string, locationId: string) => {
    if (runInProgress.current) return;
    let started = false;
    const workflowId = activeWorkflowIdRef.current;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    try {
      const flow = groupFlowRef.current;
      if (!flow) throw new Error("Location review is unavailable.");
      const target = locationDescriptionTarget(nodeId, locationId, flow.getNodes(), flow.getEdges());
      const signature = JSON.stringify(target);
      if (!window.confirm(`Generate a description for ${target.location.name}? The full script and location name will be sent to Atlas Cloud or Google Gemini, depending on which key is configured. One provider request will be made and charges may apply.${target.location.description ? " This replaces the existing description and removes its approval." : ""}`)) return;
      started = true;
      runInProgress.current = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      patch(nodeId, { status: "running", log: "Generating location description…" });
      const response = await fetch("/api/storyboard/describe-location", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script: target.script, locationName: target.location.name }), signal: controller.signal,
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(isRecord(result) && typeof result.error === "string"
        ? result.error : `Location description failed (${response.status}).`);
      if (!isRecord(result) || typeof result.description !== "string"
        || (result.assumptions !== undefined && typeof result.assumptions !== "string")) {
        throw new Error("The generated location description is invalid.");
      }
      const parsed = splitLocationDescription(result.description);
      if (parsed.assumptions !== undefined) throw new Error("The generated description contains an unexpected assumptions marker.");
      const currentFlow = groupFlowRef.current;
      controller.signal.throwIfAborted();
      if (activeWorkflowIdRef.current !== workflowId || (projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
        || !currentFlow || JSON.stringify(locationDescriptionTarget(nodeId, locationId, currentFlow.getNodes(), currentFlow.getEdges())) !== signature) {
        throw new Error("The project, workflow, script or location review changed. Generate the description again.");
      }
      const next = applyLocationDescription(target.review, locationId, parsed.description, result.assumptions);
      const outputs = next.locations.some((location) => location.approved)
        ? { locations: JSON.stringify(approvedLocationOutput(next, target.script, next.sourceAnalysis)) } : {};
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, review: next }, outputs, status: "done", log: "" } }
        : item));
      cache.current.clear();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not generate the location description.";
      if (activeWorkflowIdRef.current === workflowId && (projectSessionRef.current?.sessionKey ?? "local") === sessionKey
        && groupFlowRef.current?.getNode(nodeId)) patch(nodeId, { status: "error", log: message });
      else { setStorageStatus("Unable to save location description"); setStorageError(message); }
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const generateStoryboard2Shots = async (nodeId: string) => {
    if (runInProgress.current) return;
    const flow = groupFlowRef.current;
    const node = flow?.getNode(nodeId);
    const edge = flow?.getEdges().find((item) => item.target === nodeId && item.targetHandle === "script");
    const source = edge ? flow?.getNode(edge.source) : undefined;
    if (!flow || node?.data.type !== "storyboard2/shot-breakdown" || !isRecord(node.data.params)
      || edge?.sourceHandle !== "script" || source?.data.type !== "storyboard2/script" || !isRecord(source.data.params)
      || typeof source.data.params.script !== "string" || !source.data.params.script.trim()) {
      patch(nodeId, { status: "error", log: "Connect a script with text before generating a shot breakdown." });
      return;
    }
    const script = source.data.params.script;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    const workflowId = activeWorkflowIdRef.current;
    if (!window.confirm(`Send this script to Gemini via Atlas Cloud, or Google Gemini if Atlas fails? Provider charges may apply.${node.data.params.breakdown ? " This replaces the existing shot breakdown." : ""}`)) return;
    runInProgress.current = true;
    setIsRunning(true);
    const controller = new AbortController();
    abort.current = controller;
    patch(nodeId, { status: "running", log: "Analyzing shots and locations…" });
    try {
      const response = await fetch("/api/storyboard/analyze-shots-cloud", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script }), signal: controller.signal,
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(isRecord(result) && typeof result.error === "string"
        ? result.error : `Shot breakdown failed (${response.status}).`);
      const breakdown = normalizeShotBreakdown(result);
      verifyNumberedShots(breakdown, script);
      const provider = isRecord(result) && typeof result.provider === "string" ? result.provider : "Gemini";
      const failures = isRecord(result) && Array.isArray(result.previousErrors)
        ? result.previousErrors.filter((item): item is string => typeof item === "string") : [];
      controller.signal.throwIfAborted();
      const currentFlow = groupFlowRef.current;
      const currentEdge = currentFlow?.getEdges().find((item) => item.target === nodeId && item.targetHandle === "script");
      const currentSource = currentEdge ? currentFlow?.getNode(currentEdge.source) : undefined;
      const currentNode = currentFlow?.getNode(nodeId);
      if (activeWorkflowIdRef.current !== workflowId || (projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
        || currentNode?.data.type !== "storyboard2/shot-breakdown" || currentEdge?.source !== source.id
        || currentEdge.sourceHandle !== "script" || currentSource?.data.type !== "storyboard2/script"
        || !isRecord(currentSource.data.params) || currentSource.data.params.script !== script) {
        throw new Error("The project, workflow, or script changed during analysis. Generate the breakdown again.");
      }
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, sourceScript: script, breakdown,
          provider: [...failures, `Analysis completed with ${provider}.`].join(" ") },
          outputs: { breakdown: JSON.stringify(breakdown) }, status: "done", log: "" } }
        : item));
      cache.current.clear();
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Could not generate the shot breakdown.";
      if (activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
        patch(nodeId, { status: "error", log: message });
      } else {
        setStorageStatus("Unable to save shot breakdown");
        setStorageError(message);
      }
    } finally {
      abort.current = null;
      runInProgress.current = false;
      setIsRunning(false);
    }
  };

  const generateCommercialImage = async (nodeId: string) => {
    if (runInProgress.current) return;
    let started = false;
    let generated = false;
    const workflowId = activeWorkflowIdRef.current;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    try {
      const flow = groupFlowRef.current;
      const node = flow?.getNode(nodeId);
      if (!flow || !node) throw new Error("Commercial node not found.");
      if (isRecord(node.data.params) && node.data.params.candidateHistory !== undefined
        && !Array.isArray(node.data.params.candidateHistory)) throw new Error("The commercial image history is invalid.");
      const plan = commercialPlan(node, flow.getNodes(), flow.getEdges());
      commercialRequest(plan.model.id, plan.prompt, plan.assetIds, plan.textOnly);
      const ignored = plan.model.maxReferences === 0 && plan.assetIds.length > 0;
      const currentParams = isRecord(node.data.params) ? node.data.params : {};
      const previousJob = isRecord(currentParams.commercialJob) ? currentParams.commercialJob : {};
      const pendingJob = typeof previousJob.prediction_id === "string" && previousJob.prediction_id
        && !["completed", "succeeded", "success", "failed", "error", "cancelled"].includes(String(previousJob.last_status).toLowerCase());
      if (!window.confirm(`${pendingJob ? `Atlas job ${previousJob.prediction_id} may still be running or billable. Check Atlas before retrying. ` : ""}Generate an image using ${plan.model.label}? The description${ignored ? " will be sent without the reference images" : plan.assetIds.length ? " and reference images will be sent to the provider" : " will be sent to the provider"}. Charges may apply. The previous approved image will be kept.`)) return;
      const checkTarget = () => {
        const currentFlow = groupFlowRef.current;
        const current = currentFlow?.getNode(nodeId);
        if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
          || activeWorkflowIdRef.current !== workflowId || !currentFlow || !current
          || commercialPlan(current, currentFlow.getNodes(), currentFlow.getEdges()).signature !== plan.signature) {
          throw new Error("The project, workflow, settings or references changed. Generate again.");
        }
      };
      started = true;
      runInProgress.current = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, commercialJob: null },
          status: "running", log: "Preparing commercial image…" } } : item));
      const images: string[] = [];
      if (!ignored) {
        for (const assetId of plan.assetIds) {
          images.push(await storyboardReferenceImageDataUrl(await loadCharacterReferenceFile(assetId, projectSessionRef.current)));
          controller.signal.throwIfAborted();
          checkTarget();
        }
      }
      const request = commercialRequest(plan.model.id, plan.prompt, images, plan.textOnly);
      const definition = registry[request.model.nodeType];
      if (!definition) throw new Error("The selected image provider is unavailable.");
      const result = await definition.execute({
        inputs: request.inputs, params: request.params, signal: controller.signal,
        log: (message) => patch(nodeId, { status: "running", log: message }),
        updateParams: (job) => setNodes((current) => current.map((item) => {
          if (item.id !== nodeId || !isRecord(item.data.params)) return item;
          const previous = isRecord(item.data.params.commercialJob) ? item.data.params.commercialJob : {};
          return { ...item, data: { ...item.data, params: { ...item.data.params, commercialJob: { ...previous, ...job } } } };
        })),
      });
      generated = true;
      controller.signal.throwIfAborted();
      checkTarget();
      if (typeof result.image !== "string" || !result.image) throw new Error("The provider did not return an image.");
      patch(nodeId, { status: "running", log: "Saving commercial image…" });
      const blob = await resolveMediaBlob(result.image, controller.signal);
      const { type, extension } = mediaFileType(blob, result.image);
      if (!["image/png", "image/jpeg", "image/webp"].includes(type) || blob.size <= 0 || blob.size > 20 * 1024 * 1024) {
        throw new Error("Generated images must be PNG, JPEG or WebP files of 20 MB or less.");
      }
      const name = `commercial-${Date.now()}.${extension}`;
      const file = new File([blob], name, { type });
      const metadata = await inspectMediaAssetMetadata(file);
      controller.signal.throwIfAborted();
      checkTarget();
      const assetId = await saveCharacterReferenceAsset(file, metadata, "commercial-reference");
      controller.signal.throwIfAborted();
      checkTarget();
      const candidate = { assetId, name, signature: plan.signature };
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params,
          candidate, candidateHistory: [...(Array.isArray(item.data.params.candidateHistory) ? item.data.params.candidateHistory : []), candidate] },
          outputs: {}, status: "done", log: "" } }
        : item));
      cache.current.clear();
    } catch (caught) {
      const reason = (caught instanceof Error ? caught.message : "Could not generate the commercial image.")
        .replace("Use Resume checking on the node.", "Check Atlas using the job ID before retrying.")
        .replace("use Resume checking.", "check Atlas using the job ID before retrying.");
      const message = generated ? `The image was generated but could not be saved to this node: ${reason}` : reason;
      if ((projectSessionRef.current?.sessionKey ?? "local") === sessionKey
        && activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
        patch(nodeId, { status: "error", log: message });
      } else {
        setStorageStatus("Unable to save commercial image");
        setStorageError(message);
      }
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const generateStoryboard2Hero = async (nodeId: string) => {
    if (runInProgress.current) return;
    let generated = false;
    let started = false;
    const workflowId = activeWorkflowIdRef.current;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    try {
      const flow = groupFlowRef.current;
      const node = flow?.getNode(nodeId);
      if (!flow || !node || !["storyboard2/hero", "storyboard2/location-hero"].includes(String(node.data.type)) || !isRecord(node.data.params)) {
        throw new Error("Hero image node not found.");
      }
      const locationMode = node.data.type === "storyboard2/location-hero";
      const nodeType = node.data.type;
      const params = node.data.params;
      const characters = (locationMode ? connectedLocationHeroes : connectedHeroCharacters)(nodeId, flow.getNodes(), flow.getEdges());
      const character = characters.find((item) => item.id === params.characterId);
      if (!character) throw new Error("Select an approved character first.");
      const model = HERO_MODELS.find((item) => item.id === params.model);
      if (!model) throw new Error("Choose a supported hero image model.");
      if (typeof params.aspectRatio !== "string" || !HERO_RATIOS.some((ratio) => ratio === params.aspectRatio)) {
        throw new Error("Choose a supported hero aspect ratio.");
      }
      const aspectRatio = params.aspectRatio;
      const style = params.style;
      const multiView = params.firstStoryboardRequired === true;
      if (locationMode && multiView && params.includeTopView !== undefined && typeof params.includeTopView !== "boolean") {
        throw new Error("The top view setting is invalid.");
      }
      const selectedTopView = params.includeTopView;
      const includeTopView = params.includeTopView === true;
      const firstStoryboard = params.firstStoryboardRequired
        ? firstStoryboardReference(nodeId, flow.getNodes(), flow.getEdges()) : null;
      if (firstStoryboard) {
        const review = flow.getEdges().find((edge) => edge.target === nodeId
          && edge.targetHandle === (locationMode ? "locations" : "characters"));
        const script = flow.getEdges().find((edge) => edge.target === review?.source && edge.targetHandle === "script");
        if (script?.source !== firstStoryboard.scriptId) throw new Error("The first storyboard must belong to the same script.");
      }
      const prompt = (multiView
        ? locationMode ? buildLocationMultiViewPrompt(character, style, includeTopView) : buildCharacterMultiViewPrompt(character, style)
        : (locationMode ? buildLocationHeroPrompt : buildHeroPrompt)(character, style))
        + (firstStoryboard ? ` Use the supplied first storyboard image as a visual reference for ${character.name}.` : "");
      const snapshot = heroCharacterSnapshot(character);
      if (locationMode) locationImageVersions(params);
      if (firstStoryboard && model.nodeType === FLUX3_NODE_TYPE) throw new Error("Choose a Nano Banana image model to use the first storyboard as a reference.");
      if (!window.confirm(`Generate ${multiView ? `a multi-view ${locationMode ? "location" : "character"} sheet` : locationMode ? "a location image" : "a hero"} for ${character.name} using ${model.label}? The ${locationMode ? "location" : "character"} description, visual style${firstStoryboard ? " and first storyboard image" : ""} will be sent to that provider and charges may apply.${locationMode ? " Existing location images will be kept." : params.candidateHero ? " This replaces the displayed candidate; the approved image is kept." : ""}`)) return;
      const checkTarget = () => {
        const currentFlow = groupFlowRef.current;
        const current = currentFlow?.getNode(nodeId);
        if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
          || activeWorkflowIdRef.current !== workflowId || !currentFlow
          || !current || current.data.type !== nodeType || !isRecord(current.data.params)
          || current.data.params.characterId !== character.id || current.data.params.model !== model.id
          || current.data.params.aspectRatio !== aspectRatio || current.data.params.style !== style
          || (current.data.params.firstStoryboardRequired === true) !== multiView
          || (locationMode && multiView && current.data.params.includeTopView !== selectedTopView)) {
          throw new Error("The project, workflow, or hero settings changed. Please generate again.");
        }
        const currentCharacter = (locationMode ? connectedLocationHeroes : connectedHeroCharacters)(nodeId, currentFlow.getNodes(), currentFlow.getEdges())
          .find((item) => item.id === character.id);
        if (!currentCharacter || heroCharacterSnapshot(currentCharacter) !== snapshot) {
          throw new Error("The character changed or lost approval while the image was generating.");
        }
        if (firstStoryboard) {
          const currentFirst = firstStoryboardReference(nodeId, currentFlow.getNodes(), currentFlow.getEdges());
          if (currentFirst.assetId !== firstStoryboard.assetId || currentFirst.nodeId !== firstStoryboard.nodeId
            || currentFirst.scriptId !== firstStoryboard.scriptId) throw new Error("The first storyboard changed. Please generate again.");
        }
      };
      runInProgress.current = true;
      started = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, heroJob: null },
          status: "running", log: "Generating hero image…" } } : item));
      const definition = registry[model.nodeType];
      if (!definition) throw new Error("The selected image provider is unavailable.");
      const providerParams = model.nodeType === FLUX3_NODE_TYPE
        ? { ...FLUX3_DEFAULTS, aspect_ratio: aspectRatio }
        : { model: model.model, aspect_ratio: aspectRatio, num_images: 1 };
      const firstImage = firstStoryboard
        ? await storyboardReferenceImageDataUrl(await loadCharacterReferenceFile(firstStoryboard.assetId, projectSessionRef.current))
        : undefined;
      controller.signal.throwIfAborted();
      checkTarget();
      const result = await definition.execute({
        inputs: { prompt, ...(firstImage ? { image1: firstImage } : {}) }, params: providerParams, signal: controller.signal,
        log: (message) => patch(nodeId, { status: "running", log: message }),
        updateParams: (job) => setNodes((current) => current.map((item) => {
          if (item.id !== nodeId || !isRecord(item.data.params)) return item;
          const previous = isRecord(item.data.params.heroJob) ? item.data.params.heroJob : {};
          return { ...item, data: { ...item.data, params: { ...item.data.params, heroJob: { ...previous, ...job } } } };
        })),
      });
      generated = true;
      controller.signal.throwIfAborted();
      checkTarget();
      if (typeof result.image !== "string" || !result.image) throw new Error("The image provider did not return an image.");
      patch(nodeId, { status: "running", log: "Saving hero image…" });
      const blob = await resolveMediaBlob(result.image, controller.signal);
      const { type, extension } = mediaFileType(blob, result.image);
      if (!["image/png", "image/jpeg", "image/webp"].includes(type) || blob.size <= 0 || blob.size > 20 * 1024 * 1024) {
        throw new Error("Hero images must be PNG, JPEG, or WebP files of 20 MB or less.");
      }
      const file = new File([blob], `hero-${character.id}.${extension}`, { type });
      const dataUrl = await storyboardImageDataUrl(file);
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error("Could not prepare the generated hero image.");
      const normalized = await response.blob();
      const metadata = await inspectImageDataUrlMetadata(dataUrl);
      controller.signal.throwIfAborted();
      checkTarget();
      const assetId = await saveCharacterReferenceAsset(new File([normalized], file.name, { type: normalized.type }), metadata);
      controller.signal.throwIfAborted();
      checkTarget();
      const candidateHero = { assetId, characterSnapshot: snapshot, model: model.id, createdAt: Date.now(),
        ...(multiView ? locationMode ? { layout: "location-sheet" as const, includesTopView: includeTopView }
          : { layout: "character-sheet" as const } : {}) };
      const currentParams = groupFlowRef.current?.getNode(nodeId)?.data.params;
      if (!isRecord(currentParams)) throw new Error("The image node is no longer available.");
      const versions = locationMode ? appendLocationImageVersion(currentParams, candidateHero) : null;
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, candidateHero,
          ...(versions ? { locationImageVersions: versions } : {}) },
          outputs: {}, status: "done", log: "" } }
        : item));
      cache.current.clear();
    } catch (caught) {
      const reason = (caught instanceof Error ? caught.message : "Could not generate the hero image.")
        .replace("Use Resume checking on the node.", "Check Atlas using the job ID before retrying.")
        .replace("use Resume checking.", "check Atlas using the job ID before retrying.");
      const message = generated ? `The image was generated but could not be saved: ${reason}` : reason;
      if (activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
        patch(nodeId, { status: "error", log: message });
      } else {
        setStorageStatus("Unable to save hero image");
        setStorageError(message);
      }
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const generateStoryboard2Sheet = async (nodeId: string) => {
    if (runInProgress.current) return;
    let generated = false;
    let started = false;
    const workflowId = activeWorkflowIdRef.current;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    try {
      const flow = groupFlowRef.current;
      const node = flow?.getNode(nodeId);
      if (!flow || !node || !["storyboard2/reference-sheet", "storyboard2/location-sheet"].includes(String(node.data.type)) || !isRecord(node.data.params)) {
        throw new Error("Reference sheet node not found.");
      }
      const locationMode = node.data.type === "storyboard2/location-sheet";
      const nodeType = node.data.type;
      const params = node.data.params;
      const source = (locationMode ? connectedLocationSheetSource : connectedSheetSource)(nodeId, flow.getNodes(), flow.getEdges());
      const model = SHEET_MODELS.find((item) => item.id === params.model);
      if (!model) throw new Error("Choose a supported reference-conditioned image model.");
      if (typeof params.aspectRatio !== "string" || !HERO_RATIOS.some((ratio) => ratio === params.aspectRatio)) {
        throw new Error("Choose a supported reference sheet aspect ratio.");
      }
      const aspectRatio = params.aspectRatio;
      const prompt = locationMode ? buildLocationSheetPrompt(source.character, params.views) : buildReferenceSheetPrompt(source.character);
      const snapshot = heroCharacterSnapshot(source.character);
      if (!window.confirm(`Generate a reference sheet for ${source.character.name} using ${model.label}? The approved ${locationMode ? "location image and description" : "hero image and character description"} will be sent to that provider and charges may apply.${params.candidateSheet ? " This replaces the displayed candidate; the approved sheet is kept." : ""}`)) return;
      const checkTarget = () => {
        const currentFlow = groupFlowRef.current;
        const current = currentFlow?.getNode(nodeId);
        if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
          || activeWorkflowIdRef.current !== workflowId || !currentFlow
          || !current || current.data.type !== nodeType || !isRecord(current.data.params)
          || current.data.params.model !== model.id || current.data.params.aspectRatio !== aspectRatio) {
          throw new Error("The project, workflow, or reference sheet settings changed. Please generate again.");
        }
        const latest = (locationMode ? connectedLocationSheetSource : connectedSheetSource)(nodeId, currentFlow.getNodes(), currentFlow.getEdges());
        if (latest.heroNodeId !== source.heroNodeId || latest.asset.assetId !== source.asset.assetId
          || heroCharacterSnapshot(latest.character) !== snapshot) {
          throw new Error("The hero or character changed while the reference sheet was generating.");
        }
      };
      runInProgress.current = true;
      started = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      patch(nodeId, { status: "running", log: "Loading approved hero image…" });
      const file = await loadCharacterReferenceFile(source.asset.assetId, projectSessionRef.current);
      const heroImage = await storyboardReferenceImageDataUrl(file);
      controller.signal.throwIfAborted();
      checkTarget();
      const definition = registry[model.nodeType];
      if (!definition) throw new Error("The selected image provider is unavailable.");
      const result = await definition.execute({
        inputs: { prompt, image1: heroImage },
        params: { model: model.model, aspect_ratio: aspectRatio, num_images: 1 },
        signal: controller.signal,
        log: (message) => patch(nodeId, { status: "running", log: message }),
      });
      generated = true;
      controller.signal.throwIfAborted();
      checkTarget();
      if (typeof result.image !== "string" || !result.image) throw new Error("The image provider did not return an image.");
      patch(nodeId, { status: "running", log: "Saving reference sheet…" });
      const blob = await resolveMediaBlob(result.image, controller.signal);
      const { type, extension } = mediaFileType(blob, result.image);
      if (!["image/png", "image/jpeg", "image/webp"].includes(type) || blob.size <= 0 || blob.size > 20 * 1024 * 1024) {
        throw new Error("Reference sheets must be PNG, JPEG, or WebP files of 20 MB or less.");
      }
      const output = new File([blob], `reference-sheet-${source.character.id}.${extension}`, { type });
      const dataUrl = await storyboardImageDataUrl(output);
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error("Could not prepare the generated reference sheet.");
      const normalized = await response.blob();
      const metadata = await inspectImageDataUrlMetadata(dataUrl);
      controller.signal.throwIfAborted();
      checkTarget();
      const assetId = await saveCharacterReferenceAsset(new File([normalized], output.name, { type: normalized.type }), metadata);
      controller.signal.throwIfAborted();
      checkTarget();
      const candidateSheet = { assetId, heroAssetId: source.asset.assetId,
        characterSnapshot: snapshot, model: model.id, createdAt: Date.now() };
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, candidateSheet },
          outputs: {}, status: "done", log: "" } }
        : item));
      cache.current.clear();
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : "Could not generate the reference sheet.";
      const message = generated ? `The image was generated but could not be saved: ${reason}` : reason;
      if (activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
        patch(nodeId, { status: "error", log: message });
      } else {
        setStorageStatus("Unable to save reference sheet");
        setStorageError(message);
      }
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const generateStoryboard2SheetBoard = async (nodeId: string) => {
    if (runInProgress.current) return;
    let started = false;
    let generated = false;
    const workflowId = activeWorkflowIdRef.current;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    try {
      const flow = groupFlowRef.current;
      if (!flow) throw new Error("Storyboard node not found.");
      const plan = storyboardSheetPlan(nodeId, flow.getNodes(), flow.getEdges());
      if (!window.confirm(`Generate one storyboard image using ${plan.model.label}? The script${plan.references.length ? ` and ${plan.references.length} reference images` : ""} will be sent to that provider. Charges may apply. Existing storyboard images are kept.`)) return;
      const checkTarget = () => {
        const current = groupFlowRef.current;
        if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
          || activeWorkflowIdRef.current !== workflowId || !current || !current.getNode(nodeId)) {
          throw new Error("The project or workflow changed. Please generate again.");
        }
        if (storyboardSheetPlan(nodeId, current.getNodes(), current.getEdges()).signature !== plan.signature) {
          throw new Error("The script, references or storyboard settings changed. Please generate again.");
        }
      };
      runInProgress.current = true;
      started = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      patch(nodeId, { status: "running", log: "Loading approved references…" });
      const images = await Promise.all(plan.references.map(async (reference) =>
        storyboardReferenceImageDataUrl(await loadCharacterReferenceFile(reference.assetId, projectSessionRef.current))));
      controller.signal.throwIfAborted();
      checkTarget();
      const definition = registry[plan.model.nodeType];
      if (!definition) throw new Error("The selected image provider is unavailable.");
      const inputs: Record<string, unknown> = { prompt: plan.prompt };
      images.forEach((image, index) => { inputs[`image${index + 1}`] = image; });
      patch(nodeId, { status: "running", log: "Generating storyboard image…" });
      const result = await definition.execute({
        inputs, params: { model: plan.model.model, aspect_ratio: "16:9", num_images: 1 }, signal: controller.signal,
        log: (message) => patch(nodeId, { status: "running", log: message }),
      });
      generated = true;
      controller.signal.throwIfAborted();
      checkTarget();
      if (typeof result.image !== "string" || !result.image) throw new Error("The image provider did not return an image.");
      patch(nodeId, { status: "running", log: "Saving storyboard image…" });
      const blob = await resolveMediaBlob(result.image, controller.signal);
      const { type, extension } = mediaFileType(blob, result.image);
      if (!["image/png", "image/jpeg", "image/webp"].includes(type) || blob.size <= 0 || blob.size > 20 * 1024 * 1024) {
        throw new Error("Storyboard images must be PNG, JPEG, or WebP files of 20 MB or less.");
      }
      const file = new File([blob], `storyboard.${extension}`, { type });
      const dataUrl = await storyboardImageDataUrl(file);
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error("Could not prepare the storyboard image.");
      const normalized = await response.blob();
      const metadata = await inspectImageDataUrlMetadata(dataUrl);
      controller.signal.throwIfAborted();
      checkTarget();
      const assetId = await saveCharacterReferenceAsset(new File([normalized], file.name, { type: normalized.type }), metadata);
      controller.signal.throwIfAborted();
      checkTarget();
      const currentFlow = groupFlowRef.current;
      const source = currentFlow?.getNode(nodeId);
      if (!currentFlow || !source) throw new Error("Storyboard node not found.");
      const position = availableStoryboardPosition(currentFlow.getNodes(), {
        x: source.position.x, y: source.position.y + (source.measured?.height ?? source.height ?? 500) + 100,
      });
      const output = createWorkflowNodes("storyboard2/storyboard-image", registry, position).nodes[0];
      if (!output) throw new Error("Could not create the storyboard image node.");
      output.data.params = { asset: { assetId, characterSnapshot: "storyboard-sheet", model: plan.model.id, createdAt: Date.now() },
        ...(plan.stage !== "legacy" ? { stage: plan.stage, sourceScript: plan.script } : {}) };
      setNodes((current) => [...current.map((node) => node.id === nodeId
        ? { ...node, data: { ...node.data, status: "done", log: "" } } : node), output]);
      setEdges((current) => [...current, {
        id: `${nodeId}-${output.id}-storyboard`, source: nodeId, sourceHandle: "result",
        target: output.id, targetHandle: "storyboard",
      }]);
      cache.current.clear();
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : "Could not generate the storyboard.";
      const message = generated ? `The image was generated but could not be saved to the canvas: ${reason}` : reason;
      if (activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
        patch(nodeId, { status: "error", log: message });
      } else {
        setStorageStatus("Unable to save storyboard image");
        setStorageError(message);
      }
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const runStoryboard2ShotFrame = async (nodeId: string, signal: AbortSignal) => {
    const workflowId = activeWorkflowIdRef.current;
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    const startFlow = groupFlowRef.current;
    if (!startFlow) throw new Error("Storyboard shot not found.");
    const plan = shotFramePlan(nodeId, startFlow.getNodes(), startFlow.getEdges());
    const checkTarget = () => {
      const flow = groupFlowRef.current;
      if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
        || activeWorkflowIdRef.current !== workflowId || !flow || !flow.getNode(nodeId)) {
        throw new Error("The project or workflow changed. Please generate again.");
      }
      if (shotFramePlan(nodeId, flow.getNodes(), flow.getEdges()).signature !== plan.signature) {
        throw new Error("The shot, its references or the storyboard settings changed. Please generate again.");
      }
    };
    patch(nodeId, { status: "running", log: "Loading reference images…" });
    const images = await Promise.all(plan.references.map(async (reference) =>
      storyboardReferenceImageDataUrl(await loadCharacterReferenceFile(reference.assetId, projectSessionRef.current))));
    signal.throwIfAborted();
    checkTarget();
    const definition = registry[plan.model.nodeType];
    if (!definition) throw new Error("The selected image provider is unavailable.");
    const inputs: Record<string, unknown> = { prompt: plan.prompt };
    images.forEach((image, index) => { inputs[`image${index + 1}`] = image; });
    patch(nodeId, { status: "running", log: "Generating storyboard frame…" });
    const result = await definition.execute({
      inputs, params: { model: plan.model.model, aspect_ratio: plan.aspectRatio, num_images: 1 }, signal,
      log: (message) => patch(nodeId, { status: "running", log: message }),
    });
    try {
      signal.throwIfAborted();
      checkTarget();
      if (typeof result.image !== "string" || !result.image) throw new Error("The image provider did not return an image.");
      patch(nodeId, { status: "running", log: "Saving frame…" });
      const blob = await resolveMediaBlob(result.image, signal);
      const { type, extension } = mediaFileType(blob, result.image);
      if (!["image/png", "image/jpeg", "image/webp"].includes(type) || blob.size <= 0 || blob.size > 20 * 1024 * 1024) {
        throw new Error("Storyboard frames must be PNG, JPEG, or WebP files of 20 MB or less.");
      }
      const file = new File([blob], `shot-${plan.shot.number}.${extension}`, { type });
      const dataUrl = await storyboardImageDataUrl(file);
      const response = await fetch(dataUrl);
      if (!response.ok) throw new Error("Could not prepare the generated frame.");
      const normalized = await response.blob();
      const metadata = await inspectImageDataUrlMetadata(dataUrl);
      signal.throwIfAborted();
      checkTarget();
      const assetId = await saveCharacterReferenceAsset(new File([normalized], file.name, { type: normalized.type }), metadata);
      signal.throwIfAborted();
      checkTarget();
      const version = { assetId, characterSnapshot: plan.signature, model: plan.model.id, createdAt: Date.now() };
      const currentParams = groupFlowRef.current?.getNode(nodeId)?.data.params;
      if (!isRecord(currentParams)) throw new Error("The shot node is no longer available.");
      const versions = appendFrameVersion(currentParams, version);
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, frameVersions: versions },
          outputs: {}, status: "done", log: "" } } : item));
      cache.current.clear();
    } catch (caught) {
      throw new Error(`The image was generated but could not be saved: ${caught instanceof Error ? caught.message : "unknown error"}`);
    }
  };

  const reportStoryboard2Failure = (nodeId: string, workflowId: string, caught: unknown) => {
    const message = caught instanceof Error ? caught.message : "Could not generate the storyboard frame.";
    if (activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
      patch(nodeId, { status: "error", log: message });
    } else {
      setStorageStatus("Unable to save storyboard frame");
      setStorageError(message);
    }
  };

  const generateStoryboard2Shot = async (nodeId: string) => {
    if (runInProgress.current) return;
    let started = false;
    const workflowId = activeWorkflowIdRef.current;
    try {
      const flow = groupFlowRef.current;
      if (!flow) throw new Error("Storyboard shot not found.");
      const plan = shotFramePlan(nodeId, flow.getNodes(), flow.getEdges());
      if (!window.confirm(`Generate a frame for shot ${plan.shot.number} using ${plan.model.label}? The shot text and ${plan.references.length} reference image${plan.references.length === 1 ? "" : "s"} will be sent to that provider and charges may apply. Existing frames are kept.`)) return;
      runInProgress.current = true;
      started = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      await runStoryboard2ShotFrame(nodeId, controller.signal);
    } catch (caught) {
      reportStoryboard2Failure(nodeId, workflowId, caught);
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const generateStoryboard2AllShots = async (overviewId: string) => {
    if (runInProgress.current) return;
    let started = false;
    const workflowId = activeWorkflowIdRef.current;
    try {
      const flow = groupFlowRef.current;
      if (!flow) throw new Error("Storyboard not found.");
      const targets = storyboardShotNodes(overviewId, flow.getNodes(), flow.getEdges())
        .filter((node) => frameVersions(node.params).length === 0);
      if (!targets.length) throw new Error("Every shot already has a frame.");
      const problems: string[] = [];
      let modelLabel = "";
      for (const target of targets) {
        try { modelLabel = shotFramePlan(target.id, flow.getNodes(), flow.getEdges()).model.label; } catch (caught) {
          problems.push(`Shot ${target.shotNumber}: ${caught instanceof Error ? caught.message : "cannot be generated."}`);
        }
      }
      if (problems.length) throw new Error(`Fix these shots first. ${problems.join(" ")}`);
      if (!window.confirm(`Generate ${targets.length} missing storyboard frame${targets.length === 1 ? "" : "s"} using ${modelLabel}? Shots that already have a frame are skipped. Each frame sends the shot text and reference images to the provider and charges may apply.`)) return;
      runInProgress.current = true;
      started = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      for (const [index, target] of targets.entries()) {
        patch(overviewId, { status: "running", log: `Generating shot ${target.shotNumber} (${index + 1} of ${targets.length})…` });
        try {
          await runStoryboard2ShotFrame(target.id, controller.signal);
        } catch (caught) {
          reportStoryboard2Failure(target.id, workflowId, caught);
          throw new Error(`Stopped at shot ${target.shotNumber}: ${caught instanceof Error ? caught.message : "generation failed."}`);
        }
      }
      patch(overviewId, { status: "done", log: "" });
    } catch (caught) {
      reportStoryboard2Failure(overviewId, workflowId, caught);
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const generateStoryboard2TurnaroundVideo = async (nodeId: string) => {
    if (runInProgress.current) return;
    let started = false;
    let generated = false;
    let predictionId = "";
    const workflowId = activeWorkflowIdRef.current;
    const session = projectSessionRef.current;
    const sessionKey = session?.sessionKey ?? "local";
    try {
      const flow = groupFlowRef.current;
      const node = flow?.getNode(nodeId);
      if (!flow || !["storyboard2/turnaround", "storyboard2/turnaround-video", "storyboard2/location-video"].includes(String(node?.data.type))
        || !node || !isRecord(node.data.params)) {
        throw new Error("Turnaround video node not found.");
      }
      if (!workflowId) throw new Error("Save or select a workflow before generating a turnaround.");
      const locationMode = node.data.type === "storyboard2/location-video";
      const nodeType = node.data.type;
      const source = (locationMode ? connectedLocationVideoSource : connectedCharacterVideoSource)(nodeId, flow.getNodes(), flow.getEdges());
      const motion = locationMode ? locationVideoMotion(node.data.params.cameraMotion) : null;
      const selectedModel = node.data.params.videoModel;
      const model = TURNAROUND_VIDEO_MODELS.find((item) => item.id === selectedModel);
      if (!model || model.unavailable) throw new Error("Choose an available video model.");
      const multiViewSource = isMultiViewVideoSource(source.asset);
      validateMultiViewVideoModel(source.asset, model);
      const selectedDuration = node.data.params.videoDuration;
      const selectedResolution = node.data.params.videoResolution;
      const settings = turnaroundVideoSettings(model, registry, selectedDuration, selectedResolution);
      const cost = settings.estimate === null ? "Cost estimate unavailable" : `Estimated base cost: from ~$${settings.estimate.toFixed(3)} USD`;
      const snapshot = heroCharacterSnapshot(source.character);
      const useSheetReference = model.mode === "references" && Boolean(source.sheet);
      const previousJobRecord = isRecord(node.data.params.videoJob) ? node.data.params.videoJob : {};
      const previousStatus = typeof previousJobRecord.last_status === "string" ? previousJobRecord.last_status.toLowerCase() : "";
      const previousJob = typeof previousJobRecord.prediction_id === "string"
        && !["completed", "succeeded", "success", "failed", "error", "cancelled"].includes(previousStatus)
        ? previousJobRecord.prediction_id : "";
      if (!window.confirm(`Generate a ${settings.duration}-second 360° ${locationMode ? `location video (${motion === "pan" ? "pan in place" : "orbit"})` : "turnaround"} for ${source.character.name} using ${model.label} at ${settings.resolution ?? "provider-controlled resolution"}? ${cost}, excluding resolution-dependent charges; the provider's final charge may differ.${settings.resolutionWarning ? ` ${settings.resolutionWarning}` : ""} The ${locationMode ? "location" : "character"} description and ${useSheetReference ? "approved image and reference sheet" : multiViewSource ? "approved multi-view sheet as a visual reference" : "approved image"} will be sent to the provider. Stopping does not cancel billing.${node.data.params.video ? " This replaces the displayed video." : ""}${previousJob ? ` A previous Atlas job (${previousJob}) may have been billed; check its status before retrying.` : ""}`)) return;
      const checkTarget = () => {
        const currentFlow = groupFlowRef.current;
        const current = currentFlow?.getNode(nodeId);
        if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey || activeWorkflowIdRef.current !== workflowId
          || !currentFlow || current?.data.type !== nodeType
          || !current
          || !isRecord(current.data.params) || current.data.params.videoModel !== model.id
          || current.data.params.videoDuration !== selectedDuration || current.data.params.videoResolution !== selectedResolution
          || (locationMode && current.data.params.cameraMotion !== motion)) {
          throw new Error("The project, workflow or video settings changed during generation.");
        }
        const latest = (locationMode ? connectedLocationVideoSource : connectedCharacterVideoSource)(nodeId, currentFlow.getNodes(), currentFlow.getEdges());
        if (latest.sheetNodeId !== source.sheetNodeId || latest.heroNodeId !== source.heroNodeId
          || latest.asset.assetId !== source.asset.assetId || latest.sheet?.assetId !== source.sheet?.assetId
          || heroCharacterSnapshot(latest.character) !== snapshot) {
          throw new Error("The character or approved references changed during generation.");
        }
      };
      started = true;
      runInProgress.current = true;
      setIsRunning(true);
      const controller = new AbortController();
      abort.current = controller;
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, videoJob: null },
          status: "running", log: "Loading character references…" } } : item));
      const heroFile = await loadCharacterReferenceFile(source.asset.assetId, session);
      const hero = await storyboardReferenceImageDataUrl(heroFile);
      const sheet = useSheetReference && source.sheet
        ? await storyboardReferenceImageDataUrl(await loadCharacterReferenceFile(source.sheet.assetId, session)) : "";
      controller.signal.throwIfAborted();
      checkTarget();
      const request = locationMode
        ? turnaroundVideoRequestForPrompt(model, registry, buildLocationVideoPrompt(source.character, motion, useSheetReference, model.mode === "references")
          + (multiViewSource ? " The supplied image is a multi-view sheet: use it only as a visual reference, not as the layout of the video." : ""),
          hero, sheet, selectedDuration, selectedResolution)
        : turnaroundVideoRequest(model, registry, source.character, hero, sheet, selectedDuration, selectedResolution, multiViewSource && !source.sheet);
      const result = await request.definition.execute({
        inputs: request.inputs, params: request.params, signal: controller.signal,
        log: (message) => patch(nodeId, { status: "running", log: message }),
        updateParams: (job) => {
          if (typeof job.prediction_id === "string") predictionId = job.prediction_id;
          setNodes((current) => current.map((item) => {
          if (item.id !== nodeId || !isRecord(item.data.params)) return item;
          const previous = isRecord(item.data.params.videoJob) ? item.data.params.videoJob : {};
          return { ...item, data: { ...item.data, params: { ...item.data.params, videoJob: { ...previous, ...job } } } };
          }));
        },
      });
      generated = true;
      controller.signal.throwIfAborted();
      checkTarget();
      if (typeof result.video !== "string" || !/^https?:\/\//i.test(result.video)) {
        throw new Error("The video provider did not return a video URL.");
      }
      patch(nodeId, { status: "running", log: "Saving turnaround video…" });
      const saved = await ensureWorkflowVideoSaved(workflowId, nodeId, "turnaround", result.video,
        `${source.character.name} ${locationMode ? "location" : "turnaround"}`, session);
      controller.signal.throwIfAborted();
      checkTarget();
      const video = { assetId: saved.asset.id, heroAssetId: source.asset.assetId,
        ...(source.sheet ? { sheetAssetId: source.sheet.assetId } : {}), characterSnapshot: snapshot, model: model.id, durationSeconds: settings.duration,
        ...(!locationMode && !source.sheet && multiViewSource ? { sourceKind: "character-sheet" as const } : {}),
        ...(settings.resolution ? { resolution: settings.resolution } : {}), ...(motion ? { cameraMotion: motion } : {}) };
      await refreshProjectMediaAssets();
      controller.signal.throwIfAborted();
      checkTarget();
      setNodes((current) => current.map((item) => item.id === nodeId && isRecord(item.data.params)
        ? { ...item, data: { ...item.data, params: { ...item.data.params, video }, status: "done", log: "" } }
        : item));
    } catch (caught) {
      const reason = (caught instanceof Error ? caught.message : "Could not generate the turnaround video.")
        .replace("Use Resume checking on the node.", "Check the job with the provider before retrying.")
        .replace("use Resume checking.", "check the job with the provider before retrying.");
      const detail = predictionId ? `${reason} Atlas job ID: ${predictionId}.` : reason;
      const message = generated ? `The video was generated but could not be saved: ${detail}` : detail;
      if (activeWorkflowIdRef.current === workflowId && groupFlowRef.current?.getNode(nodeId)) {
        patch(nodeId, { status: "error", log: message });
      } else {
        setStorageStatus("Unable to save turnaround video");
        setStorageError(message);
      }
    } finally {
      if (started) {
        abort.current = null;
        runInProgress.current = false;
        setIsRunning(false);
      }
    }
  };

  const createCharacterSheetWorkflow = (characterId: string) => {
    try {
      if (runInProgress.current) throw new Error("Wait for the current workflow to finish first.");
      const character = projectCharactersRef.current.find((item) => item.id === characterId);
      if (!character) throw new Error("Save this character to the project before creating a workflow.");
      const sourceId = activeWorkflowIdRef.current;
      const graph = createCharacterSheetWorkflowNodes(
        registry, buildStoryboardCharacterSheetPrompt(character, storyboard.styleBible), character.id, sourceId,
      );
      if (!saveWorkflowLocally()) throw new Error("Could not save the source storyboard.");
      const workflow: SavedWorkflow = {
        id: crypto.randomUUID(),
        name: `Character sheet - ${character.name}`.slice(0, 80),
        nodes: graph.nodes,
        edges: graph.edges,
        groups: [],
        storyboard: createEmptyStoryboard(),
        updatedAt: Date.now(),
      };
      if (!persistWorkflowList([...workflowsRef.current, workflow], workflow.id)) {
        throw new Error("Could not save the character sheet workflow.");
      }
      cache.current.clear();
      setWorkflowName(workflow.name);
      setNodes(workflow.nodes);
      setEdges(workflow.edges);
      setGroups([]);
      setStoryboard(workflow.storyboard);
      setShowValidation(false);
      setValidationIssues([]);
      setActiveView("workflow");
      setStorageStatus("Character sheet workflow created. Nano Banana requires a Gemini API key.");
      setStorageError("");
    } catch (caught) {
      setStorageError(caught instanceof Error ? caught.message : "Could not create the character sheet workflow.");
      setStorageStatus("Unable to create character sheet workflow");
    }
  };

  const sendCharacterSheet = async (nodeId: string, sourceUrl: string) => {
    if (activeView === "storyboard2") throw new Error("Storyboard characters are separate from the legacy storyboard.");
    const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
    const currentWorkflowId = activeWorkflowIdRef.current;
    const node = groupFlowRef.current?.getNodes().find((item) => item.id === nodeId);
    const { character, storyboardWorkflowId: sourceId } = resolveCharacterSheetTarget(
      node?.data.characterSheetTarget, workflowsRef.current, projectCharactersRef.current,
    );
    const characterId = character.id;
    if (sourceId === currentWorkflowId) throw new Error("The source storyboard cannot be the character sheet workflow.");
    if (runInProgress.current) throw new Error("Wait for the workflow to finish before sending the sheet.");
    if (characterReviewDirty.current) throw new Error("Save your character review in Storyboard before sending this sheet.");
    if (character.referenceImageMediaAssetId && !window.confirm(
      `Replace ${character.name}'s existing ${character.referenceImageApproved ? "approved " : ""}reference? The new sheet will require approval.`,
    )) return;
    const checkTarget = () => {
      const current = projectCharactersRef.current.find((item) => item.id === characterId);
      const currentNode = groupFlowRef.current?.getNodes().find((item) => item.id === nodeId);
      const currentTarget = currentNode?.data.characterSheetTarget;
      if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey
        || activeWorkflowIdRef.current !== currentWorkflowId
        || !isRecord(currentTarget) || currentTarget.characterId !== characterId
        || currentTarget.storyboardWorkflowId !== sourceId
        || !isRecord(currentNode?.data.outputs) || currentNode.data.outputs.media !== sourceUrl
        || !workflowsRef.current.some((item) => item.id === sourceId)
        || !current || current.referenceImageMediaAssetId !== character.referenceImageMediaAssetId
        || current.referenceImageApproved !== character.referenceImageApproved
        || current.visualDescription !== character.visualDescription
        || characterReviewDirty.current || runInProgress.current) {
        throw new Error("The project, workflow, or character changed while sending the sheet. Please try again.");
      }
    };
    const blob = await resolveMediaBlob(sourceUrl);
    const { type, extension } = mediaFileType(blob, sourceUrl);
    if (!["image/png", "image/jpeg", "image/webp"].includes(type) || blob.size <= 0 || blob.size > 20 * 1024 * 1024) {
      throw new Error("Character sheets must be PNG, JPEG, or WebP images of 20 MB or less.");
    }
    const image = new File([blob], `character-sheet.${extension}`, { type });
    const dataUrl = await storyboardImageDataUrl(image);
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error("Could not prepare the character sheet.");
    const normalized = await response.blob();
    const metadata = await inspectImageDataUrlMetadata(dataUrl);
    checkTarget();
    const assetId = await saveCharacterReferenceAsset(new File([normalized], image.name, { type: normalized.type }), metadata);
    checkTarget();
    if (!saveWorkflowLocallyRef.current()) throw new Error("Could not save the character sheet workflow.");
    const previousCharacters = projectCharactersRef.current;
    const updatedCharacters = previousCharacters.map((item) => item.id === characterId
      ? characterWithUnapprovedSheet(item, assetId) : item);
    projectCharactersRef.current = updatedCharacters;
    const source = workflowsRef.current.find((item) => item.id === sourceId);
    if (!source || !persistWorkflowList(workflowsRef.current, sourceId)) {
      projectCharactersRef.current = previousCharacters;
      throw new Error("Could not save the character reference to the project.");
    }
    setProjectCharacters(updatedCharacters);
    cache.current.clear();
    setWorkflowName(source.name);
    setNodes(source.nodes);
    setEdges(source.edges);
    setGroups(source.groups);
    setStoryboard(source.storyboard);
    setShowValidation(false);
    setValidationIssues([]);
    setCharacterSheetReturnKey((value) => value + 1);
    setActiveView("storyboard");
    setStorageError("");
    setStorageStatus("Character sheet sent to Storyboard; review and approve it.");
  };

  const saveStoryboardGeneratedTake = async (
    sceneId: string,
    shotId: string,
    candidate: StoryboardVideoCandidate,
    existingTakeId?: string,
  ) => {
    try {
      if (candidate.workflowId === activeWorkflowIdRef.current && !saveWorkflowLocally()) {
        throw new Error("Could not save the current workflow before saving this take.");
      }
      const sourceWorkflow = workflowsRef.current.find((workflow) => workflow.id === candidate.workflowId);
      const sourceScene = sourceWorkflow?.storyboard.scenes.find((scene) => scene.id === sceneId);
      const sourceShot = sourceScene?.shots.find((shot) => shot.id === shotId);
      const existingTake = existingTakeId
        ? sourceShot?.generatedTakes?.find((take) => take.id === existingTakeId)
        : undefined;
      if (!sourceWorkflow || !sourceScene || !sourceShot
        || !candidate.sourceShotRefs.some((reference) =>
          reference.sceneId === sceneId && reference.shotId === shotId)) {
        throw new Error("The storyboard shot connected to this video is no longer available.");
      }
      if (existingTakeId && !existingTake) {
        throw new Error("The saved storyboard take is no longer available.");
      }
      if (existingTake?.mediaAssetId) {
        throw new Error("This take already has a local copy.");
      }
      if (!existingTakeId && sourceShot.generatedTakes?.some((take) =>
        take.sourceId === candidate.sourceId && take.videoUrl === candidate.videoUrl)) {
        throw new Error("This workflow output is already saved as a take.");
      }

      const sessionAtStart = projectSessionRef.current;
      const outputAssetId = workflowOutputMediaId(
        candidate.workflowId,
        candidate.nodeId,
        candidate.outputPort,
      );
      const shotName = sourceShot.title.trim() || `Shot ${sourceScene.shots.indexOf(sourceShot) + 1}`;
      const snapshotAssetId = await workflowOutputSnapshotMediaId(
        candidate.workflowId,
        candidate.nodeId,
        candidate.outputPort,
        candidate.videoUrl,
      );
      if (await isWorkflowVideoSnapshotSuppressed(snapshotAssetId)) {
        await restoreWorkflowVideoSnapshot(snapshotAssetId);
        const snapshotTaskKey = `${candidate.workflowId}:${candidate.nodeId}:${candidate.outputPort}:${
          candidate.videoUrl
        }:${sessionAtStart?.sessionKey ?? "local"}`;
        generatedVideoSaves.current.delete(snapshotTaskKey);
      }
      const savedVideo = await ensureWorkflowVideoSaved(
        candidate.workflowId,
        candidate.nodeId,
        candidate.outputPort,
        candidate.videoUrl,
        `${candidate.model} - ${shotName}`,
        sessionAtStart,
      );
      registeredMediaUrls.current.set(outputAssetId, candidate.videoUrl);
      const currentSessionKey = projectSessionRef.current?.sessionKey ?? null;
      if (currentSessionKey !== (sessionAtStart?.sessionKey ?? null)) {
        throw new Error("The active project changed while this take was being saved. Try again.");
      }
      await refreshProjectMediaAssets();

      if (candidate.workflowId === activeWorkflowIdRef.current && !saveWorkflowLocally()) {
        throw new Error("Could not save workflow changes before attaching this take.");
      }
      if ((projectSessionRef.current?.sessionKey ?? null) !== (sessionAtStart?.sessionKey ?? null)) {
        throw new Error("The active project changed while this take was being saved. Try again.");
      }
      let updatedWorkflow: SavedWorkflow | undefined;
      let updatedShotFound = false;
      let updatedTakeFound = false;
      const take: StoryboardGeneratedTake = existingTake
        ? { ...existingTake, mediaAssetId: savedVideo.asset.id }
        : {
          id: crypto.randomUUID(),
          sourceId: candidate.sourceId,
          workflowId: candidate.workflowId,
          nodeId: candidate.nodeId,
          outputPort: candidate.outputPort,
          videoType: candidate.videoType,
          videoUrl: candidate.videoUrl,
          mediaAssetId: savedVideo.asset.id,
          model: candidate.model,
          prompt: candidate.prompt,
          createdAt: Date.now(),
        };
      const nextWorkflows = workflowsRef.current.map((workflow) => {
        if (workflow.id !== candidate.workflowId) return workflow;
        const nextStoryboard: StoryboardData = {
          ...workflow.storyboard,
          scenes: workflow.storyboard.scenes.map((scene) => scene.id !== sceneId ? scene : {
            ...scene,
            shots: scene.shots.map((shot) => {
              if (shot.id !== shotId) return shot;
              updatedShotFound = true;
              if (!existingTakeId) {
                return { ...shot, generatedTakes: [...(shot.generatedTakes ?? []), take] };
              }
              const generatedTakes = (shot.generatedTakes ?? []).map((savedTake) => {
                if (savedTake.id !== existingTakeId || savedTake.mediaAssetId) return savedTake;
                updatedTakeFound = true;
                return take;
              });
              return updatedTakeFound ? { ...shot, generatedTakes } : shot;
            }),
          }),
        };
        updatedWorkflow = { ...workflow, storyboard: nextStoryboard, updatedAt: Date.now() };
        return updatedWorkflow;
      });
      if (!updatedWorkflow || !updatedShotFound || (existingTakeId && !updatedTakeFound)) {
        throw new Error("The storyboard shot or take was removed before the local copy could be attached.");
      }
      if (!persistWorkflowList(nextWorkflows, activeWorkflowIdRef.current)) {
        throw new Error("Could not save the storyboard take to the workflow.");
      }
      if (activeWorkflowIdRef.current === candidate.workflowId) {
        setStoryboard(updatedWorkflow.storyboard);
      }
      setStorageError("");
      setStorageStatus(savedVideo.projectName
        ? `Saved take to ${savedVideo.projectName}`
        : "Saved take to this device");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not save this generated take.";
      setStorageError(message);
      setStorageStatus(existingTakeId ? "Unable to save local take copy" : "Unable to save storyboard take");
      throw error instanceof Error ? error : new Error(message);
    }
  };

  const saveExistingStoryboardTakeCopy = async (
    sceneId: string,
    shotId: string,
    take: StoryboardGeneratedTake,
  ) => {
    const candidate: StoryboardVideoCandidate = {
      sourceId: take.sourceId,
      workflowId: take.workflowId,
      nodeId: take.nodeId,
      outputPort: take.outputPort,
      videoType: take.videoType,
      videoUrl: take.videoUrl,
      model: take.model,
      prompt: take.prompt,
      sourceShotRefs: [{
        kind: "storyboard-frame",
        workflowId: take.workflowId,
        sceneId,
        shotId,
      }],
    };
    await saveStoryboardGeneratedTake(sceneId, shotId, candidate, take.id);
  };

  const createWorkflow = () => {
    if (!saveWorkflowLocally()) return;
    const isStoryboard2 = activeView === "storyboard2";
    const starter = isStoryboard2
      ? createWorkflowNodes("storyboard2/script", registry, { x: 120, y: 80 })
      : { nodes: [], edges: [] };
    const workflow: SavedWorkflow = {
      id: crypto.randomUUID(),
      name: isStoryboard2 ? "Storyboard 2" : DEFAULT_WORKFLOW_NAME,
      ...starter,
      groups: [],
      storyboard: createEmptyStoryboard(),
      updatedAt: Date.now(),
      ...(isStoryboard2 ? { workspace: "storyboard2" as const } : {}),
    };
    const next = [...workflowsRef.current, workflow];
    if (!persistWorkflowList(next, workflow.id)) return;
    setWorkflowName(workflow.name);
    setNodes(workflow.nodes);
    setEdges(workflow.edges);
    setGroups([]);
    setStoryboard(workflow.storyboard);
    setShowValidation(false);
    setValidationIssues([]);
    cache.current.clear();
    setStorageStatus("New workflow");
    setStorageError("");
  };

  const resetStoryboard2 = () => {
    const activeId = activeWorkflowIdRef.current;
    const current = workflowsRef.current.find((item) => item.id === activeId && item.workspace === "storyboard2");
    if (!current) return;
    if (!window.confirm("Start this Storyboard workflow from scratch? Its canvas nodes and connections will be removed. Other workflows and saved media will be kept.")) return;
    const starter = createWorkflowNodes("storyboard2/script", registry, { x: 120, y: 80 });
    const reset: SavedWorkflow = { ...current, ...starter, groups: [], updatedAt: Date.now() };
    if (!persistWorkflowList(workflowsRef.current.map((item) => item.id === activeId ? reset : item), activeId)) return;
    setNodes(reset.nodes);
    setEdges(reset.edges);
    setGroups([]);
    setShowValidation(false);
    setValidationIssues([]);
    cache.current.clear();
    setStorageStatus("Storyboard reset; upload a script to begin");
    setStorageError("");
  };

  const deleteWorkflow = () => {
    const inWorkspace = workflowsRef.current.filter((item) =>
      (item.workspace === "storyboard2") === (activeView === "storyboard2"));
    if (inWorkspace.length <= 1) return;
    const current = workflowsRef.current.find((workflow) => workflow.id === activeWorkflowIdRef.current);
    if (!window.confirm(`Delete "${current?.name ?? DEFAULT_WORKFLOW_NAME}"? This cannot be undone.`)) return;
    if (!saveWorkflowLocally()) return;
    const next = workflowsRef.current.filter((workflow) => workflow.id !== activeWorkflowIdRef.current);
    const active = next.find((item) => (item.workspace === "storyboard2") === (activeView === "storyboard2"));
    if (!active) return;
    if (!persistWorkflowList(next, active.id)) return;
    setWorkflowName(active.name);
    setNodes(active.nodes);
    setEdges(active.edges);
    setGroups(active.groups);
    setStoryboard(active.storyboard);
    setShowValidation(false);
    setValidationIssues([]);
    cache.current.clear();
    setStorageStatus("Workflow deleted");
    setStorageError("");
  };

  const exportJSON = () => {
    const savedWorkflow = workflowsRef.current.find((workflow) => workflow.id === activeWorkflowIdRef.current);
    const savedNodes = nodes.map((node) => ({
      ...node,
      data: { ...node.data, status: "idle", log: "" },
    }));
    const blob = new Blob([JSON.stringify({
      version: 1,
      id: activeWorkflowIdRef.current,
      name: workflowName.trim() || DEFAULT_WORKFLOW_NAME,
      nodes: savedNodes,
      edges,
      groups,
      storyboard,
      ...(savedWorkflow?.legacyStoryboardArchive !== undefined ? { legacyStoryboardArchive: savedWorkflow.legacyStoryboardArchive } : {}),
    }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const filename = (workflowName.trim() || "workflow").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").replace(/\s+/g, "-");
    a.download = `${filename}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    setStorageStatus("Exported workflow");
    setStorageError("");
  };

  const importWorkflow = async (file?: File) => {
    if (!file) return;
    try {
      const raw: unknown = JSON.parse(await file.text());
      const archived = activeView === "storyboard2" ? archiveLegacyStoryboardNodes(raw) : { workflow: raw, removed: 0 };
      const imported = normalizeWorkflow(archived.workflow);
      if (!saveWorkflowLocally()) return;
      const importedCharacters = imported.storyboard.characters ?? [];
      const nextProjectCharacters = [...projectCharactersRef.current];
      for (const candidate of activeView === "storyboard2" ? [] : importedCharacters) {
        const existing = nextProjectCharacters.find((character) =>
          character.id === candidate.id
          || character.name.toLocaleLowerCase() === candidate.name.toLocaleLowerCase());
        if (!existing) nextProjectCharacters.push(candidate);
      }
      projectCharactersRef.current = nextProjectCharacters;
      setProjectCharacters(nextProjectCharacters);
      const workflowId = crypto.randomUUID();
      const sourceWorkflowId = isRecord(raw) && typeof raw.id === "string" ? raw.id : "";
      const workflow: SavedWorkflow = {
        id: workflowId,
        ...imported,
        storyboard: { ...imported.storyboard, characters: [] },
        nodes: sourceWorkflowId
          ? rebindStoryboardWorkflowReferences(imported.nodes.map((node) => {
            const data = node.data as { type: string; params: Record<string, unknown> };
            return { id: node.id, type: data.type, params: data.params };
          }), sourceWorkflowId, workflowId).map((resolved, index) => ({
            ...imported.nodes[index],
            data: {
              ...imported.nodes[index].data,
              params: resolved.params,
            },
          }))
          : imported.nodes,
        updatedAt: Date.now(),
        ...(activeView === "storyboard2" ? { workspace: "storyboard2" as const } : {}),
      };
      const next = [...workflowsRef.current, workflow];
      if (!persistWorkflowList(next, workflow.id)) return;
      setWorkflowName(workflow.name);
      setNodes(workflow.nodes);
      setEdges(workflow.edges);
      setGroups(workflow.groups);
      setStoryboard(workflow.storyboard);
      setShowValidation(false);
      setValidationIssues([]);
      cache.current.clear();
      setStorageStatus(`Imported "${workflow.name}"${archived.removed ? `; archived ${archived.removed} obsolete storyboard node${archived.removed === 1 ? "" : "s"}` : ""}`);
      setStorageError("");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : String(error));
      setStorageStatus("Unable to import workflow");
    }
  };

  const focusRunModeOption = (index: number) => {
    window.requestAnimationFrame(() => runModeOptionRefs.current[index]?.focus());
  };
  const toggleRunModeMenu = () => {
    const opening = !runModeMenuOpen;
    if (opening) {
      const bounds = runModeArrowRef.current?.getBoundingClientRect();
      if (bounds) {
        setRunModeMenuPosition({
          top: bounds.bottom + 7,
          right: Math.max(12, window.innerWidth - bounds.right),
        });
      }
    }
    setRunModeMenuOpen(opening);
    if (opening) focusRunModeOption(runMode === "all" ? 0 : 1);
  };
  const handleRunModeMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const activeIndex = runModeOptionRefs.current.findIndex((option) => option === document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setRunModeMenuOpen(false);
      runModeArrowRef.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const start = activeIndex < 0 ? (runMode === "all" ? 0 : 1) : activeIndex;
      focusRunModeOption((start + step + RUN_MODES.length) % RUN_MODES.length);
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusRunModeOption(event.key === "Home" ? 0 : RUN_MODES.length - 1);
    }
  };

  return (
    <div className="ff-app" data-theme={uiTheme} data-button-color={uiButtonColor}>
      <ApiKeySetupRedirect />
      <header className="ff-toolbar">
        <div className="ff-brand">
          <span className="ff-brand-mark" aria-hidden="true">F</span>
          <div className="ff-brand-copy">
            <strong>fal flow</strong>
            <span>WORKFLOW + VIDEO EDITOR</span>
          </div>
          <ProjectFolderControl
            assets={projectMediaAssets}
            workflowId={activeWorkflowId}
            workflowNodes={nodes}
            storyboard={storyboard}
            characters={projectCharacters}
            onProjectMediaChange={refreshProjectMediaAssets}
            onProjectSessionChange={updateProjectSession}
            onBeforePackageExport={prepareProjectPackageExport}
            onBeforeProjectSwitch={saveBeforeProjectSwitch}
            switchingDisabled={isRunning || nodes.some((node) => node.data.status === "running")}
            projectSessionEpoch={projectSessionEpoch}
          />
          <button
            type="button"
            className="ff-toolbar-button ff-project-save-button"
            onClick={() => { void saveProjectNow().catch(() => {}); }}
            disabled={!projectSession || !projectSessionReady || projectSaving || isRunning
              || !registeredSaveHandlers.editor || !registeredSaveHandlers.compositor}
            title={projectSaveError || "Save workflow, storyboard, video editor, and compositor to the open project."}
            aria-describedby={projectSaveStatus ? "ff-project-save-status" : undefined}
          >
            {projectSaving ? "Saving…" : projectSaveError ? "Save failed" : "Save Project"}
          </button>
          {projectSaveStatus && (
            <span
              id="ff-project-save-status"
              className="ff-project-save-status"
              role={projectSaveError ? "alert" : "status"}
              title={projectSaveError || projectSaveStatus}
            >
              {projectSaveError || projectSaveStatus}
            </span>
          )}
        </div>
        <div className="ff-workflow-name">
          <nav className="ff-mode-tabs" aria-label="App workspace">
            <button type="button" disabled={isRunning} aria-pressed={activeView === "storyboard2"} onClick={() => openWorkspace("storyboard2")}>Storyboard</button>
            <button type="button" disabled={isRunning} aria-pressed={activeView === "workflow"} onClick={() => openWorkspace("workflow")}>Workflow</button>
            <button type="button" disabled={isRunning} aria-pressed={activeView === "editor"} onClick={() => openWorkspace("editor")}>Video editor</button>
            <button type="button" disabled={isRunning} aria-pressed={activeView === "compositor"} onClick={() => openWorkspace("compositor")}>Compositor</button>
            <button type="button" disabled={isRunning} aria-pressed={activeView === "visualize"} onClick={() => openWorkspace("visualize")}>Visualize</button>
          </nav>
          {activeView === "workflow" || activeView === "storyboard2" ? (
            <>
              <span className="ff-workflow-indicator" />
              <select
                className="ff-workflow-select"
                aria-label="Select workflow"
                value={activeWorkflowId}
                onChange={(event) => switchWorkflow(event.target.value)}
                disabled={isRunning || workflows.length === 0}
              >
                {workflows.filter((workflow) => (workflow.workspace === "storyboard2") === (activeView === "storyboard2")).map((workflow) => (
                  <option key={workflow.id} value={workflow.id}>{workflow.name}</option>
                ))}
              </select>
              <input
                className="ff-workflow-title"
                aria-label="Workflow name"
                value={workflowName}
                maxLength={80}
                onChange={(event) => setWorkflowName(event.target.value)}
                onBlur={() => setWorkflowName((name) => name.trim() || "Untitled workflow")}
              />
              <span
                className={`ff-save-status${storageStatus.startsWith("Unable to") ? " ff-save-status-error" : ""}`}
                title={storageError || storageStatus}
                aria-live="polite"
              >
                {storageStatus}
              </span>
            </>
            ) : activeView === "editor" ? (
              <span className="ff-editor-mode-status">Timeline editor · H.264 MOV / MP4 export</span>
            ) : activeView === "compositor" ? (
              <span className="ff-editor-mode-status">Compositor workspace</span>
            ) : activeView === "visualize" ? (
              <span className="ff-editor-mode-status">Visual planning canvas</span>
            ) : (
              <span className="ff-editor-mode-status">Storyboard workspace</span>
            )}
        </div>
        <div className="ff-toolbar-actions">
          <OllamaChat
            key={`chat:${workflowSessionKey}`}
            promptContext={ollamaPromptContext}
            storyboardContext={ollamaStoryboardContext}
            workflowContext={ollamaWorkflowContext}
            characters={projectCharacters}
            onApplyPrompt={applyOllamaPrompt}
            onApplyStoryboardShot={applyOllamaStoryboardShot}
            onEndPromptHelp={endPromptHelp}
            onClearStoryboard={activeView === "storyboard" ? clearStoryboard : undefined}
            onApplyStoryboard={(generatedStoryboard) => {
            if (activeView === "storyboard2") {
              window.alert("Ollama storyboard responses apply to the legacy storyboard, not this Storyboard workspace.");
              return false;
            }
            const shotCount = generatedStoryboard.scenes.reduce((count, scene) => count + scene.shots.length, 0);
            if (storyboard.scenes.length > 0
              && !window.confirm(`Replace all current scenes and shots with the ${shotCount}-shot Ollama storyboard?`)) {
              return false;
            }
            setStoryboard((current) => ({
              ...current,
              scenes: generatedStoryboard.scenes,
              styleBible: generatedStoryboard.styleBible,
            }));
            setActiveView("storyboard");
            return true;
            }}
          />
          <WorkspaceHelp activeView={activeView} />
          {process.env.NODE_ENV === "development" && (
            <button type="button" className="ff-toolbar-button" onClick={() => router.push("/setup")}>
              API keys
            </button>
          )}
          {activeView === "workflow" || activeView === "storyboard2" ? (
            <>
          <button className="ff-toolbar-button" onClick={createWorkflow} disabled={!storageReady || isRunning}>New</button>
          {activeView === "storyboard2" && <button className="ff-toolbar-button" onClick={resetStoryboard2}
            disabled={!storageReady || isRunning}>Start fresh</button>}
          <button className="ff-toolbar-button" onClick={deleteWorkflow} disabled={!storageReady || isRunning || workflows.filter((workflow) => (workflow.workspace === "storyboard2") === (activeView === "storyboard2")).length <= 1}>Delete</button>
          <button className="ff-toolbar-button" onClick={autoLayout} disabled={!storageReady || isRunning || nodes.length === 0} title="Arrange connected nodes and group workflows">Auto layout</button>
          <button className="ff-toolbar-button" onClick={clearCanvas} disabled={!storageReady || isRunning}>Clear</button>
          <button className="ff-toolbar-button" onClick={() => saveWorkflowLocally(true)} disabled={!storageReady}>Save</button>
          <button className="ff-toolbar-button" onClick={exportJSON} disabled={!storageReady}>Export</button>
          <label className="ff-toolbar-button ff-open">
            Import
            <input type="file" accept=".json,application/json" hidden disabled={!storageReady || isRunning} onChange={(event) => {
              void importWorkflow(event.target.files?.[0]);
              event.target.value = "";
            }} />
          </label>
          <button className="ff-toolbar-button" onClick={() => abort.current?.abort()} disabled={!isRunning}>Stop</button>
          <div className="ff-run-split" ref={runModeMenuRef}>
            <button
              className="ff-run"
              onClick={run}
              disabled={isRunning}
              title="Check for missing inputs and unsupported models before running"
            >
              {isRunning ? "Running workflow…" : "Run workflow"}
              {runMode === "low" && !isRunning && <span className="ff-run-low-label">Low</span>}
              <span aria-hidden="true">↗</span>
            </button>
            <button
              type="button"
              ref={runModeArrowRef}
              className="ff-run-mode-toggle"
              aria-label="Choose workflow run mode"
              aria-haspopup="menu"
              aria-expanded={runModeMenuOpen}
              aria-controls="ff-run-mode-menu"
              disabled={isRunning}
              onClick={toggleRunModeMenu}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  if (!runModeMenuOpen) toggleRunModeMenu();
                } else if (event.key === "Escape" && runModeMenuOpen) {
                  event.preventDefault();
                  setRunModeMenuOpen(false);
                }
              }}
            >
              <span aria-hidden="true">▾</span>
            </button>
            {runModeMenuOpen && (
              <div
                className="ff-run-mode-menu"
                id="ff-run-mode-menu"
                role="menu"
                aria-label="Workflow run mode"
                style={runModeMenuPosition}
                onKeyDown={handleRunModeMenuKeyDown}
              >
                {RUN_MODES.map((mode, index) => (
                  <button
                    key={mode}
                    ref={(element) => { runModeOptionRefs.current[index] = element; }}
                    type="button"
                    role="menuitemradio"
                    aria-checked={runMode === mode}
                    className="ff-run-mode-option"
                    onClick={() => {
                      changeRunMode(mode);
                      runModeArrowRef.current?.focus();
                    }}
                  >
                    <span className="ff-run-mode-option-heading">
                      <strong>{mode === "all" ? "Run all" : "Run at lowest settings"}</strong>
                      <span aria-hidden="true">{runMode === mode ? "✓" : ""}</span>
                    </span>
                    <small>{mode === "all"
                      ? "Run every node with its current settings."
                      : "Run every node at its cheapest setting. Your node settings are not changed. Full quality is a separate paid run."}</small>
                  </button>
                ))}
                <details className="ff-run-mode-changes">
                  <summary>Show changes</summary>
                  <ul>
                    {generationSettings.length
                      ? generationSettings.map((node) => <li key={node.id}>{node.description}</li>)
                      : <li>No generation nodes in this graph.</li>}
                  </ul>
                </details>
                <div className="ff-run-mode-estimates" aria-label="Estimated workflow costs">
                  <span>Run all: {formatRunCost(runModeEstimates.currentTotal, runModeEstimates.currentMissing)}</span>
                  <span>At lowest settings: {formatRunCost(runModeEstimates.lowTotal, runModeEstimates.lowMissing)}</span>
                </div>
              </div>
            )}
          </div>
          {lowRunSummary && (
            <div className="ff-low-run-summary" role="status">
              <span>{lowRunSummary}</span>
              <button type="button" aria-label="Dismiss low-settings run summary" onClick={() => setLowRunSummary("")}>×</button>
            </div>
          )}
            </>
          ) : activeView === "editor" ? (
            <span className="ff-toolbar-note">H.264 MOV and MP4 export rendered on the server</span>
          ) : null}
          <label className="ff-theme-control">
            <span>Theme</span>
            <select
              className="ff-theme-select"
              aria-label="UI color theme"
              value={uiTheme}
              onChange={(event) => {
                if (UI_THEMES.includes(event.target.value as UiTheme)) {
                  changeUiTheme(event.target.value as UiTheme);
                }
              }}
            >
              {UI_THEMES.map((theme) => (
                <option key={theme} value={theme}>{UI_THEME_LABELS[theme]}</option>
              ))}
            </select>
          </label>
          <label className="ff-theme-control">
            <span>Buttons</span>
            <select
              className="ff-theme-select"
              aria-label="Button color"
              value={uiButtonColor}
              onChange={(event) => {
                if (UI_BUTTON_COLORS.includes(event.target.value as UiButtonColor)) {
                  changeUiButtonColor(event.target.value as UiButtonColor);
                }
              }}
            >
              {UI_BUTTON_COLORS.map((color) => (
                <option key={color} value={color}>{UI_BUTTON_COLOR_LABELS[color]}</option>
              ))}
            </select>
          </label>
          {themeError && <span className="ff-theme-error" role="status">{themeError}</span>}
        </div>
      </header>

      {generationSaveError && (
        <div className="ff-generation-save-error" role="alert">
          <span>{generationSaveError}</span>
          <button type="button" onClick={() => setGenerationSaveError("")}>Dismiss</button>
        </div>
      )}
      <div className={`ff-workflow-workspace${activeView === "storyboard2" ? " ff-storyboard2-workspace" : ""}${activeView === "workflow" || activeView === "storyboard2" ? "" : " ff-workspace-hidden"}`}>
      <aside className="ff-library">
        {activeView === "workflow" && <nav className="ff-library-section" aria-label="Workflow sections">
          <button type="button" className="ff-toolbar-button" aria-pressed={workflowSection === "builder"}
            onClick={() => setWorkflowSection("builder")}>Workflow builder</button>
          <button type="button" className="ff-toolbar-button" aria-pressed={workflowSection === "commercials"}
            onClick={() => setWorkflowSection("commercials")}>Commercials</button>
        </nav>}
        {activeView === "workflow" && workflowSection === "commercials" ? <>
          <div className="ff-library-heading"><span className="ff-overline">COMMERCIALS</span>
            <h1>Advertising presets</h1>
            <p>Drag a preset onto the canvas, or click to add it. Generate and approve images before using them.</p>
          </div>
          <section className="ff-library-section">
            {(["product", "character", "location"] as const).map((kind) =>
              <button type="button" className="ff-node-card" key={kind} disabled={!storageReady || isRunning}
                onClick={() => addCommercialPreset(kind)}
                {...nodeDragProps(`__commercial-${kind}__`, kind === "character" ? "Characters" : kind === "product" ? "Product" : "Location")}>
                <span className="ff-card-copy"><strong>{kind === "character" ? "Characters" : kind === "product" ? "Product" : "Location"}</strong>
                  <span>{kind === "product" ? "Product photos and advertising shots" : "Main image and optional multi-view reference sheet"}</span>
                </span><span className="ff-card-add" aria-hidden="true">+</span>
              </button>)}
          </section>
          <div className="ff-library-footer">Connect approved character and location images to a product shot. Drag an approved image output to add a video node.</div>
        </> : <>
        <div className="ff-library-heading">
          <span className="ff-overline">WORKFLOW BUILDER</span>
          <h1>Build your flow</h1>
          <p>Drag a node onto the canvas, or click to add it.</p>
        </div>

        <section className="ff-library-section">
          <div className="ff-section-title">
            <span className="ff-section-icon" aria-hidden="true">✦</span>
            <h2>Image generation</h2>
          </div>
          {imageModelGroups.map((group) => (
            <div className="ff-model-group" key={group.provider}>
              <div className="ff-group-heading">
                <span className={group.access.includes("LATER") ? "ff-access ff-access-pending" : "ff-access"}>
                  {group.access}
                </span>
              </div>
              {group.types.map((type) => {
                const def = registry[type];
                return (
                  <button className="ff-node-card" key={type} onClick={() => addNode(type)} {...nodeDragProps(type)}>
                    <span className="ff-card-mark" aria-hidden="true">
                      {group.provider === "OpenAI" ? "O" : group.provider === "Google" ? "G" : "f"}
                    </span>
                    <span className="ff-card-copy">
                      <strong>{def.label}</strong>
                      <span>
                        {type === "openai/gpt-image"
                          ? "Usage billed through OPENAI_API_KEY"
                          : type === FLUX3_NODE_TYPE
                            ? "FLUX 3 text to image and image edit · Atlas Cloud"
                            : def.integration === "pending" ? "Available in UI · API setup later" : "Add image model node"}
                      </span>
                    </span>
                    <span className="ff-card-add" aria-hidden="true">+</span>
                  </button>
                );
              })}
            </div>
          ))}
        </section>

        <section className="ff-library-section">
          <div className="ff-section-title">
            <span className="ff-section-icon" aria-hidden="true">▶</span>
            <h2>Video generation</h2>
          </div>
          <div className="ff-model-group">
            <div className="ff-group-heading">
              <span className="ff-access">ATLAS CLOUD API · WAN 3.0, KLING, SEEDANCE, VEO & GEMINI OMNI FLASH</span>
            </div>
            {videoModelTypes.map((type) => {
              const def = registry[type];
              return (
                <button className="ff-node-card" key={type} onClick={() => addNode(type, true)} {...nodeDragProps(type)}>
                  <span className="ff-card-mark" aria-hidden="true">▶</span>
                  <span className="ff-card-copy">
                    <strong>{def.label}</strong>
                    <span>{type === FLUX3_VIDEO_NODE_TYPE
                      ? "FLUX 3 text, image, frames, keyframes, extend, and edit video · Atlas Cloud"
                      : type === MINIMAX_NODE_TYPE
                      ? "MiniMax H3, Fast, Max, and Max Turbo · text, image, and reference-to-video"
                      : type === WAN_NODE_TYPE
                      ? "Wan 3.0 and Wan 3.0 Prime · text, image, and reference-to-video"
                      : type === "video/seedance"
                        ? "Seedance 2.5 text and image-to-video connected"
                      : type === "video/kling"
                        ? "Kling models connected"
                        : type === "video/veo"
                          ? "Veo 3.1 text, image, and reference-to-video connected"
                          : "Gemini Omni Flash text, image, reference, and video-edit connected"}</span>
                  </span>
                  <span className="ff-card-add" aria-hidden="true">+</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="ff-library-section">
          <div className="ff-section-title"><span className="ff-section-icon" aria-hidden="true">♫</span><h2>Audio generation</h2></div>
          <div className="ff-model-group">
            <div className="ff-group-heading"><span className="ff-access">ATLAS CLOUD API</span></div>
            {Object.values(ATLAS_AUDIO_NODE_TYPES).map((type) => (
              <button className="ff-node-card" type="button" key={type}
                onClick={() => addNode(type)} {...nodeDragProps(type)}>
                <span className="ff-card-mark" aria-hidden="true">♫</span>
                <span className="ff-card-copy"><strong>{registry[type].label}</strong>
                  <span>{type === ATLAS_AUDIO_NODE_TYPES.music ? "Songs or instrumentals; two tracks" : type === ATLAS_AUDIO_NODE_TYPES.effects ? "Effects and ambience" : "Spoken audio from text"}</span>
                </span><span className="ff-card-add" aria-hidden="true">+</span>
              </button>
            ))}
          </div>
        </section>

        <section className="ff-library-section ff-utility-section">
          <div className="ff-section-title">
            <span className="ff-section-icon ff-section-icon-muted" aria-hidden="true">＋</span>
            <h2>Workflow nodes</h2>
          </div>
          {utilityGroups.map((group) => (
            <details className="ff-utility-group" key={group.title} open={group.title === "Inputs"}>
              <summary>{group.title}<span aria-hidden="true">⌄</span></summary>
              <div className="ff-utility-items">
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/script")} {...nodeDragProps("storyboard2/script", "Script upload")}>
                    <span>Script upload</span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/shot-breakdown")} {...nodeDragProps("storyboard2/shot-breakdown")}>
                    <span>Shot breakdown<small>Connect a script to plan shots and locations</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/character-review")} {...nodeDragProps("storyboard2/character-review")}>
                    <span>Character review<small>Connect both script outputs to review a cast</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/location-review")} {...nodeDragProps("storyboard2/location-review")}>
                    <span>Location review<small>Connect script and locations to review places</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/location-hero")} {...nodeDragProps("storyboard2/location-hero", "Location image")}>
                    <span>Location image<small>Connect an approved location review</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/location-sheet")} {...nodeDragProps("storyboard2/location-sheet", "Location reference sheet")}>
                    <span>Location reference sheet<small>Connect an approved location image</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/location-video")} {...nodeDragProps("storyboard2/location-video", "360 location video")}>
                    <span>360 location video<small>Connect an approved location sheet</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/storyboard-sheet")} {...nodeDragProps("storyboard2/storyboard-sheet", "Storyboard (legacy)")}>
                    <span>Storyboard (legacy)<small>For older workflows; use the first storyboard image to add the updated storyboard</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/hero")} {...nodeDragProps("storyboard2/hero")}>
                    <span>Hero image<small>Connect an approved character review</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/reference-sheet")} {...nodeDragProps("storyboard2/reference-sheet", "Character reference sheet")}>
                    <span>Character reference sheet<small>Connect an approved hero image</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {activeView === "storyboard2" && group.title === "Inputs" && (
                  <button className="ff-utility-node" onClick={() => addNode("storyboard2/turnaround-video")} {...nodeDragProps("storyboard2/turnaround-video")}>
                    <span>360 turnaround video<small>Connect an approved reference sheet</small></span><span aria-hidden="true">+</span>
                  </button>
                )}
                {group.title === "VFX" && (
                  <button className="ff-utility-node" onClick={() => addVfxRelightWorkflow()} {...nodeDragProps("__vfx-relight-workflow__", "Build VFX relighting workflow")}>
                    <span>Build VFX relighting workflow<small>Video → frame → lighting reference → refined video</small></span>
                    <span aria-hidden="true">+</span>
                  </button>
                )}
                {group.types.map((type) => (
                  <button className="ff-utility-node" key={type} onClick={() => addNode(type)} {...nodeDragProps(type)}>
                    <span>
                      {registry[type].label}
                      {type === "input/prompt" && <small>Optional local Ollama prompt help</small>}
                    </span>
                    <span aria-hidden="true">+</span>
                  </button>
                ))}
              </div>
            </details>
          ))}
        </section>

        <div className="ff-library-footer">
          {pendingIntegration
            ? "Some nodes are UI-only until API setup is complete."
            : "Drag nodes on the canvas to arrange your workflow."}
        </div>
        </>}
      </aside>

      <main className="ff-canvas" ref={groupCanvasRef}>
        <WorkflowRunContext.Provider value={{
          runNode,
          resumeAudio,
          clearAudioWarning,
          workflowId: activeWorkflowId,
          mediaEpoch: projectSessionEpoch,
          isRunning,
          lowSettingsNodeIds,
          openEditor: () => openWorkspace("editor"),
          openPromptChat,
          sendCharacterSheet,
          analyzeStoryboardScript: (nodeId, locationsOnly) => { void analyzeStoryboardScript(nodeId, locationsOnly); },
          generateLocationDescription,
          generateStoryboard2Shots,
          generateStoryboard2Hero,
          generateStoryboard2Shot,
          generateStoryboard2AllShots,
          generateStoryboard2SheetBoard,
          generateStoryboard2Sheet,
          generateStoryboard2TurnaroundVideo,
          loadStoryboard2Hero,
          saveStoryboardPanel: (file, width, height) => saveCharacterReferenceAsset(file,
            { ...createUnknownMediaAssetMetadata(), width, height }, "storyboard-panel"),
          loadStoryboard2Video,
          saveCommercialReference: async (file) => {
            const sessionKey = projectSessionRef.current?.sessionKey ?? "local";
            const workflowId = activeWorkflowIdRef.current;
            const metadata = await inspectMediaAssetMetadata(file);
            if ((projectSessionRef.current?.sessionKey ?? "local") !== sessionKey || activeWorkflowIdRef.current !== workflowId) {
              throw new Error("The project or workflow changed while loading the reference photo.");
            }
            return saveCharacterReferenceAsset(file, metadata, "commercial-reference");
          },
          generateCommercialImage,
          projectKey: projectSession?.sessionKey ?? "local",
          workflowKey: `${workflowSessionKey}:${activeWorkflowId}`,
          vertical: activeView === "storyboard2",
        }}>
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          onInit={(instance) => { groupFlowRef.current = instance; }}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          onNodesDelete={(deletedNodes) => {
            const deletedVideoModelIds = new Set(deletedNodes
              .filter((node) => [WAN_NODE_TYPE, MINIMAX_NODE_TYPE, FLUX3_NODE_TYPE, "video/seedance", "video/veo", VFX_VIDEO_REFINE_NODE_TYPE]
                .includes((node.data as { type?: string }).type ?? ""))
              .map((node) => node.id));
            for (const node of deletedNodes) {
              const data = node.data as { type?: string; params?: { file?: { id?: unknown } | null } };
              const documentId = data.type === WAN_NODE_TYPE && typeof data.params?.file?.id === "string"
                ? data.params.file.id
                : "";
              if (documentId) {
                void deleteWanDocument(documentId).catch((error: unknown) => {
                  console.error("Could not remove the saved Wan document.", error);
                });
              }
            }
            const deletedOmniIds = new Set(deletedNodes
              .filter((node) => (node.data as { type?: string }).type === "video/google-omni")
              .map((node) => node.id));
            const deletedKlingIds = new Set(deletedNodes
              .filter((node) => (node.data as { type?: string }).type === "video/kling")
              .map((node) => node.id));
            if (deletedVideoModelIds.size === 0 && deletedOmniIds.size === 0 && deletedKlingIds.size === 0) return;
            const autoInputIds = new Set(nodes.filter((node) => {
              const meta = node.data as { autoCreatedFor?: string; autoInputFor?: string; autoFrameFor?: string };
              const owner = meta.autoCreatedFor ?? meta.autoInputFor ?? meta.autoFrameFor;
              return owner && deletedVideoModelIds.has(owner);
            }).map((node) => node.id));
            const omniInputIds = new Set(nodes.filter((node) => {
              const meta = node.data as { omniAutoCreatedFor?: string; omniRole?: string };
              return meta.omniAutoCreatedFor && deletedOmniIds.has(meta.omniAutoCreatedFor)
                && Boolean(meta.omniRole);
            }).map((node) => node.id));
            for (const inputId of omniInputIds) autoInputIds.add(inputId);
            const klingInputIds = nodes.filter((node) => {
              const meta = node.data as { klingAutoCreatedFor?: string; klingRole?: string };
              return meta.klingAutoCreatedFor && deletedKlingIds.has(meta.klingAutoCreatedFor)
                && Boolean(meta.klingRole);
            }).map((node) => node.id);
            for (const inputId of klingInputIds) autoInputIds.add(inputId);
            setNodes((current) => current.filter((node) => !autoInputIds.has(node.id)));
            setEdges((current) => current.filter((edge) =>
              !autoInputIds.has(edge.source)
              && !autoInputIds.has(edge.target)
              && !deletedVideoModelIds.has(edge.source)
              && !deletedVideoModelIds.has(edge.target)
              && !deletedOmniIds.has(edge.source)
              && !deletedOmniIds.has(edge.target)
              && !deletedKlingIds.has(edge.source)
              && !deletedKlingIds.has(edge.target)
            ));
          }}
          onConnect={onConnect} onConnectEnd={connectionMenu.onConnectEnd} isValidConnection={isValidConnection}
          colorMode={uiTheme === "light" ? "light" : "dark"} fitView={fitInitialCanvas}
          minZoom={CANVAS_MIN_ZOOM} maxZoom={CANVAS_MAX_ZOOM} zoomOnScroll deleteKeyCode={["Backspace", "Delete"]}
        >
          <Background gap={28} size={1} />
          <CanvasGroups key={activeWorkflowId} groups={groups} setGroups={setGroups} canvasRef={groupCanvasRef} active={activeView === "workflow" || activeView === "storyboard2"} />
          <Controls />
          <MiniMap pannable zoomable />
          {nodes.length === 0 && groups.length === 0 && (
            <div className="ff-empty-state">
              <span className="ff-empty-icon" aria-hidden="true">✦</span>
              <strong>Your canvas is ready</strong>
              <span>Add an image model from the library to get started.</span>
            </div>
          )}
        </ReactFlow>
        {connectionMenu.menu && <ConnectionNodeMenu menu={connectionMenu.menu} options={connectionChoices}
          onChoose={addConnectedNode} onClose={connectionMenu.closeMenu} />}
        </WorkflowRunContext.Provider>
        {showValidation && validationIssues.length > 0 && (
          <section className="ff-validation-panel" aria-live="polite">
            <header>
              <strong>Workflow check</strong>
              <span>
                {validationIssues.filter((issue) => issue.severity === "error").length} errors
                {" · "}
                {validationIssues.filter((issue) => issue.severity === "warning").length} warnings
              </span>
              <button
                type="button"
                aria-label="Dismiss workflow check"
                onClick={() => setShowValidation(false)}
              >
                ×
              </button>
            </header>
            <ul>
              {validationIssues.map((issue, index) => (
                <li className={`ff-validation-${issue.severity}`} key={`${issue.nodeId ?? "workflow"}-${index}`}>
                  <span>{issue.nodeLabel ? `${issue.nodeLabel}: ` : ""}{issue.message}</span>
                  <strong>{issue.severity === "error" ? "Error" : "Warning"}</strong>
                </li>
              ))}
            </ul>
            {!validationIssues.some((issue) => issue.severity === "error") && (
              <p>Warnings won’t prevent the workflow from running.</p>
            )}
          </section>
        )}
      </main>
      </div>
      {activeView === "visualize" && <VisualizeCanvas graph={visualize} onChange={setVisualize}
        theme={uiTheme} ready={storageReady && projectSessionReady} status={storageStatus} error={storageError} />}
      <VideoEditor
        key={`video-editor:${projectSession?.sessionKey ?? "local"}`}
        assets={videoAssets}
        audioAssets={audioAssets}
        audioGenerationBusy={isRunning}
        onAudioGenerationBusyChange={onEditorAudioBusyChange}
        onProjectMediaChange={refreshProjectMediaAssets}
        onProjectSessionChange={updateProjectSession}
        onRegisterSaveHandler={registerEditorSaveHandler}
        projectSession={projectSession}
        projectSessionReady={projectSessionReady}
        projectSessionEpoch={projectSessionEpoch}
        hidden={activeView !== "editor"}
      />
      <Compositor
        key={`compositor:${projectSession?.sessionKey ?? "local"}`}
        hidden={activeView !== "compositor"}
        onSendFrameToWorkflow={addCompositorFrameToWorkflow}
        sharedMediaAssets={scopedMediaAssets}
        projectSession={projectSession}
        projectSessionReady={projectSessionReady}
        onProjectMediaChange={refreshProjectMediaAssets}
        onProjectSessionChange={updateProjectSession}
        onRegisterSaveHandler={registerCompositorSaveHandler}
      />
      <StoryboardTab key={`storyboard:${workflowSessionKey}`} storyboard={storyboard} characters={projectCharacters}
        onChange={setStoryboard} onCharactersChange={setProjectCharacters}
        onSaveCharacterReference={saveCharacterReferenceAsset}
        onSendFrame={addStoryboardFrameToWorkflow}
        onSaveTake={saveStoryboardGeneratedTake}
        onSaveTakeCopy={saveExistingStoryboardTakeCopy}
        onOpenWorkflow={(workflowId) => {
          if (workflowId !== activeWorkflowIdRef.current) {
            if (!workflowsRef.current.some((workflow) => workflow.id === workflowId)) {
              setStorageError("The workflow that generated this take is no longer available.");
              setStorageStatus("Unable to open source workflow");
              return;
            }
            switchWorkflow(workflowId);
            if (activeWorkflowIdRef.current !== workflowId) return;
          }
          setActiveView("workflow");
        }}
        videoCandidates={storyboardVideoCandidates}
        projectSession={projectSession}
        videoModelOptions={storyboardVideoModelOptions}
        firstLastFrameModelOptions={storyboardFirstLastFrameModelOptions}
        hidden={activeView !== "storyboard"}
        clearKey={storyboardClearKey}
        characterSheetReturnKey={characterSheetReturnKey}
        onCharacterReviewDirtyChange={onCharacterReviewDirtyChange}
        onCreateCharacterSheetWorkflow={createCharacterSheetWorkflow}
        onAddCharacterReferenceToWorkflow={addCharacterReferenceToWorkflow}
        saveError={storageStatus === "Unable to save workflow"
          || storageStatus === "Unable to save project workflows"
          || storageStatus === "Unable to create character sheet workflow" ? storageError : ""}
        autoSaveError={storageStatus === "Unable to save generated video locally" ? storageError : ""}
      />
      <ExampleDragPreview preview={exampleDrag.preview} />
    </div>
  );
}
