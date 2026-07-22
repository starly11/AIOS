/**
 * @fileoverview AIOS Core Operations Lifecycle Runtime Core
 * Manages active workspaces, maps data transport channels, enforces permission matrices,
 * and maintains unified state persister snapshot flows.
 * @version 2.0.0
 */

import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import type {
    Task,
    Workspace,
    ConnectedTab,
    CreateTaskRequest,
    ConnectTabRequest,
    RuntimeMessage,
    PermissionState,
    ProviderPreferences,
} from '../shared/types.js';
import {
    toTaskId,
    toWorkspaceId,
    toProviderId,
    toTabId,
} from '../shared/types.js';
import { SQLiteStorage } from './storage/sqlite.js';
import { WebSocketTransport } from './transport/websocket.js';
import { TaskEngine } from './task-engine/task-engine.js';
import { ProviderRegistry } from './provider-registry/provider-registry.js';
import { RecoveryManager } from './recovery/recovery-manager.js';
import { HealthChecker } from './health/health-checker.js';
import { StatePersister } from './state/state-persister.js';
import { BrowserSession } from './browser/browser-session.js';
import { AIOSLogger } from './logging/logger.js';
import { ContextEngine } from './workspace-intelligence/context-engine.js';
import { StrategyEngine } from './investigation-strategies/strategy-engine.js';
import { ReasoningEngine } from './reasoning-engine/reasoning-engine.js';

export class Runtime extends EventEmitter {
    private readonly storage: SQLiteStorage;
    private readonly transport: WebSocketTransport;
    private readonly providerRegistry: ProviderRegistry;
    private readonly taskEngine: TaskEngine;
    private readonly recoveryManager: RecoveryManager;
    private readonly healthChecker: HealthChecker;
    private readonly statePersister: StatePersister;
    private readonly logger: AIOSLogger;
    private readonly contextEngine: ContextEngine;
    private readonly strategyEngine: StrategyEngine;
    private readonly reasoningEngine: ReasoningEngine;
    private browserSession: BrowserSession | null = null;
    private activeWorkspaceId: string | null = null;

    private isRunning = false;
    private snapshotIntervalId: NodeJS.Timeout | null = null;
    private readonly wsPort: number;
    private readonly browserWsUrl: string;

    constructor(dbPath: string, wsPort: number = 9876, browserWsUrl: string = 'ws://localhost:9876') {
        super();
        this.wsPort = wsPort;
        this.browserWsUrl = browserWsUrl;
        this.storage = new SQLiteStorage(dbPath);
        this.transport = new WebSocketTransport(wsPort);
        this.providerRegistry = new ProviderRegistry();
        this.taskEngine = new TaskEngine(this.storage, this.providerRegistry);
        this.recoveryManager = new RecoveryManager(this.storage);
        this.healthChecker = new HealthChecker(this.storage, this.transport);
        this.statePersister = new StatePersister(this.storage);
        this.logger = new AIOSLogger('Runtime');
        this.logger.setStorage(this.storage);
        this.contextEngine = new ContextEngine(this.logger);
        this.strategyEngine = new StrategyEngine(this.logger);
        this.reasoningEngine = new ReasoningEngine(this.logger);

        this.recoveryManager.setRestartFn(this.taskEngine.startTask.bind(this.taskEngine));

        this.setupTransportHandlers();
        this.setupTaskEngineHandlers();
        this.setupRecoveryEvents();
        this.setupHealthEvents();
    }

    private setupTransportHandlers(): void {
        this.transport.on('message', (clientId: string, message: RuntimeMessage) => {
            this.handleClientMessage(clientId, message).catch(err =>
                this.logger.error('transport', `Message handling failed for ${clientId}: ${err.message}`)
            );
        });
    }

    private setupTaskEngineHandlers(): void {
        this.taskEngine.on('attach_files', ({ tabId, files, contextBundle }) => {
            this.transport.broadcast({
                type: 'relay_to_adapter' as any,
                payload: { tabId, instruction: { action: 'attach_files_semantic', files, contextBundle } },
            } as RuntimeMessage);
        });

        this.taskEngine.on('deliver_to_tab', ({ tabId, answer }) => {
            this.transport.broadcast({
                type: 'relay_to_adapter' as any,
                payload: { tabId, instruction: { action: 'deliver_answer', text: answer } },
            } as RuntimeMessage);
        });

        const standardRelays = [
            'permission_required',
            'session_acquired',
            'session_degraded',
            'task_created',
            'task_status_changed',
            'task_complete',
            'task_stalled',
            'task_failed',
        ] as const;

        for (const event of standardRelays) {
            this.taskEngine.on(event as string, (payload) => {
                this.transport.broadcast({ type: event as any, payload } as RuntimeMessage);
            });
        }
    }

    private setupRecoveryEvents(): void {
        this.recoveryManager.on('task_resumed', ({ taskId, status, checkpoint }) => {
            this.transport.broadcast({ type: 'task_resumed' as any, payload: { taskId, status, checkpoint } } as RuntimeMessage);
        });

        this.recoveryManager.on('task_retry', ({ taskId, attempt }) => {
            this.transport.broadcast({ type: 'task_retry' as any, payload: { taskId, attempt } } as RuntimeMessage);
        });

        this.recoveryManager.on('manual_review_needed', ({ taskId, reason }) => {
            this.transport.broadcast({ type: 'manual_review_needed' as any, payload: { taskId, reason } } as RuntimeMessage);
        });
    }

    private setupHealthEvents(): void {
        this.healthChecker.on('health_status', (status) => {
            this.transport.broadcast({ type: 'health_status' as any, payload: status } as RuntimeMessage);
        });
    }

    private async loadState(): Promise<void> {
        const workspaces = await this.storage.listWorkspaces();
        if (workspaces.length > 0 && workspaces[0]?.id) {
            this.activeWorkspaceId = workspaces[0].id;
            await this.storage.updateWorkspaceLastActive(workspaces[0].id);
        }
    }

    private async handleClientMessage(clientId: string, message: RuntimeMessage): Promise<void> {
        try {
            let response: any;

            switch (message.type) {
                case 'get_state':
                    response = await this.getState();
                    break;
                case 'create_workspace':
                    response = await this.createWorkspace(message.payload as { name: string; projectPath: string });
                    break;
                case 'create_task':
                    response = await this.createTask(message.payload as CreateTaskRequest);
                    break;
                case 'get_task_status':
                    response = await this.getTaskStatus(message.payload as { taskId: string });
                    break;
                case 'cancel_task':
                    response = await this.cancelTask(message.payload as { taskId: string });
                    break;
                case 'connect_tab':
                    response = await this.connectTab(message.payload as ConnectTabRequest);
                    break;
                case 'disconnect_tab':
                    response = await this.disconnectTab(message.payload as { tabId: number });
                    break;
                case 'set_agent_mode':
                    response = await this.setAgentMode(message.payload as { tabId: number; mode: ConnectedTab['agentMode'] });
                    break;
                case 'get_workspace':
                    response = await this.getWorkspace(message.payload as { workspaceId?: string });
                    break;
                case 'switch_workspace':
                    response = await this.switchWorkspace(message.payload as { workspaceId: string });
                    break;
                case 'get_permissions':
                    response = await this.getPermissions(message.payload as { workspaceId?: string });
                    break;
                case 'set_permission':
                    response = await this.setPermission(message.payload as {
                        workspaceId?: string;
                        tool: keyof Workspace['permissions'];
                        state: PermissionState;
                    });
                    break;
                case 'approve_tool':
                    await this.taskEngine.approveExecution((message.payload as { executionId: string }).executionId);
                    response = { success: true };
                    break;
                case 'deny_tool':
                    await this.taskEngine.denyExecution((message.payload as { executionId: string }).executionId);
                    response = { success: true };
                    break;
                case 'list_providers':
                    response = await this.listProviders();
                    break;
                case 'get_provider':
                    response = await this.getProvider(message.payload as { providerId: string });
                    break;
                case 'set_provider_preference':
                    response = await this.setProviderPreference(message.payload as { workspaceId: string; preferences: ProviderPreferences });
                    break;
                case 'provider_health_check':
                    response = await this.checkProviderHealth(message.payload as { providerId: string });
                    break;
                case 'switch_provider':
                    response = await this.switchProvider(message.payload as { taskId: string; role: "planner" | "worker"; providerId: string });
                    break;
                case 'load_workspace':
                    response = await this.loadWorkspaceIntelligence(message.payload as { workspaceId: string });
                    break;
                case 'refresh_workspace':
                    response = this.refreshWorkspaceIntelligence();
                    break;
                case 'get_workspace_snapshot':
                    response = this.getWorkspaceSnapshot();
                    break;
                case 'get_context_package':
                    response = this.getContextPackage(message.payload as { query: string });
                    break;
                case 'invalidate_workspace_intel':
                    response = this.invalidateWorkspaceIntel(message.payload as { workspaceId: string });
                    break;
                case 'plan_investigation':
                    response = this.planInvestigation(message.payload as { request: string });
                    break;
                case 'select_strategy':
                    response = this.selectStrategy(message.payload as { request: string });
                    break;
                case 'get_strategy_metrics':
                    response = this.getStrategyMetrics();
                    break;
                case 'create_reasoning_session':
                    response = this.createReasoningSession(message.payload as { taskId: string; provider: string; goal: string; workspaceId: string; tabId: number; strategy?: string });
                    break;
                case 'get_reasoning_session':
                    response = this.getReasoningSession(message.payload as { sessionId: string });
                    break;
                case 'pause_reasoning_session':
                    response = this.pauseReasoningSession(message.payload as { sessionId: string });
                    break;
                case 'resume_reasoning_session':
                    response = this.resumeReasoningSession(message.payload as { sessionId: string });
                    break;
                case 'get_reasoning_metrics':
                    response = this.getReasoningMetrics();
                    break;
                case 'list_reasoning_sessions':
                    response = this.listReasoningSessions();
                    break;
                default:
                    this.transport.sendError(clientId, `Unknown message type: ${message.type}`, message.requestId);
                    return;
            }

            this.transport.send(clientId, {
                type: 'response' as any,
                payload: response,
                requestId: message.requestId,
            } as RuntimeMessage);
        } catch (err: any) {
            this.logger.error('transport', `Error handling message: ${err.message}`);
            this.transport.sendError(clientId, err.message || 'Internal Runtime Exception', message.requestId);
        }
    }

    // ============================================================================
    // Task Operations
    // ============================================================================

    private async createTask(request: CreateTaskRequest): Promise<{ taskId: string }> {
        const task = await this.taskEngine.createTask(request.prompt, request.workspaceId, request.tabId);
        return { taskId: task.id };
    }

    private async getTaskStatus(request: { taskId: string }): Promise<Task | null> {
        return this.taskEngine.getTask(toTaskId(request.taskId));
    }

    private async cancelTask(request: { taskId: string }): Promise<{ success: boolean }> {
        await this.taskEngine.cancelTask(toTaskId(request.taskId));
        return { success: true };
    }

    // ============================================================================
    // Workspace & Tab Operations
    // ============================================================================

    private async connectTab(request: ConnectTabRequest): Promise<{ success: boolean }> {
        const workspaceId = this.activeWorkspaceId;
        if (!workspaceId) throw new Error('No active workspace');

        const workspace = await this.storage.getWorkspace(workspaceId);
        if (!workspace) throw new ReferenceError(`Workspace "${workspaceId}" not found`);

        if (workspace.connectedTabs.some(t => t.tabId === request.tabId)) {
            return { success: false };
        }

        workspace.connectedTabs.push({ tabId: toTabId(request.tabId), providerId: toProviderId(request.providerId), agentMode: 'off' });
        await this.storage.saveWorkspace(workspace);

        this.emit('tab_connected', { workspaceId, tabId: toTabId(request.tabId), providerId: toProviderId(request.providerId) });
        return { success: true };
    }

    private async disconnectTab(request: { tabId: number }): Promise<{ success: boolean }> {
        const workspaceId = this.activeWorkspaceId;
        if (!workspaceId) throw new Error('No active workspace');

        const workspace = await this.storage.getWorkspace(workspaceId);
        if (!workspace) throw new ReferenceError(`Workspace "${workspaceId}" not found`);

        const index = workspace.connectedTabs.findIndex(t => t.tabId === request.tabId);
        if (index === -1) return { success: false };

        workspace.connectedTabs.splice(index, 1);
        await this.storage.saveWorkspace(workspace);

        this.taskEngine.sessionManager.onTabDisconnected(request.tabId).catch(err =>
            this.logger.error('disconnect', `Session cleanup failed for tab ${request.tabId}: ${err.message}`)
        );

        this.emit('tab_disconnected', { workspaceId, tabId: toTabId(request.tabId) });
        return { success: true };
    }

    private async setAgentMode(request: { tabId: number; mode: ConnectedTab['agentMode'] }): Promise<{ success: boolean }> {
        const workspaceId = this.activeWorkspaceId;
        if (!workspaceId) throw new Error('No active workspace');

        const workspace = await this.storage.getWorkspace(workspaceId);
        if (!workspace) throw new ReferenceError(`Workspace "${workspaceId}" not found`);

        const tab = workspace.connectedTabs.find(t => t.tabId === request.tabId);
        if (!tab) return { success: false };

        tab.agentMode = request.mode;
        await this.storage.saveWorkspace(workspace);

        return { success: true };
    }

    private async getWorkspace(request?: { workspaceId?: string }): Promise<Workspace | null> {
        const workspaceId = request?.workspaceId ? toWorkspaceId(request.workspaceId) : this.activeWorkspaceId;
        return workspaceId ? this.storage.getWorkspace(workspaceId) : null;
    }

    private async switchWorkspace(request: { workspaceId: string }): Promise<{ success: boolean }> {
        const workspace = await this.storage.getWorkspace(toWorkspaceId(request.workspaceId));
        if (!workspace) throw new ReferenceError(`Workspace "${request.workspaceId}" not found`);

        this.activeWorkspaceId = toWorkspaceId(request.workspaceId);
        await this.storage.updateWorkspaceLastActive(toWorkspaceId(request.workspaceId));

        return { success: true };
    }

    private async getPermissions(request?: { workspaceId?: string }): Promise<Workspace['permissions'] | null> {
        const workspaceId = request?.workspaceId ? toWorkspaceId(request.workspaceId) : this.activeWorkspaceId;
        if (!workspaceId) return null;

        const workspace = await this.storage.getWorkspace(workspaceId);
        return workspace ? workspace.permissions : null;
    }

    private async setPermission(request: {
        workspaceId?: string;
        tool: keyof Workspace['permissions'];
        state: PermissionState;
    }): Promise<{ success: boolean }> {
        const workspaceId = request.workspaceId ? toWorkspaceId(request.workspaceId) : this.activeWorkspaceId;
        if (!workspaceId) throw new Error('No workspace target');

        const workspace = await this.storage.getWorkspace(workspaceId);
        if (!workspace) throw new ReferenceError(`Workspace "${workspaceId}" not found`);

        workspace.permissions[request.tool] = request.state;
        await this.storage.saveWorkspace(workspace);

        return { success: true };
    }

    // ============================================================================
    // Provider Operations
    // ============================================================================

    private async listProviders(): Promise<any> {
        const providers = this.providerRegistry.listActiveProviders();
        return {
            providers: providers.map(p => ({
                id: p.provider.id,
                name: p.provider.name,
                displayName: p.provider.displayName,
                version: p.provider.version,
                capabilities: p.provider.capabilities,
                status: p.status,
            })),
        };
    }

    private async getProvider(payload: { providerId: string }): Promise<any> {
        const provider = this.providerRegistry.getProvider(toProviderId(payload.providerId));
        if (!provider) throw new ReferenceError(`Provider "${payload.providerId}" not found`);
        return provider;
    }

    private async setProviderPreference(payload: { workspaceId: string; preferences: ProviderPreferences }): Promise<{ success: boolean }> {
        await this.providerRegistry.setPreferences(toWorkspaceId(payload.workspaceId), payload.preferences);
        return { success: true };
    }

    private async checkProviderHealth(payload: { providerId: string }): Promise<any> {
        return this.providerRegistry.checkProviderHealth(toProviderId(payload.providerId));
    }

    private async switchProvider(payload: { taskId: string; role: 'planner' | 'worker'; providerId: string }): Promise<{ success: boolean }> {
        await this.taskEngine.switchTaskProvider(toTaskId(payload.taskId), payload.role, toProviderId(payload.providerId));
        return { success: true };
    }

    private async getState(): Promise<any> {
        const workspaces = await this.storage.listWorkspaces();
        const tasks = await this.storage.listTasks();
        const sessions = this.taskEngine.sessionManager.listSessions();
        return {
            workspaces,
            tasks,
            sessions,
            activeWorkspaceId: this.activeWorkspaceId,
        };
    }

    private async createWorkspace(payload: { name: string; projectPath: string }): Promise<{ workspaceId: string }> {
        const workspaceId = toWorkspaceId(randomUUID());
        const now = new Date().toISOString();
        const workspace: Workspace = {
            id: workspaceId,
            name: payload.name,
            projectPath: payload.projectPath,
            connectedTabs: [],
            permissions: {
                filesystem: 'ask',
                terminal: 'ask',
                git: 'ask',
                writeFiles: 'ask',
                browserAutomation: 'ask',
                network: 'ask',
                grep: 'ask',
                importAnalysis: 'ask',
                semanticSearch: 'ask',
            },
            createdAt: now,
            lastActiveAt: now,
        };

        await this.storage.saveWorkspace(workspace);

        if (!this.activeWorkspaceId) {
            this.activeWorkspaceId = workspaceId;
        }

        return { workspaceId };
    }

    // ============================================================================
    // Workspace Intelligence Operations
    // ============================================================================

    private async loadWorkspaceIntelligence(request: { workspaceId: string }): Promise<any> {
        const workspaceId = toWorkspaceId(request.workspaceId);
        const workspace = await this.storage.getWorkspace(workspaceId);
        if (!workspace) throw new ReferenceError(`Workspace "${request.workspaceId}" not found`);

        const snapshot = this.contextEngine.loadWorkspace(workspace.projectPath, workspaceId);
        this.contextEngine.startWatching(workspace.projectPath);
        return { snapshot };
    }

    private refreshWorkspaceIntelligence(): any {
        const snapshot = this.contextEngine.refreshWorkspace();
        return { snapshot };
    }

    private getWorkspaceSnapshot(): any {
        const snapshot = this.contextEngine.getSnapshot();
        return { snapshot };
    }

    private getContextPackage(request: { query: string }): any {
        const pkg = this.contextEngine.getContextPackage(request.query);
        return { contextPackage: pkg };
    }

    private invalidateWorkspaceIntel(request: { workspaceId: string }): any {
        this.contextEngine.invalidateWorkspace(request.workspaceId);
        return { success: true };
    }

    // ============================================================================
    // Investigation Strategy Operations
    // ============================================================================

    private planInvestigation(request: { request: string }): any {
        const snapshot = this.contextEngine.getSnapshot();
        if (!snapshot) throw new Error('No workspace loaded. Call load_workspace first.');

        const plan = this.strategyEngine.planInvestigation(request.request, snapshot);
        return { plan };
    }

    private selectStrategy(request: { request: string }): any {
        const snapshot = this.contextEngine.getSnapshot();
        if (!snapshot) throw new Error('No workspace loaded. Call load_workspace first.');

        const result = this.strategyEngine.selectStrategy(request.request, snapshot);
        return {
            primary: result.primary.category,
            confidence: result.confidence,
            alternatives: result.alternatives.map(a => a.category),
        };
    }

    private getStrategyMetrics(): any {
        return this.strategyEngine.getMetrics();
    }

    // ============================================================================
    // Reasoning Engine Operations
    // ============================================================================

    private createReasoningSession(request: { taskId: string; provider: string; goal: string; workspaceId: string; tabId: number; strategy?: string }): any {
        const session = this.reasoningEngine.createSession(
            request.taskId,
            request.provider,
            request.goal,
            request.workspaceId,
            request.tabId,
            request.strategy || null
        );
        return { session };
    }

    private getReasoningSession(request: { sessionId: string }): any {
        const session = this.reasoningEngine.getSession(request.sessionId);
        return { session };
    }

    private pauseReasoningSession(request: { sessionId: string }): any {
        this.reasoningEngine.pauseSession(request.sessionId);
        return { success: true };
    }

    private resumeReasoningSession(request: { sessionId: string }): any {
        this.reasoningEngine.resumeSession(request.sessionId);
        return { success: true };
    }

    private getReasoningMetrics(): any {
        return this.reasoningEngine.getMetrics();
    }

    private listReasoningSessions(): any {
        const sessions = this.reasoningEngine.listSessions();
        return { sessions };
    }

    // ============================================================================
    // Recovery
    // ============================================================================

    public async recover(): Promise<void> {
        this.logger.info('recovery', 'Initializing recovery routines...');

        const plans = await this.recoveryManager.recoverTasks();
        this.logger.info('recovery', `Recovery complete: ${plans.length} tasks processed`);

        await this.statePersister.createFullSnapshot();
    }

    // ============================================================================
    // Lifecycle
    // ============================================================================

    public async start(): Promise<void> {
        await this.loadState();
        this.isRunning = true;

        this.logger.info('start', `Runtime starting on ws://localhost:${this.wsPort}`);

        await this.taskEngine.sessionManager.initialize();

        try {
            this.browserSession = new BrowserSession({ wsUrl: this.browserWsUrl });
            await this.browserSession.connect();
            this.logger.info('start', 'Browser session connected');
        } catch (err) {
            this.logger.warn('start', 'Browser session unavailable - runtime running without adapter bridge');
        }

        this.healthChecker.start();
        await this.recover();

        this.snapshotIntervalId = setInterval(async () => {
            if (this.isRunning) {
                try {
                    await this.statePersister.createFullSnapshot();
                } catch (err) {
                    this.logger.error('snapshot', 'Periodic snapshot failed');
                }
            }
        }, 60000);
    }

    public async stop(): Promise<void> {
        this.isRunning = false;

        if (this.snapshotIntervalId) {
            clearInterval(this.snapshotIntervalId);
            this.snapshotIntervalId = null;
        }

        try {
            await this.statePersister.createFullSnapshot();
        } catch (err) {
            this.logger.error('stop', 'Final snapshot failed');
        }

        this.healthChecker.stop();
        this.transport.close();
        this.taskEngine.shutdown();
        this.browserSession?.disconnect();
        this.storage.close();

        this.logger.info('stop', 'Runtime terminated');
    }
}
