/**
 * @fileoverview AIOS Task Engine Orchestration Kernel
 * Coordinates iterative planning matrices, dispatches secure tool runs, 
 * allocates worker nodes, and routes responses to browser targets.
 * @version 1.0.0
 */

import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import type {
    Task,
    TaskStatus,
    TaskStep,
    ToolRequest,
    ContextBundle,
    ReasoningSession,
    PlannerRequest,
    PlannerDecision,
    WorkerRequest,
    WorkerResult,
} from '../../shared/types.js';
import {
    toTaskId,
    toWorkspaceId,
    toProviderId,
    toTabId,
} from '../../shared/types.js';
import { ToolEngine } from '../tool-engine/tool-engine.js';
import { SQLiteStorage } from '../storage/sqlite.js';
import { SessionManager } from '../session-manager/session-manager.js';
import { ProviderRegistry } from '../provider-registry/provider-registry.js';
import { Planner } from '../planner/planner.js';
import { Worker } from '../worker/worker.js';

const MAX_PLANNER_ITERATIONS = 6;

export class TaskEngine extends EventEmitter {
    private readonly storage: SQLiteStorage;
    private readonly providerRegistry: ProviderRegistry;
    private readonly toolEngine: ToolEngine;
    public readonly sessionManager: SessionManager;
    private readonly tasks: Map<string, Task> = new Map(); // still store string key, but use toTaskId when needed
    private activeTaskId: string | null = null;

    constructor(storage: SQLiteStorage, providerRegistry: ProviderRegistry) {
        super();
        this.storage = storage;
        this.providerRegistry = providerRegistry;
        this.toolEngine = new ToolEngine();
        this.toolEngine.setStorageDriver(storage);
        this.sessionManager = new SessionManager(storage, providerRegistry);

        this.setupToolEngineEvents();
        this.setupSessionManagerEvents();
    }

    private setupToolEngineEvents(): void {
        this.toolEngine.on('permission_required', (data) => this.emit('permission_required', data));
        this.toolEngine.on('execution_complete', (exec) => this.handleToolResult({ execution: exec, taskId: exec.toolRequest?.taskId }));
        this.toolEngine.on('execution_failed', (exec) => this.handleToolResult({ execution: exec, taskId: exec.toolRequest?.taskId }));
        this.toolEngine.on('execution_denied', (exec) => this.handleToolResult({ execution: exec, taskId: exec.toolRequest?.taskId }));
    }

    private setupSessionManagerEvents(): void {
        this.sessionManager.on('session_acquired', (session) => this.emit('session_acquired', session));

        this.sessionManager.on('session_degraded', ({ sessionId, reason }) => {
            this.emit('session_degraded', { sessionId, reason });
            this.handleDegradedSession(sessionId).catch(err => console.error('[TaskEngine] Degradation failure:', err));
        });

        this.sessionManager.on('session_lost', ({ sessionId, reason }) => {
            this.emit('session_lost', { sessionId, reason });
            this.handleLostSession(sessionId).catch(err => console.error('[TaskEngine] Recovery failure:', err));
        });
    }

    // ============================================================================
    // Task Lifecycle Subroutines
    // ============================================================================

    public async createTask(prompt: string, workspaceId: string, tabId: number): Promise<Task> {
        const taskId = randomUUID();
        const now = new Date().toISOString();

        const workspace = await this.storage.getWorkspace(toWorkspaceId(workspaceId));
        if (!workspace) {
            throw new ReferenceError(`Workspace allocation constraint error: Target "${workspaceId}" missing.`);
        }

        const connectedTab = workspace.connectedTabs.find(t => t.tabId === tabId);
        if (!connectedTab) {
            throw new Error(`Routing Exception: Tab browser frame [${tabId}] is disconnected from workspace contexts.`);
        }

        const task: Task = {
            id: toTaskId(taskId),
            prompt,
            status: 'created',
            steps: [],
            createdAt: now,
            updatedAt: now,
            workspaceId: toWorkspaceId(workspaceId),
            tabId: toTabId(tabId),
            plannerIterations: 0,
            toolExecutions: [],
            retryCount: 0,
            maxRetries: 3,
            interrupted: false,
        };

        await this.storage.saveTask(task);
        this.tasks.set(taskId, task);
        this.activeTaskId = taskId;

        this.emit('task_created', task);
        await this.startTask(taskId);

        return task;
    }

    public async startTask(taskId: string): Promise<void> {
        let task = await this.getTask(taskId);
        if (!task) throw new ReferenceError(`Task engine error: Missing tracking profile for "${taskId}".`);

        if (task.status !== 'created' && task.status !== 'stalled') return;

        await this.updateTaskStatus(taskId, 'planning');
        await this.addStep(taskId, 'planning', { action: 'starting_planning' });

        const session = await this.sessionManager.requestSession({
            role: 'planner',
            workspaceId: task.workspaceId,
        });

        if (!session) {
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: 'Orchestrator pool saturation: No reasoning sessions available.' });
            return;
        }

        task = { ...task, plannerSessionId: session.id };
        await this.storage.saveTask(task);
        this.tasks.set(taskId, task);

        await this.runPlanner(taskId, session);
    }

    // ============================================================================
    // Iterative Planning Phase Matrix
    // ============================================================================

    private async runPlanner(taskId: string, session: ReasoningSession): Promise<void> {
        const task = await this.getTask(taskId);
        if (!task) return;

        if (task.plannerIterations >= MAX_PLANNER_ITERATIONS) {
            await this.updateTaskStatus(taskId, 'stalled');
            this.emit('task_stalled', { taskId, reason: `Max iterative planning sequences reached (${MAX_PLANNER_ITERATIONS}).` });
            return;
        }

        const adapter = await this.providerRegistry.getAdapterForProvider(session.providerId);
        if (!adapter) {
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: `Adapter initialization dropped for target provider configuration: ${session.providerId}` });
            return;
        }

        const chatHandle = await adapter.newChat();
        const planner = new Planner({
            session,
            chatHandle,
            sendPrompt: adapter.sendPrompt.bind(adapter),
            readResponse: adapter.readResponse.bind(adapter),
            waitUntilFinished: adapter.waitUntilFinished.bind(adapter),
            attachFiles: adapter.attachFiles.bind(adapter),
        });

        const plannerRequest: PlannerRequest = {
            taskId: task.id,
            userPrompt: task.prompt,
            workspaceId: task.workspaceId,
            context: task.contextBundle,
            iteration: task.plannerIterations,
            maxIterations: MAX_PLANNER_ITERATIONS,
        };

        try {
            const decision = await planner.plan(plannerRequest);
            await this.handlePlannerDecision({ taskId, decision, session });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unknown exception running system planner modules.';
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: msg });
        }
    }

    private async handlePlannerDecision(data: { taskId: string; decision: PlannerDecision; session: ReasoningSession }): Promise<void> {
        const { taskId, decision, session } = data;
        const task = await this.getTask(taskId);
        if (!task) return;

        await this.addStep(taskId, 'planning', {
            status: decision.status,
            reasoning: decision.reasoning,
            confidence: decision.confidence,
            iteration: task.plannerIterations,
        });

        switch (decision.status) {
            case 'ready_for_worker':
                await this.moveToWorker(taskId, decision.contextBundle || task.contextBundle);
                break;

            case 'needs_tools':
                if (decision.toolRequests && decision.toolRequests.length > 0) {
                    await this.executeTools(taskId, [...decision.toolRequests]);
                } else {
                    await this.runSemanticSearch(taskId);
                }
                break;

            case 'stalled':
                await this.updateTaskStatus(taskId, 'stalled');
                this.emit('task_stalled', { taskId, reason: decision.reasoning || 'Planning path reporting stalled.' });
                break;

            case 'blocked':
                await this.updateTaskStatus(taskId, 'failed');
                this.emit('task_failed', { taskId, reason: decision.reasoning || 'System execution vector blocked.' });
                break;

            case 'complete':
                if (decision.contextBundle) {
                    await this.deliverAnswer(taskId, decision.contextBundle);
                }
                break;
        }

        if (['ready_for_worker', 'stalled', 'blocked', 'complete'].includes(decision.status)) {
            await this.sessionManager.releaseSession(session.id);
        }
    }

    // ============================================================================
    // Tool Isolation Sandbox Core Drivers
    // ============================================================================

    private async executeTools(taskId: string, toolRequests: ToolRequest[]): Promise<void> {
        const task = await this.getTask(taskId);
        if (!task) return;

        const workspace = await this.storage.getWorkspace(task.workspaceId);
        if (!workspace) return;

        await this.updateTaskStatus(taskId, 'waiting_for_tool');

        for (const toolRequest of toolRequests) {
            try {
                await this.addStep(taskId, 'tool_request', { tool: toolRequest.tool, params: toolRequest.params });

                const result = await this.toolEngine.execute(toolRequest, task.workspaceId, workspace.permissions);
                await this.handleToolResult({
                    execution: {
                        id: randomUUID(),
                        toolRequest,
                        result,
                        status: result.status === 'success' ? 'complete' : 'failed',
                        startedAt: new Date().toISOString(),
                        completedAt: new Date().toISOString(),
                    },
                    taskId,
                });
            } catch (err) {
                // Safe Catch: Handles errors so one faulty tool step won't break the whole loop
                console.error(`[TaskEngine] Isolated tool execution exception for task ${taskId}:`, err);
                await this.handleToolResult({
                    execution: {
                        id: randomUUID(),
                        toolRequest,
                        result: { status: 'error', error: err instanceof Error ? err.message : 'Unknown tool crash.' },
                        status: 'failed',
                        startedAt: new Date().toISOString(),
                        completedAt: new Date().toISOString(),
                    },
                    taskId,
                });
            }
        }
    }

    private async runSemanticSearch(taskId: string): Promise<void> {
        const task = await this.getTask(taskId);
        if (!task) return;

        const workspace = await this.storage.getWorkspace(task.workspaceId);
        if (!workspace) return;

        const toolRequest: ToolRequest = {
            id: randomUUID(),
            tool: 'semantic.search',
            params: { query: task.prompt, maxFiles: 10 },
            taskId: task.id,
            workspaceId: task.workspaceId,
            timestamp: new Date().toISOString(),
        };

        try {
            const result = await this.toolEngine.execute(toolRequest, task.workspaceId, workspace.permissions);
            await this.handleToolResult({
                execution: {
                    id: randomUUID(),
                    toolRequest,
                    result,
                    status: result.status === 'success' ? 'complete' : 'failed',
                    startedAt: new Date().toISOString(),
                    completedAt: new Date().toISOString(),
                },
                taskId,
            });
        } catch (err) {
            console.error(`[TaskEngine] Index lookup failure on semantic sweeps for task ${taskId}:`, err);
        }
    }

    private async handleToolResult(data: { execution: any; taskId: string }): Promise<void> {
        const { execution, taskId } = data;
        let task = await this.getTask(taskId);
        if (!task) return;

        const result = execution.result;

        await this.addStep(taskId, 'tool_result', {
            tool: execution.toolRequest?.tool || 'unknown',
            status: result.status,
            data: result.data,
            error: result.error,
        });

        if (!task.toolExecutions.some(e => e.id === execution.id)) {
            task = {
                ...task,
                toolExecutions: [...task.toolExecutions, execution],
            };
            await this.storage.saveTask(task);
            this.tasks.set(taskId, task);
        }

        // Dynamic recovery phase step recalculation routines
        if (result.status === 'success' && result.data?.matches) {
            const contextBundle: ContextBundle = {
                taskId: task.id,
                files: result.data.matches || [],
                toolOutputs: [result],
                notes: `Found ${result.data.matches?.length || 0} relevant files`,
                gatheredAt: new Date().toISOString(),
                workspaceId: task.workspaceId,
            };

            task = {
                ...task,
                contextBundle,
                plannerIterations: task.plannerIterations + 1,
            };
            await this.storage.saveTask(task);
            this.tasks.set(taskId, task);

            await this.reengagePlannerSession(task);
        } else if (result.status === 'error' || result.status === 'denied') {
            if (task.plannerIterations < MAX_PLANNER_ITERATIONS) {
                task = {
                    ...task,
                    plannerIterations: task.plannerIterations + 1,
                };
                await this.storage.saveTask(task);
                this.tasks.set(taskId, task);
                await this.reengagePlannerSession(task);
            } else {
                await this.updateTaskStatus(taskId, 'stalled');
                this.emit('task_stalled', { taskId, reason: `Tool execution fallback ceiling reached. Error: ${result.error}` });
            }
        }
    }

    private async reengagePlannerSession(task: Task): Promise<void> {
        if (task.plannerSessionId) {
            const existingSession = await this.sessionManager.getSessionStatus(task.plannerSessionId);
            if (existingSession && existingSession.status !== 'lost' && existingSession.status !== 'degraded') {
                await this.runPlanner(task.id, existingSession);
                return;
            }
        }

        const freshSession = await this.sessionManager.requestSession({ role: 'planner', workspaceId: task.workspaceId });
        if (freshSession) {
            const updatedTask = { ...task, plannerSessionId: freshSession.id };
            await this.storage.saveTask(updatedTask);
            this.tasks.set(task.id, updatedTask);
            await this.runPlanner(task.id, freshSession);
        } else {
            await this.updateTaskStatus(task.id, 'failed');
            this.emit('task_failed', { taskId: task.id, reason: 'Failed to negotiate recovery reasoning session.' });
        }
    }

    // ============================================================================
    // Distributed Action Workers Channel
    // ============================================================================

    private async moveToWorker(taskId: string, contextBundle?: ContextBundle): Promise<void> {
        let task = await this.getTask(taskId);
        if (!task) return;

        const activeContext = contextBundle || task.contextBundle;
        if (!activeContext || !activeContext.files || activeContext.files.length === 0) {
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: 'Missing execution framework files for context worker operations.' });
            return;
        }

        await this.updateTaskStatus(taskId, 'working');

        const session = await this.sessionManager.requestSession({ role: 'worker', workspaceId: task.workspaceId });
        if (!session) {
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: 'Worker runtime allocation starvation: No sessions available.' });
            return;
        }

        task = { ...task, workerSessionId: session.id };
        await this.storage.saveTask(task);
        this.tasks.set(taskId, task);

        const adapter = await this.providerRegistry.getAdapterForProvider(session.providerId);
        if (!adapter) {
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: `No working adapter matching targeting criteria: ${session.providerId}` });
            return;
        }

        const chatHandle = await adapter.newChat();
        const worker = new Worker({
            session,
            chatHandle,
            sendPrompt: adapter.sendPrompt.bind(adapter),
            readResponse: adapter.readResponse.bind(adapter),
            waitUntilFinished: adapter.waitUntilFinished.bind(adapter),
        });

        const workerRequest: WorkerRequest = {
            taskId: task.id,
            contextBundle: activeContext,
            workspaceId: task.workspaceId,
            userPrompt: task.prompt,
        };

        try {
            const result = await worker.work(workerRequest);
            await this.handleWorkerResult({ taskId, result, session });
        } catch (err) {
            await this.updateTaskStatus(taskId, 'failed');
            this.emit('task_failed', { taskId, reason: err instanceof Error ? err.message : 'Worker run crash exception.' });
        }
    }

    private async handleWorkerResult(data: { taskId: string; result: WorkerResult; session: ReasoningSession }): Promise<void> {
        const { taskId, result, session } = data;
        let task = await this.getTask(taskId);
        if (!task) return;

        await this.addStep(taskId, 'worker', {
            status: result.status,
            answer: result.answer,
            confidence: result.confidence,
            patches: result.proposedPatches?.length || 0,
        });

        task = {
            ...task,
            finalAnswer: result.answer,
            proposedPatches: result.proposedPatches,
            completedAt: new Date().toISOString(),
        };
        await this.storage.saveTask(task);
        this.tasks.set(taskId, task);

        if (task.contextBundle) {
            await this.deliverAnswer(taskId, task.contextBundle);
        }
        await this.sessionManager.releaseSession(session.id);
    }

    // ============================================================================
    // Response Compilation and Tab Delivery
    // ============================================================================

    private async deliverAnswer(taskId: string, contextBundle: ContextBundle): Promise<void> {
        const task = await this.getTask(taskId);
        if (!task) return;

        const workspace = await this.storage.getWorkspace(task.workspaceId);
        if (!workspace) return;

        const targetTabId = task.tabId
            ? workspace.connectedTabs.find(t => t.tabId === task.tabId)
            : workspace.connectedTabs?.[0];

        if (!targetTabId) {
            await this.updateTaskStatus(taskId, 'delivery_failed');
            this.emit('task_failed', { taskId, reason: 'Delivery connection error: No target browser tab interfaces open.' });
            return;
        }

        const filePathsArray = contextBundle.files.map(f => f.path);

        this.emit('attach_files', { taskId, tabId: targetTabId.tabId, files: filePathsArray, contextBundle });
        this.emit('deliver_to_tab', { taskId, tabId: targetTabId.tabId, answer: task.finalAnswer || 'Task completed successfully.' });

        await this.updateTaskStatus(taskId, 'complete');
        this.emit('task_complete', { taskId, answer: task.finalAnswer });
    }

    // ============================================================================
    // Telemetry Failover Routing
    // ============================================================================

    private async handleDegradedSession(sessionId: string): Promise<void> {
        for (const [taskId, task] of this.tasks) {
            if ((task.plannerSessionId === sessionId || task.workerSessionId === sessionId) && ['planning', 'working'].includes(task.status)) {
                await this.updateTaskStatus(taskId, 'stalled');
                this.emit('task_stalled', { taskId, reason: `Underlying reasoning session ${sessionId} degraded.` });
            }
        }
    }

    private async handleLostSession(sessionId: string): Promise<void> {
        for (const [taskId, task] of this.tasks) {
            if ((task.plannerSessionId === sessionId || task.workerSessionId === sessionId) && ['planning', 'working'].includes(task.status)) {
                await this.updateTaskStatus(taskId, 'failed');
                this.emit('task_failed', { taskId, reason: `Critical failure: Session tunnel connection lost ${sessionId}.` });
            }
        }
    }

    // ============================================================================
    // State Query Operations Mapping Handles
    // ============================================================================

    public async getTask(taskId: string): Promise<Task | null> {
        let task = this.tasks.get(taskId);
        if (!task) {
            const storedTask = await this.storage.getTask(toTaskId(taskId));
            if (storedTask) {
                task = storedTask;
                this.tasks.set(taskId, storedTask);
            }
        }
        return task || null;
    }

    public async updateTaskStatus(taskId: string, status: TaskStatus): Promise<void> {
        await this.storage.updateTaskStatus(toTaskId(taskId), status);
        let task = await this.getTask(taskId);
        if (task) {
            task = {
                ...task,
                status,
                updatedAt: new Date().toISOString(),
            };
            this.tasks.set(taskId, task);
            this.emit('task_status_changed', { taskId, status });
        }
    }

    public async addStep(taskId: string, type: TaskStep['type'], data: any): Promise<void> {
        let task = await this.getTask(taskId);
        if (!task) return;

        const step: TaskStep = { id: randomUUID(), type, timestamp: new Date().toISOString(), data };
        task = {
            ...task,
            steps: [...task.steps, step],
            updatedAt: new Date().toISOString(),
        };

        await this.storage.saveTask(task);
        this.tasks.set(taskId, task);
        this.emit('step_added', { taskId, step });
    }

    public async cancelTask(taskId: string): Promise<void> {
        const task = await this.getTask(taskId);
        if (!task || ['complete', 'cancelled'].includes(task.status)) return;

        await this.updateTaskStatus(taskId, 'cancelled');
        this.emit('task_cancelled', { taskId });
    }

    public async approveExecution(executionId: string): Promise<void> {
        this.toolEngine.emit('permission_approved', { executionId });
    }

    public async denyExecution(executionId: string): Promise<void> {
        this.toolEngine.emit('permission_denied', { executionId });
    }

    public async switchTaskProvider(taskId: string, role: 'planner' | 'worker', newProviderId: string): Promise<void> {
        let task = await this.getTask(taskId);
        if (!task) throw new ReferenceError(`Task context reference matching "${taskId}" not found.`);

        const sessionId = role === 'planner' ? task.plannerSessionId : task.workerSessionId;
        if (!sessionId) throw new ReferenceError(`State Error: Active execution session profile missing for role "${role}".`);

        const newSession = await this.sessionManager.switchProvider(sessionId, toProviderId(newProviderId));
        if (!newSession) throw new Error(`Provider configuration negotiation failed for session trace "${sessionId}".`);

        if (role === 'planner') {
            task = { ...task, plannerSessionId: newSession.id };
        } else {
            task = { ...task, workerSessionId: newSession.id };
        }
        await this.storage.saveTask(task);
        this.tasks.set(taskId, task);

        this.emit('provider_switched', { taskId, role, newProviderId });
    }

    public getActiveTask(): Task | null {
        return this.activeTaskId ? (this.tasks.get(this.activeTaskId) || null) : null;
    }

    public listTasks(workspaceId?: string): Task[] {
        const tasksArray = Array.from(this.tasks.values());
        return workspaceId ? tasksArray.filter(t => t.workspaceId === workspaceId) : tasksArray;
    }

    public shutdown(): void {
        this.sessionManager.shutdown();
    }
}