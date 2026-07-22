/**
 * @fileoverview AIOS Core Structural Shared Types Matrix
 * Combines specifications across all operational runtime modules (Phases 1-5).
 * Enforces rigid type boundary constraints, type branding, and structural immutability.
 * @version 1.0.0
 * @license Proprietary
 */

import { z } from 'zod';

// ============================================================================
// Branded Utility Primitive Generators (Prevents Cross-ID Mismatch Bugs)
// ============================================================================

declare const __brand: unique symbol;
export type Brand<T, K extends string> = T & { readonly [__brand]: K };

export type TaskId = Brand<string, 'TaskId'>;
export type WorkspaceId = Brand<string, 'WorkspaceId'>;
export type SessionId = Brand<string, 'SessionId'>;
export type ProviderId = Brand<string, 'ProviderId'>;
export type TabId = Brand<number, 'TabId'>;
export type ChatId = Brand<string, 'ChatId'>;
export type RequestId = Brand<string, 'RequestId'>;
export type SnapshotId = Brand<string, 'SnapshotId'>;
export type DeltaId = Brand<string, 'DeltaId'>;
export type CheckpointId = Brand<string, 'CheckpointId'>;

export function toTaskId(value: string): TaskId {
  return value as TaskId;
}

export function toWorkspaceId(value: string): WorkspaceId {
  return value as WorkspaceId;
}

export function toSessionId(value: string): SessionId {
  return value as SessionId;
}

export function toProviderId(value: string): ProviderId {
  return value as ProviderId;
}

export function toTabId(value: number): TabId {
  return value as TabId;
}

export function toRequestId(value: string): RequestId {
  return value as RequestId;
}

export function toSnapshotId(value: string): SnapshotId {
  return value as SnapshotId;
}

export function toDeltaId(value: string): DeltaId {
  return value as DeltaId;
}

// ============================================================================
// Task Framework Specifications
// ============================================================================

export type TaskStatus =
    | 'created'
    | 'planning'
    | 'waiting_for_tool'
    | 'executing_tool'
    | 'evaluating'
    | 'working'
    | 'complete'
    | 'failed'
    | 'stalled'
    | 'cancelled'
    | 'delivery_failed'
    | 'rotating';

export type TaskStepType = 'planning' | 'tool_request' | 'tool_result' | 'worker' | 'delivery' | 'attachment';

export interface TaskStep {
    readonly id: string;
    readonly type: TaskStepType;
    readonly timestamp: string;
    readonly data: Record<string, unknown>;
}

export interface Task {
    readonly id: TaskId;
    readonly prompt: string;
    readonly status: TaskStatus;
    readonly steps: readonly TaskStep[];
    readonly createdAt: string;
    readonly workspaceId: WorkspaceId;
    readonly tabId?: TabId;
    readonly updatedAt: string;
    readonly contextBundle?: ContextBundle;
    readonly plannerIterations: number;
    readonly toolExecutions: readonly ToolExecution[];
    readonly plannerSessionId?: SessionId;
    readonly workerSessionId?: SessionId;
    readonly finalAnswer?: string;
    readonly proposedPatches?: readonly ProposedPatch[];
    readonly completedAt?: string;
    readonly recoveryState?: RecoveryState;
    readonly checkpoint?: TaskCheckpoint;
    readonly lastCheckpointAt?: string;
    readonly retryCount: number;
    readonly maxRetries: number;
    readonly interrupted: boolean;
}

// ============================================================================
// Workspace Specifications
// ============================================================================

export type AgentMode = 'off' | 'manual' | 'assistant' | 'autonomous';
export type PermissionState = 'allowed' | 'ask' | 'denied';

export interface WorkspacePermissions {
    filesystem: PermissionState;
    terminal: PermissionState;
    git: PermissionState;
    writeFiles: PermissionState;
    browserAutomation: PermissionState;
    network: PermissionState;
    grep: PermissionState;
    importAnalysis: PermissionState;
    semanticSearch: PermissionState;
}

export interface ConnectedTab {
    readonly tabId: TabId;
    readonly providerId: ProviderId;
    agentMode: AgentMode;
    readonly detectedProvider?: string;
    readonly detectedVersion?: string;
    readonly lastHealthCheck?: string;
}

export interface Workspace {
    readonly id: WorkspaceId;
    readonly name: string;
    readonly projectPath: string;
    connectedTabs: ConnectedTab[];
    permissions: WorkspacePermissions;
    readonly createdAt: string;
    lastActiveAt: string;
    readonly providerPreferences?: ProviderPreferences;
    readonly defaultProvider?: ProviderId;
    readonly allowedProviders?: readonly ProviderId[];
}

// ============================================================================
// Session Orchestration Specifications
// ============================================================================

export type SessionRole = 'planner' | 'worker';
export type SessionStatus = 'idle' | 'busy' | 'degraded' | 'lost';

export interface TokenUsage {
    readonly input: number;
    readonly output: number;
    readonly total: number;
}

export interface SessionMetadata {
    readonly chatId?: ChatId;
    readonly conversationLength?: number;
    readonly lastPrompt?: string;
    readonly lastResponse?: string;
    readonly model?: string;
    readonly tokenUsage?: TokenUsage;
    readonly switchedFrom?: ProviderId;
    readonly switchedAt?: string;
}

export interface ReasoningSession {
    readonly id: SessionId;
    readonly role: SessionRole;
    tabId: TabId;
    providerId: ProviderId;
    status: SessionStatus;
    readonly createdAt: string;
    lastActiveAt: string;
    metadata?: SessionMetadata;
}

export interface SessionRequest {
    readonly role: SessionRole;
    readonly preferredProviderId?: ProviderId;
    readonly workspaceId: WorkspaceId;
}

export interface SessionAssignment {
    readonly session: ReasoningSession;
    readonly chatHandle: ChatHandle;
}

// ============================================================================
// Context Communication Components
// ============================================================================

export interface ChatHandle {
    readonly tabId: TabId;
    readonly chatId: ChatId;
    readonly providerId: ProviderId;
}

export type ResponseStatus = 'complete' | 'uncertain' | 'error';

export interface Response {
    readonly text: string;
    readonly attachments: readonly string[];
    readonly status: ResponseStatus;
}

export interface AdapterManifest {
    readonly providerId: ProviderId;
    readonly version: string;
    readonly supportedCapabilities: readonly string[];
    readonly unsupportedCapabilities: readonly string[];
}

// ============================================================================
// Provider Capabilities Specifications
// ============================================================================

export interface ProviderCapabilities {
    readonly chat: boolean;
    readonly fileAttachment: boolean;
    readonly stopGeneration: boolean;
    readonly rotate: boolean;
    readonly streamResponse: boolean;
    readonly contextWindow: number;
    readonly maxTokens: number;
    readonly supportsSystemPrompt: boolean;
    readonly supportsTemperature: boolean;
    readonly supportsTopP: boolean;
    readonly supportedFileTypes: readonly string[];
    readonly maxFileSize: number;
    readonly maxFilesPerRequest: number;
    readonly semanticSearch: boolean;
    readonly importAnalysis: boolean;
    readonly gitIntegration: boolean;
    readonly codeHighlighting: boolean;
    readonly markdownSupport: boolean;
}

export interface ProviderDefinition {
    readonly id: ProviderId;
    readonly name: string;
    readonly displayName: string;
    readonly version: string;
    readonly capabilities: ProviderCapabilities;
    readonly supportedDomains: readonly string[];
    readonly defaultModel?: string;
    readonly description?: string;
    readonly icon?: string;
    readonly color?: string;
}

export interface ProviderPreferences {
    readonly defaultProvider: ProviderId;
    readonly plannerProvider?: ProviderId;
    readonly workerProvider?: ProviderId;
    readonly fallbackProviders: readonly ProviderId[];
    readonly autoDetectProvider: boolean;
    readonly preferredModels: Readonly<Record<string, string>>;
}

export interface ProviderHealth {
    readonly providerId: ProviderId;
    readonly status: 'healthy' | 'degraded' | 'unhealthy';
    readonly lastCheck: string;
    readonly responseTime: number;
    readonly errorRate: number;
    readonly uptime: number;
    readonly issues: readonly string[];
}

export interface ProviderRegistration {
    readonly provider: ProviderDefinition;
    readonly adapter: BrowserAdapter;
    readonly status: 'registered' | 'active' | 'disabled';
    readonly registeredAt: string;
    readonly lastUsed: string;
}

export interface ProviderAssignment {
    readonly taskId: TaskId;
    readonly role: SessionRole;
    readonly providerId: ProviderId;
    readonly assignedAt: string;
    readonly reason: string;
}

// ============================================================================
// Execution Intelligence Framework
// ============================================================================

export type PlannerDecisionStatus = 'ready_for_worker' | 'needs_tools' | 'blocked' | 'stalled' | 'complete';
export type WorkerResultStatus = 'success' | 'partial' | 'failed';

export interface PlannerRequest {
    readonly taskId: TaskId;
    readonly userPrompt: string;
    readonly workspaceId: WorkspaceId;
    readonly context?: ContextBundle;
    readonly iteration: number;
    readonly maxIterations: number;
}

export interface PlannerDecision {
    readonly status: PlannerDecisionStatus;
    readonly toolRequests?: readonly ToolRequest[];
    readonly contextBundle?: ContextBundle;
    readonly reasoning?: string;
    readonly nextAction?: string;
    readonly confidence?: number;
}

export interface PlannerSession {
    readonly sessionId: SessionId;
    readonly taskId: TaskId;
    readonly decisions: readonly PlannerDecision[];
    readonly currentIteration: number;
    readonly status: 'planning' | 'waiting_for_tools' | 'ready' | 'failed';
}

export interface WorkerRequest {
    readonly taskId: TaskId;
    readonly contextBundle: ContextBundle;
    readonly workspaceId: WorkspaceId;
    readonly userPrompt: string;
}

export interface ProposedPatch {
    readonly file: string;
    readonly originalContent: string;
    readonly proposedContent: string;
    readonly description: string;
    readonly lines?: readonly [number, number];
}

export interface WorkerResult {
    readonly status: WorkerResultStatus;
    readonly answer: string;
    readonly proposedPatches?: readonly ProposedPatch[];
    readonly groundedIn: readonly string[];
    readonly confidence?: number;
    readonly reasoning?: string;
}

// ============================================================================
// Subsystem Tool Interceptors
// ============================================================================

export type ToolExecutionStatus = 'pending' | 'executing' | 'complete' | 'failed' | 'denied';

export interface ToolDefinition {
    readonly name: string;
    readonly paramsSchema: Record<string, unknown>;
    readonly requiredPermission: keyof WorkspacePermissions;
    readonly handler: (params: unknown, workspaceId: WorkspaceId) => Promise<ToolResult>;
}

export interface ToolRequest {
    readonly id: string;
    readonly tool: string;
    readonly params: unknown;
    readonly taskId: TaskId;
    readonly workspaceId: WorkspaceId;
    readonly timestamp: string;
}

export interface ToolResult {
    readonly id: string;
    readonly requestId: string;
    readonly status: 'success' | 'error' | 'denied';
    readonly data?: unknown;
    readonly error?: string;
    readonly duration?: number;
    readonly timestamp: string;
}

export interface ToolExecution {
    readonly id: string;
    readonly toolRequest: ToolRequest;
    readonly result: ToolResult | null;
    readonly status: ToolExecutionStatus;
    readonly startedAt: string;
    readonly completedAt?: string;
}

// ============================================================================
// Semantic Context Indexing Structures
// ============================================================================

export interface FileBlameInfo {
    readonly author: string;
    readonly lastModified: string;
    readonly commit: string;
}

export interface FileMatch {
    readonly path: string;
    readonly score: number;
    readonly reason: string;
    readonly lines?: readonly string[];
    readonly imports?: readonly string[];
    readonly blameInfo?: FileBlameInfo;
}

export interface SemanticSearchRequest {
    readonly query: string;
    readonly maxFiles?: number;
    readonly includeImports?: boolean;
    readonly includeBlame?: boolean;
    readonly projectPath: string;
}

export interface SemanticSearchResult {
    readonly matches: readonly FileMatch[];
    readonly totalScanned: number;
    readonly duration: number;
    readonly query: string;
}

export interface ContextBundle {
    readonly taskId: TaskId;
    readonly files: readonly FileMatch[];
    readonly toolOutputs: readonly ToolResult[];
    readonly notes: string;
    readonly gatheredAt: string;
    readonly workspaceId: WorkspaceId;
}

// ============================================================================
// Resiliency & Active Recovery Components
// ============================================================================

export interface TaskCheckpoint {
    readonly taskId: TaskId;
    readonly status: TaskStatus;
    readonly contextBundle?: ContextBundle;
    readonly plannerIterations: number;
    readonly toolExecutions: readonly ToolExecution[];
    readonly steps: readonly TaskStep[];
    readonly timestamp: string;
    readonly metadata: {
        readonly sessionIds?: readonly string[];
        readonly currentStepIndex: number;
        readonly totalSteps: number;
    };
}

export interface RecoveryState {
    readonly id: string;
    readonly taskId: TaskId;
    readonly checkpoint: TaskCheckpoint | null;
    readonly status: 'pending' | 'recovering' | 'recovered' | 'failed';
    readonly attempts: number;
    readonly maxAttempts: number;
    readonly lastAttemptAt: string;
    readonly recoveryLog: readonly string[];
}

export interface RecoveryPlan {
    readonly taskId: TaskId;
    readonly checkpoint: TaskCheckpoint | null;
    readonly action: 'resume' | 'retry' | 'abandon' | 'manual_review';
    readonly reason: string;
    readonly requiresUserInput?: boolean;
}

/** Strips readonly modifiers for internal runtime mutation paths. */
export type Mutable<T> = {
    -readonly [P in keyof T]: T[P] extends ReadonlyArray<infer U> ? U[] : T[P];
};

export type MutableTask = Mutable<Task>;
export type MutablePlannerSession = Mutable<PlannerSession>;
export type MutableRecoveryState = Mutable<RecoveryState>;

// ============================================================================
// Health Engine Targets
// ============================================================================

export interface HealthCheckItem {
    readonly name: string;
    readonly status: 'pass' | 'warn' | 'fail';
    readonly message?: string;
    readonly duration?: number;
}

export interface HealthCheck {
    readonly id: string;
    readonly target: 'runtime' | 'extension' | 'adapter' | 'session' | 'tool_engine';
    readonly targetId?: string;
    readonly timestamp: string;
    readonly status: 'healthy' | 'degraded' | 'unhealthy';
    readonly checks: readonly HealthCheckItem[];
    readonly summary?: string;
}

export interface HealthStatus {
    readonly overall: 'healthy' | 'degraded' | 'unhealthy';
    readonly components: {
        readonly runtime: readonly HealthCheckItem[];
        readonly storage: readonly HealthCheckItem[];
        readonly transport: readonly HealthCheckItem[];
        readonly sessions: readonly HealthCheckItem[];
        readonly tools: readonly HealthCheckItem[];
    };
    readonly lastCheck: string;
}

// ============================================================================
// DOM Strategy & Adapter Analytics Structures
// ============================================================================

export interface ElementStrategy {
    readonly name: string;
    readonly priority: number;
    readonly find: () => Element | null;
}

export interface ElementStrategyResult {
    readonly element: Element | null;
    readonly strategyUsed: string;
    readonly found: boolean;
    readonly time: number;
}

export interface AdapterHealth {
    readonly status: 'healthy' | 'degraded' | 'unhealthy';
    readonly providerId: ProviderId;
    readonly version: string;
    readonly lastCheck: string;
    readonly elements: {
        readonly messageInput: boolean;
        readonly sendButton: boolean;
        readonly responseContainer: boolean;
        readonly fileInput: boolean;
    };
    readonly issues: readonly string[];
    readonly strategies: Readonly<
        Record<string, { readonly tried: readonly string[]; readonly successful: string | null }>
    >;
}

// ============================================================================
// Database & State Persister Snapshots
// ============================================================================

export interface StateSnapshot {
    readonly id: SnapshotId;
    readonly timestamp: string;
    readonly type: 'full' | 'incremental';
    readonly data: {
        readonly tasks: readonly Task[];
        readonly workspaces: readonly Workspace[];
        readonly sessions: readonly ReasoningSession[];
        readonly activeTaskId: TaskId | null;
        readonly activeWorkspaceId: WorkspaceId | null;
    };
    readonly version: string;
}

export interface StateDelta {
    readonly id: DeltaId;
    readonly timestamp: string;
    readonly changes: readonly {
        readonly type: 'create' | 'update' | 'delete';
        readonly entityType: 'task' | 'workspace' | 'session';
        readonly entityId: string;
        readonly data: unknown;
    }[];
}

// ============================================================================
// Unified Infrastructure Core Interfaces
// ============================================================================

export interface BrowserAdapter {
    detect(): Promise<{ supported: boolean; providerId: ProviderId; version: string }>;
    newChat(): Promise<ChatHandle>;
    sendPrompt(chatHandle: ChatHandle, text: string): Promise<void>;
    attachFiles(chatHandle: ChatHandle, files: readonly string[]): Promise<void>;
    waitUntilFinished(chatHandle: ChatHandle): Promise<Response>;
    readResponse(chatHandle: ChatHandle): Promise<Response>;
    stopGeneration(chatHandle: ChatHandle): Promise<void>;
    rotate(chatHandle: ChatHandle): Promise<ChatHandle>;
    healthCheck(): Promise<{ ok: boolean; reason?: string }>;
    getManifest(): AdapterManifest;
    getHealth(): AdapterHealth;
    on(event: string, listener: (...args: any[]) => void): void;
    emit(event: string, data: unknown): void;
}

export interface StorageAdapter {
    saveTask(task: Task): Promise<void>;
    getTask(taskId: TaskId): Promise<Task | null>;
    updateTaskStatus(taskId: TaskId, status: TaskStatus): Promise<void>;
    listTasks(workspaceId?: WorkspaceId): Promise<readonly Task[]>;
    saveWorkspace(workspace: Workspace): Promise<void>;
    getWorkspace(workspaceId: WorkspaceId): Promise<Workspace | null>;
    listWorkspaces(): Promise<readonly Workspace[]>;
    updateWorkspaceLastActive(workspaceId: WorkspaceId): Promise<void>;
    saveSession(session: ReasoningSession): Promise<void>;
    getSession(sessionId: SessionId): Promise<ReasoningSession | null>;
    updateSessionStatus(sessionId: SessionId, status: SessionStatus): Promise<void>;
    deleteSession(sessionId: SessionId): Promise<void>;
    listSessions(): Promise<readonly ReasoningSession[]>;
    saveCheckpoint(taskId: TaskId, checkpoint: TaskCheckpoint): Promise<void>;
    getCheckpoint(taskId: TaskId): Promise<TaskCheckpoint | null>;
    saveRecoveryState(state: RecoveryState): Promise<void>;
    getRecoveryState(taskId: TaskId): Promise<RecoveryState | null>;
    saveSnapshot(snapshot: StateSnapshot): Promise<void>;
    getSnapshot(snapshotId: SnapshotId): Promise<StateSnapshot | null>;
    listSnapshots(limit?: number): Promise<readonly StateSnapshot[]>;
    saveDelta(delta: StateDelta): Promise<void>;
    listDeltas(since: string, limit?: number): Promise<readonly StateDelta[]>;
    saveHealthCheck(healthCheck: HealthCheck): Promise<void>;
    verifyIntegrity(): Promise<void>;
}

// ============================================================================
// Runtime Unified Message Protocol Mapping
// ============================================================================

export type RuntimeMessageType =
    | 'get_state'
    | 'create_workspace'
    | 'ping'
    | 'pong'
    | 'response'
    | 'error'
    | 'create_task'
    | 'get_task_status'
    | 'cancel_task'
    | 'connect_tab'
    | 'disconnect_tab'
    | 'set_agent_mode'
    | 'get_workspace'
    | 'switch_workspace'
    | 'get_permissions'
    | 'set_permission'
    | 'relay_to_adapter'
    | 'adapter_result'
    | 'tool_request'
    | 'tool_result'
    | 'attach_files'
    | 'semantic_search'
    | 'get_file_matches'
    | 'approve_tool'
    | 'deny_tool'
    | 'request_session'
    | 'release_session'
    | 'get_session_status'
    | 'planner_decision'
    | 'worker_result'
    | 'rotate_chat'
    | 'agent_mode_changed'
    | 'session_health_check'
    | 'list_providers'
    | 'get_provider'
    | 'set_provider_preference'
    | 'provider_detected'
    | 'provider_health_check'
    | 'switch_provider'
    | 'provider_status'
    | 'load_workspace'
    | 'refresh_workspace'
    | 'get_workspace_snapshot'
    | 'get_context_package'
    | 'invalidate_workspace_intel'
    | 'plan_investigation'
    | 'select_strategy'
    | 'get_strategy_metrics'
    | 'create_reasoning_session'
    | 'get_reasoning_session'
    | 'pause_reasoning_session'
    | 'resume_reasoning_session'
    | 'get_reasoning_metrics'
    | 'list_reasoning_sessions';

export interface RuntimeMessage {
    readonly type: RuntimeMessageType;
    readonly payload: unknown;
    readonly requestId?: RequestId;
}

// ============================================================================
// Immutable Contract Payload Primitives
// ============================================================================

export interface CreateTaskRequest {
    readonly prompt: string;
    readonly workspaceId: WorkspaceId;
    readonly tabId: TabId;
}

export interface ConnectTabRequest {
    readonly tabId: TabId;
    readonly providerId: ProviderId;
}

// ============================================================================
// Zod Runtime Type Guards & Validation Verification Schemas
// ============================================================================

export const TaskIdSchema = z.string().min(1).transform(val => val as TaskId);
export const WorkspaceIdSchema = z.string().min(1).transform(val => val as WorkspaceId);
export const SessionIdSchema = z.string().min(1).transform(val => val as SessionId);
export const ProviderIdSchema = z.string().min(1).transform(val => val as ProviderId);
export const TabIdSchema = z.number().int().positive().transform(val => val as TabId);

export const RuntimeMessageSchema = z.object({
    type: z.string() as unknown as z.ZodType<RuntimeMessageType>,
    payload: z.unknown(),
    requestId: z.string().optional().transform(val => val as RequestId | undefined)
});

export const CreateTaskRequestSchema = z.object({
    prompt: z.string().min(1),
    workspaceId: z.string().min(1).transform(val => val as WorkspaceId),
    tabId: z.number().int().positive().transform(val => val as TabId)
});