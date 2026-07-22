/**
 * @fileoverview AIOS Core High-Performance SQLite3 Storage Adapter
 * Implements WAL journaling optimizations, type-safe schema row binding interfaces,
 * and data persistence wrappers wrapped inside atomicity-guaranteed transactions.
 * @version 1.0.0
 */

import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import type {
    StorageAdapter,
    Task,
    Workspace,
    ReasoningSession,
    WorkspacePermissions,
    TaskStep,
    AgentMode,
    TaskCheckpoint,
    RecoveryState,
    StateSnapshot,
    StateDelta,
    HealthCheck,
    ProviderPreferences,
} from '../../shared/types.js';
import {
    toTaskId,
    toWorkspaceId,
    toSessionId,
    toTabId,
    toProviderId,
} from '../../shared/types.js';

const DB_VERSION = 1;

// ============================================================================
// Explicit Runtime Database Schema Interfaces
// ============================================================================

interface SchemaMetaRow {
    readonly key: string;
    readonly value: string;
}

interface SchemaWorkspaceRow {
    readonly id: string;
    readonly name: string;
    readonly project_path: string;
    readonly created_at: string;
    readonly last_active_at: string;
}

interface SchemaPermissionRow {
    readonly permissions_json: string;
}

interface SchemaPreferenceRow {
    readonly preferences_json: string;
}

interface SchemaConnectedTabRow {
    readonly tab_id: number;
    readonly workspace_id: string;
    readonly provider_id: string;
    readonly agent_mode: string;
    readonly detected_provider: string | null;
    readonly detected_version: string | null;
    readonly last_health_check: string | null;
}

interface SchemaTaskRow {
    readonly id: string;
    readonly prompt: string;
    readonly status: string;
    readonly workspace_id: string;
    readonly tab_id: number | null;
    readonly created_at: string;
    readonly updated_at: string;
    readonly context_bundle_json: string | null;
    readonly planner_iterations: number;
    readonly planner_session_id: string | null;
    readonly worker_session_id: string | null;
    readonly final_answer: string | null;
    readonly completed_at: string | null;
    readonly retry_count: number;
    readonly max_retries: number;
    readonly interrupted: number;
}

interface SchemaTaskStepRow {
    readonly id: string;
    readonly task_id: string;
    readonly type: string;
    readonly timestamp: string;
    readonly data_json: string;
}

interface SchemaToolExecutionRow {
    readonly id: string;
    readonly task_id: string;
    readonly tool_request_json: string;
    readonly result_json: string | null;
    readonly status: string;
    readonly started_at: string;
    readonly completed_at: string | null;
}

interface SchemaReasoningSessionRow {
    readonly id: string;
    readonly role: string;
    readonly tab_id: number;
    readonly provider_id: string;
    readonly status: string;
    readonly created_at: string;
    readonly last_active_at: string;
    readonly metadata_json: string | null;
}

interface SchemaCheckpointRow {
    readonly checkpoint_json: string;
}

interface SchemaRecoveryStateRow {
    readonly state_json: string;
}

interface SchemaSnapshotRow {
    readonly snapshot_json: string;
}

interface SchemaDeltaRow {
    readonly delta_json: string;
}

export class SQLiteStorage implements StorageAdapter {
    private readonly db: Database.Database;

    constructor(dbPath: string) {
        const targetDirectory = dirname(dbPath);
        if (!existsSync(targetDirectory)) {
            mkdirSync(targetDirectory, { recursive: true });
        }

        this.db = new Database(dbPath);

        // Leverage high-concurrency Write-Ahead Logging engine properties
        this.db.pragma('journal_mode = WAL');
        this.db.pragma('foreign_keys = ON');

        this.initializeSchema();
        this.validateSchema();
    }

    private initializeSchema(): void {
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        project_path TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_permissions (
        workspace_id TEXT PRIMARY KEY,
        permissions_json TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS provider_preferences (
        workspace_id TEXT PRIMARY KEY,
        preferences_json TEXT NOT NULL,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS connected_tabs (
        tab_id INTEGER PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        agent_mode TEXT NOT NULL CHECK(agent_mode IN ('off', 'manual', 'assistant', 'autonomous')),
        detected_provider TEXT,
        detected_version TEXT,
        last_health_check TEXT,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        prompt TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN (
          'created', 'planning', 'waiting_for_tool', 'executing_tool',
          'working', 'complete', 'failed', 'stalled', 'cancelled', 'delivery_failed',
          'evaluating', 'rotating'
        )),
        workspace_id TEXT NOT NULL,
        tab_id INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        context_bundle_json TEXT,
        planner_iterations INTEGER DEFAULT 0,
        planner_session_id TEXT,
        worker_session_id TEXT,
        final_answer TEXT,
        completed_at TEXT,
        retry_count INTEGER DEFAULT 0,
        max_retries INTEGER DEFAULT 3,
        interrupted INTEGER DEFAULT 0,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS task_steps (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        type TEXT NOT NULL CHECK(type IN ('planning', 'tool_request', 'tool_result', 'worker', 'delivery', 'attachment')),
        timestamp TEXT NOT NULL,
        data_json TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tool_executions (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        tool_request_json TEXT NOT NULL,
        result_json TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending', 'executing', 'complete', 'failed', 'denied')),
        started_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS reasoning_sessions (
        id TEXT PRIMARY KEY,
        role TEXT NOT NULL CHECK(role IN ('planner', 'worker')),
        tab_id INTEGER NOT NULL,
        provider_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('idle', 'busy', 'degraded', 'lost')),
        created_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL,
        metadata_json TEXT,
        FOREIGN KEY (tab_id) REFERENCES connected_tabs(tab_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS task_checkpoints (
        task_id TEXT PRIMARY KEY,
        checkpoint_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS recovery_states (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS state_snapshots (
        id TEXT PRIMARY KEY,
        snapshot_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS state_deltas (
        id TEXT PRIMARY KEY,
        delta_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS health_checks (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        details_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('sent', 'received')),
        content TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS planner_iterations (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        iteration INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        response TEXT,
        decision_status TEXT,
        decision_reasoning TEXT,
        confidence REAL,
        tool_requests_json TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS worker_iterations (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        response TEXT,
        answer TEXT,
        proposed_patches_json TEXT,
        confidence REAL,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS responses (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        content TEXT NOT NULL,
        token_count INTEGER,
        duration_ms INTEGER,
        created_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS log_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        level TEXT NOT NULL,
        operation TEXT NOT NULL,
        task_id TEXT,
        provider TEXT,
        message TEXT NOT NULL,
        data_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_workspace ON tasks(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_task_steps_task ON task_steps(task_id);
      CREATE INDEX IF NOT EXISTS idx_connected_tabs_workspace ON connected_tabs(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_tab ON reasoning_sessions(tab_id);
      CREATE INDEX IF NOT EXISTS idx_tool_executions_task ON tool_executions(task_id);
      CREATE INDEX IF NOT EXISTS idx_messages_task ON messages(task_id);
      CREATE INDEX IF NOT EXISTS idx_planner_iterations_task ON planner_iterations(task_id);
      CREATE INDEX IF NOT EXISTS idx_worker_iterations_task ON worker_iterations(task_id);
      CREATE INDEX IF NOT EXISTS idx_responses_task ON responses(task_id);
      CREATE INDEX IF NOT EXISTS idx_log_entries_timestamp ON log_entries(timestamp);
      CREATE INDEX IF NOT EXISTS idx_log_entries_task ON log_entries(task_id);
    `);

        const versionRecord = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as SchemaMetaRow | undefined;
        if (!versionRecord) {
            this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(DB_VERSION));
        }
    }

    private validateSchema(): void {
        const versionRecord = this.db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version') as SchemaMetaRow | undefined;
        if (!versionRecord || parseInt(versionRecord.value, 10) !== DB_VERSION) {
            throw new Error(`Schema version validation failure: expected ${DB_VERSION}, acquired ${versionRecord?.value || 'none'}`);
        }
    }

    // ============================================================================
    // Task Storage Operations
    // ============================================================================

    async saveTask(task: Task): Promise<void> {
        // Encapsulate dependent child executions in an isolated, atomic ledger pass
        const atomicWriteOperation = this.db.transaction(() => {
            const taskUpsertStatement = this.db.prepare(`
        INSERT OR REPLACE INTO tasks (
          id, prompt, status, workspace_id, tab_id, created_at, updated_at,
          context_bundle_json, planner_iterations, planner_session_id,
          worker_session_id, final_answer, completed_at, retry_count,
          max_retries, interrupted
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

            taskUpsertStatement.run(
                task.id,
                task.prompt,
                task.status,
                task.workspaceId,
                task.tabId || null,
                task.createdAt,
                task.updatedAt,
                task.contextBundle ? JSON.stringify(task.contextBundle) : null,
                task.plannerIterations || 0,
                task.plannerSessionId || null,
                task.workerSessionId || null,
                task.finalAnswer || null,
                task.completedAt || null,
                task.retryCount || 0,
                task.maxRetries || 3,
                task.interrupted ? 1 : 0
            );

            // 1. Refresh Task Steps Matrix cleanly without foreign key constraints crashing
            const flushStepsStatement = this.db.prepare('DELETE FROM task_steps WHERE task_id = ?');
            flushStepsStatement.run(task.id);

            const insertStepStatement = this.db.prepare(`
        INSERT INTO task_steps (id, task_id, type, timestamp, data_json)
        VALUES (?, ?, ?, ?, ?)
      `);
            for (const singleStep of task.steps) {
                insertStepStatement.run(singleStep.id, task.id, singleStep.type, singleStep.timestamp, JSON.stringify(singleStep.data));
            }

            // 2. Sync Active Tool Executions Matrix
            const flushExecutionsStatement = this.db.prepare('DELETE FROM tool_executions WHERE task_id = ?');
            flushExecutionsStatement.run(task.id);

            const insertExecutionStatement = this.db.prepare(`
        INSERT INTO tool_executions (id, task_id, tool_request_json, result_json, status, started_at, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
            for (const currentExecution of task.toolExecutions || []) {
                insertExecutionStatement.run(
                    currentExecution.id,
                    task.id,
                    JSON.stringify(currentExecution.toolRequest),
                    currentExecution.result ? JSON.stringify(currentExecution.result) : null,
                    currentExecution.status,
                    currentExecution.startedAt,
                    currentExecution.completedAt || null
                );
            }
        });

        atomicWriteOperation();
        return Promise.resolve();
    }

    async getTask(taskId: string): Promise<Task | null> {
        const taskStatement = this.db.prepare('SELECT * FROM tasks WHERE id = ?');
        const taskRow = taskStatement.get(taskId) as SchemaTaskRow | undefined;

        if (!taskRow) return Promise.resolve(null);

        const stepsStatement = this.db.prepare('SELECT * FROM task_steps WHERE task_id = ? ORDER BY timestamp');
        const stepsRows = stepsStatement.all(taskId) as SchemaTaskStepRow[];

        const executionsStatement = this.db.prepare('SELECT * FROM tool_executions WHERE task_id = ?');
        const executionRows = executionsStatement.all(taskId) as SchemaToolExecutionRow[];

        return Promise.resolve({
            id: toTaskId(taskRow.id),
            prompt: taskRow.prompt,
            status: taskRow.status as Task['status'],
            workspaceId: toWorkspaceId(taskRow.workspace_id),
            tabId: taskRow.tab_id ? toTabId(taskRow.tab_id) : undefined,
            createdAt: taskRow.created_at,
            updatedAt: taskRow.updated_at,
            contextBundle: taskRow.context_bundle_json ? JSON.parse(taskRow.context_bundle_json) : undefined,
            plannerIterations: taskRow.planner_iterations,
            plannerSessionId: taskRow.planner_session_id ? toSessionId(taskRow.planner_session_id) : undefined,
            workerSessionId: taskRow.worker_session_id ? toSessionId(taskRow.worker_session_id) : undefined,
            finalAnswer: taskRow.final_answer || undefined,
            completedAt: taskRow.completed_at || undefined,
            retryCount: taskRow.retry_count,
            maxRetries: taskRow.max_retries,
            interrupted: taskRow.interrupted === 1,
            steps: stepsRows.map((step) => ({
                id: step.id,
                type: step.type as TaskStep['type'],
                timestamp: step.timestamp,
                data: JSON.parse(step.data_json),
            })),
            toolExecutions: executionRows.map((exec) => ({
                id: exec.id,
                toolRequest: JSON.parse(exec.tool_request_json),
                result: exec.result_json ? JSON.parse(exec.result_json) : null,
                status: exec.status as any,
                startedAt: exec.started_at,
                completedAt: exec.completed_at || undefined,
            })),
        });
    }

    async updateTaskStatus(taskId: string, status: Task['status']): Promise<void> {
        const statusUpdateStatement = this.db.prepare(`
      UPDATE tasks SET status = ?, updated_at = datetime('now') WHERE id = ?
    `);
        statusUpdateStatement.run(status, taskId);
        return Promise.resolve();
    }

    async listTasks(workspaceId?: string): Promise<Task[]> {
        let selectionQueryString = 'SELECT id FROM tasks';
        const contextBindings: string[] = [];

        if (workspaceId) {
            selectionQueryString += ' WHERE workspace_id = ?';
            contextBindings.push(workspaceId);
        }

        const listingStatement = this.db.prepare(selectionQueryString);
        const identifierRows = listingStatement.all(...contextBindings) as Pick<SchemaTaskRow, 'id'>[];

        const operationalTaskPromises = identifierRows.map(row => this.getTask(row.id));
        const resolvedTaskArrays = await Promise.all(operationalTaskPromises);

        return resolvedTaskArrays.filter((task): task is Task => task !== null);
    }

    // ============================================================================
    // Workspace Storage Operations
    // ============================================================================

    async saveWorkspace(workspace: Workspace): Promise<void> {
        const atomicWorkspaceWrite = this.db.transaction(() => {
            const workspaceUpsertStatement = this.db.prepare(`
        INSERT OR REPLACE INTO workspaces (id, name, project_path, created_at, last_active_at)
        VALUES (?, ?, ?, ?, ?)
      `);
            workspaceUpsertStatement.run(
                workspace.id,
                workspace.name,
                workspace.projectPath,
                workspace.createdAt,
                workspace.lastActiveAt
            );

            const permissionUpsertStatement = this.db.prepare(`
        INSERT OR REPLACE INTO workspace_permissions (workspace_id, permissions_json)
        VALUES (?, ?)
      `);
            permissionUpsertStatement.run(workspace.id, JSON.stringify(workspace.permissions));

            if (workspace.providerPreferences) {
                const preferenceUpsertStatement = this.db.prepare(`
          INSERT OR REPLACE INTO provider_preferences (workspace_id, preferences_json)
          VALUES (?, ?)
        `);
                preferenceUpsertStatement.run(workspace.id, JSON.stringify(workspace.providerPreferences));
            }

            // Flush connected tabs down cascade lines to securely reload them
            const flushTabsStatement = this.db.prepare('DELETE FROM connected_tabs WHERE workspace_id = ?');
            flushTabsStatement.run(workspace.id);

            const insertTabStatement = this.db.prepare(`
        INSERT OR REPLACE INTO connected_tabs (
          tab_id, workspace_id, provider_id, agent_mode, 
          detected_provider, detected_version, last_health_check
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
            for (const trackingTab of workspace.connectedTabs) {
                insertTabStatement.run(
                    trackingTab.tabId,
                    workspace.id,
                    trackingTab.providerId,
                    trackingTab.agentMode,
                    trackingTab.detectedProvider || null,
                    trackingTab.detectedVersion || null,
                    trackingTab.lastHealthCheck || null
                );
            }
        });

        atomicWorkspaceWrite();
        return Promise.resolve();
    }

    async getWorkspace(workspaceId: string): Promise<Workspace | null> {
        const workspaceStatement = this.db.prepare('SELECT * FROM workspaces WHERE id = ?');
        const workspaceRow = workspaceStatement.get(workspaceId) as SchemaWorkspaceRow | undefined;

        if (!workspaceRow) return Promise.resolve(null);

        const permissionStatement = this.db.prepare('SELECT permissions_json FROM workspace_permissions WHERE workspace_id = ?');
        const permissionRow = permissionStatement.get(workspaceId) as SchemaPermissionRow | undefined;

        const preferenceStatement = this.db.prepare('SELECT preferences_json FROM provider_preferences WHERE workspace_id = ?');
        const preferenceRow = preferenceStatement.get(workspaceId) as SchemaPreferenceRow | undefined;

        const tabsStatement = this.db.prepare('SELECT * FROM connected_tabs WHERE workspace_id = ?');
        const tabsRows = tabsStatement.all(workspaceId) as SchemaConnectedTabRow[];

        return Promise.resolve({
            id: toWorkspaceId(workspaceRow.id),
            name: workspaceRow.name,
            projectPath: workspaceRow.project_path,
            createdAt: workspaceRow.created_at,
            lastActiveAt: workspaceRow.last_active_at,
            permissions: JSON.parse(permissionRow?.permissions_json || '{}') as WorkspacePermissions,
            providerPreferences: preferenceRow ? JSON.parse(preferenceRow.preferences_json) as ProviderPreferences : undefined,
            connectedTabs: tabsRows.map(tab => ({
                tabId: toTabId(tab.tab_id),
                providerId: toProviderId(tab.provider_id),
                agentMode: tab.agent_mode as AgentMode,
                detectedProvider: tab.detected_provider || undefined,
                detectedVersion: tab.detected_version || undefined,
                lastHealthCheck: tab.last_health_check || undefined,
            })),
        });
    }

    async listWorkspaces(): Promise<Workspace[]> {
        const listingStatement = this.db.prepare('SELECT id FROM workspaces');
        const targetRows = listingStatement.all() as Pick<SchemaWorkspaceRow, 'id'>[];

        const resolutionWorkspacePromises = targetRows.map(row => this.getWorkspace(row.id));
        const resolvedWorkspaces = await Promise.all(resolutionWorkspacePromises);

        return resolvedWorkspaces.filter((workspace): workspace is Workspace => workspace !== null);
    }

    async updateWorkspaceLastActive(workspaceId: string): Promise<void> {
        const activityUpdateStatement = this.db.prepare(`
      UPDATE workspaces SET last_active_at = datetime('now') WHERE id = ?
    `);
        activityUpdateStatement.run(workspaceId);
        return Promise.resolve();
    }

    // ============================================================================
    // Agent Reasoning Session Operations
    // ============================================================================

    async saveSession(session: ReasoningSession): Promise<void> {
        const sessionUpsertStatement = this.db.prepare(`
      INSERT OR REPLACE INTO reasoning_sessions (id, role, tab_id, provider_id, status, created_at, last_active_at, metadata_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
        sessionUpsertStatement.run(
            session.id,
            session.role,
            session.tabId,
            session.providerId,
            session.status,
            session.createdAt,
            session.lastActiveAt,
            session.metadata ? JSON.stringify(session.metadata) : null
        );
        return Promise.resolve();
    }

    async getSession(sessionId: string): Promise<ReasoningSession | null> {
        const sessionStatement = this.db.prepare('SELECT * FROM reasoning_sessions WHERE id = ?');
        const sessionRow = sessionStatement.get(sessionId) as SchemaReasoningSessionRow | undefined;

        if (!sessionRow) return Promise.resolve(null);

        return Promise.resolve({
            id: toSessionId(sessionRow.id),
            role: sessionRow.role as ReasoningSession['role'],
            tabId: toTabId(sessionRow.tab_id),
            providerId: toProviderId(sessionRow.provider_id),
            status: sessionRow.status as ReasoningSession['status'],
            createdAt: sessionRow.created_at,
            lastActiveAt: sessionRow.last_active_at,
            metadata: sessionRow.metadata_json ? JSON.parse(sessionRow.metadata_json) : undefined,
        });
    }

    async updateSessionStatus(sessionId: string, status: ReasoningSession['status']): Promise<void> {
        const sessionUpdateStatement = this.db.prepare(`
      UPDATE reasoning_sessions SET status = ?, last_active_at = datetime('now') WHERE id = ?
    `);
        sessionUpdateStatement.run(status, sessionId);
        return Promise.resolve();
    }

    async deleteSession(sessionId: string): Promise<void> {
        const sessionDeleteStatement = this.db.prepare('DELETE FROM reasoning_sessions WHERE id = ?');
        sessionDeleteStatement.run(sessionId);
        return Promise.resolve();
    }

    async listSessions(): Promise<ReasoningSession[]> {
        const trackingSessionsStatement = this.db.prepare('SELECT * FROM reasoning_sessions');
        const rows = trackingSessionsStatement.all() as SchemaReasoningSessionRow[];

        return Promise.resolve(rows.map(row => ({
            id: toSessionId(row.id),
            role: row.role as ReasoningSession['role'],
            tabId: toTabId(row.tab_id),
            providerId: toProviderId(row.provider_id),
            status: row.status as ReasoningSession['status'],
            createdAt: row.created_at,
            lastActiveAt: row.last_active_at,
            metadata: row.metadata_json ? JSON.parse(row.metadata_json) : undefined,
        })));
    }

    // ============================================================================
    // Task Checkpoint Implementations (Phase 4 Recovery Optimization)
    // ============================================================================

    async saveCheckpoint(taskId: string, checkpoint: TaskCheckpoint): Promise<void> {
        const checkpointUpsertStatement = this.db.prepare(`
      INSERT OR REPLACE INTO task_checkpoints (task_id, checkpoint_json, created_at)
      VALUES (?, ?, ?)
    `);
        checkpointUpsertStatement.run(taskId, JSON.stringify(checkpoint), checkpoint.timestamp);
        return Promise.resolve();
    }

    async getCheckpoint(taskId: string): Promise<TaskCheckpoint | null> {
        const checkpointStatement = this.db.prepare('SELECT checkpoint_json FROM task_checkpoints WHERE task_id = ?');
        const checkpointRow = checkpointStatement.get(taskId) as SchemaCheckpointRow | undefined;

        if (!checkpointRow) return Promise.resolve(null);
        return Promise.resolve(JSON.parse(checkpointRow.checkpoint_json) as TaskCheckpoint);
    }

    // ============================================================================
    // Instance Crash Recovery States (Phase 4 Resilience)
    // ============================================================================

    async saveRecoveryState(state: RecoveryState): Promise<void> {
        const recoveryUpsertStatement = this.db.prepare(`
      INSERT OR REPLACE INTO recovery_states (id, task_id, state_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `);
        recoveryUpsertStatement.run(
            state.id,
            state.taskId,
            JSON.stringify(state),
            state.lastAttemptAt,
            new Date().toISOString()
        );
        return Promise.resolve();
    }

    async getRecoveryState(taskId: string): Promise<RecoveryState | null> {
        const recoveryStatement = this.db.prepare('SELECT state_json FROM recovery_states WHERE task_id = ?');
        const recoveryRow = recoveryStatement.get(taskId) as SchemaRecoveryStateRow | undefined;

        if (!recoveryRow) return Promise.resolve(null);
        return Promise.resolve(JSON.parse(recoveryRow.state_json) as RecoveryState);
    }

    // ============================================================================
    // Snapshot Infrastructure Engine Blocks (Phase 4 Consistency)
    // ============================================================================

    async saveSnapshot(snapshot: StateSnapshot): Promise<void> {
        const snapshotInsertStatement = this.db.prepare(`
      INSERT INTO state_snapshots (id, snapshot_json, created_at) VALUES (?, ?, ?)
    `);
        snapshotInsertStatement.run(snapshot.id, JSON.stringify(snapshot), snapshot.timestamp);
        return Promise.resolve();
    }

    async getSnapshot(snapshotId: string): Promise<StateSnapshot | null> {
        const snapshotStatement = this.db.prepare('SELECT snapshot_json FROM state_snapshots WHERE id = ?');
        const snapshotRow = snapshotStatement.get(snapshotId) as SchemaSnapshotRow | undefined;

        if (!snapshotRow) return Promise.resolve(null);
        return Promise.resolve(JSON.parse(snapshotRow.snapshot_json) as StateSnapshot);
    }

    async listSnapshots(limit: number = 10): Promise<StateSnapshot[]> {
        const snapshotListingStatement = this.db.prepare(`
      SELECT snapshot_json FROM state_snapshots ORDER BY created_at DESC LIMIT ?
    `);
        const limitRows = snapshotListingStatement.all(limit) as SchemaSnapshotRow[];
        return Promise.resolve(limitRows.map(row => JSON.parse(row.snapshot_json) as StateSnapshot));
    }

    // ============================================================================
    // State Delta Pipelines (Phase 4 Event Sourcing)
    // ============================================================================

    async saveDelta(delta: StateDelta): Promise<void> {
        const deltaInsertStatement = this.db.prepare(`
      INSERT INTO state_deltas (id, delta_json, created_at) VALUES (?, ?, ?)
    `);
        deltaInsertStatement.run(delta.id, JSON.stringify(delta), delta.timestamp);
        return Promise.resolve();
    }

    async listDeltas(since: string, limit: number = 100): Promise<StateDelta[]> {
        const deltaListingStatement = this.db.prepare(`
      SELECT delta_json FROM state_deltas WHERE created_at > ? ORDER BY created_at ASC LIMIT ?
    `);
        const offsetRows = deltaListingStatement.all(since, limit) as SchemaDeltaRow[];
        return Promise.resolve(offsetRows.map(row => JSON.parse(row.delta_json) as StateDelta));
    }

    // ============================================================================
    // Node Diagnostic Health Operations (Phase 4 Systems Analysis)
    // ============================================================================

    async saveHealthCheck(healthCheck: HealthCheck): Promise<void> {
        const healthInsertStatement = this.db.prepare(`
      INSERT INTO health_checks (id, status, details_json, created_at) VALUES (?, ?, ?, ?)
    `);
        healthInsertStatement.run(
            healthCheck.id,
            healthCheck.status,
            JSON.stringify(healthCheck),
            healthCheck.timestamp
        );
        return Promise.resolve();
    }

    // ============================================================================
    // Message, Iteration, Response, and Log Operations
    // ============================================================================

    async saveMessage(message: { id: string; taskId: string; direction: 'sent' | 'received'; content: string; role: string }): Promise<void> {
        this.db.prepare(`
            INSERT OR REPLACE INTO messages (id, task_id, direction, content, role, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `).run(message.id, message.taskId, message.direction, message.content, message.role, new Date().toISOString());
    }

    async listMessages(taskId: string): Promise<Array<{ id: string; taskId: string; direction: string; content: string; role: string; createdAt: string }>> {
        const rows = this.db.prepare('SELECT * FROM messages WHERE task_id = ? ORDER BY created_at').all(taskId) as any[];
        return rows.map(r => ({ id: r.id, taskId: r.task_id, direction: r.direction, content: r.content, role: r.role, createdAt: r.created_at }));
    }

    async savePlannerIteration(iteration: { id: string; taskId: string; iteration: number; prompt: string; response?: string; decisionStatus?: string; decisionReasoning?: string; confidence?: number; toolRequestsJson?: string }): Promise<void> {
        this.db.prepare(`
            INSERT OR REPLACE INTO planner_iterations (id, task_id, iteration, prompt, response, decision_status, decision_reasoning, confidence, tool_requests_json, created_at, completed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(iteration.id, iteration.taskId, iteration.iteration, iteration.prompt, iteration.response || null, iteration.decisionStatus || null, iteration.decisionReasoning || null, iteration.confidence || null, iteration.toolRequestsJson || null, new Date().toISOString(), iteration.response ? new Date().toISOString() : null);
    }

    async listPlannerIterations(taskId: string): Promise<any[]> {
        return this.db.prepare('SELECT * FROM planner_iterations WHERE task_id = ? ORDER BY iteration').all(taskId);
    }

    async saveWorkerIteration(iteration: { id: string; taskId: string; prompt: string; response?: string; answer?: string; proposedPatchesJson?: string; confidence?: number }): Promise<void> {
        this.db.prepare(`
            INSERT OR REPLACE INTO worker_iterations (id, task_id, prompt, response, answer, proposed_patches_json, confidence, created_at, completed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(iteration.id, iteration.taskId, iteration.prompt, iteration.response || null, iteration.answer || null, iteration.proposedPatchesJson || null, iteration.confidence || null, new Date().toISOString(), iteration.response ? new Date().toISOString() : null);
    }

    async saveResponse(response: { id: string; taskId: string; provider: string; content: string; tokenCount?: number; durationMs?: number }): Promise<void> {
        this.db.prepare(`
            INSERT OR REPLACE INTO responses (id, task_id, provider, content, token_count, duration_ms, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(response.id, response.taskId, response.provider, response.content, response.tokenCount || null, response.durationMs || null, new Date().toISOString());
    }

    async getResponse(taskId: string): Promise<{ content: string; provider: string; createdAt: string } | null> {
        const row = this.db.prepare('SELECT * FROM responses WHERE task_id = ? ORDER BY created_at DESC LIMIT 1').get(taskId) as any;
        if (!row) return null;
        return { content: row.content, provider: row.provider, createdAt: row.created_at };
    }

    async saveLogEntry(entry: { timestamp: string; level: string; operation: string; taskId?: string; provider?: string; message: string; data?: unknown }): Promise<void> {
        this.db.prepare(`
            INSERT INTO log_entries (timestamp, level, operation, task_id, provider, message, data_json)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(entry.timestamp, entry.level, entry.operation, entry.taskId || null, entry.provider || null, entry.message, entry.data ? JSON.stringify(entry.data) : null);
    }

    async listLogEntries(taskId?: string, limit: number = 100): Promise<any[]> {
        if (taskId) {
            return this.db.prepare('SELECT * FROM log_entries WHERE task_id = ? ORDER BY timestamp DESC LIMIT ?').all(taskId, limit);
        }
        return this.db.prepare('SELECT * FROM log_entries ORDER BY timestamp DESC LIMIT ?').all(limit);
    }

    // ============================================================================
    // Engine Validation, Performance Metrics, and Lifecycles
    // ============================================================================

    async verifyIntegrity(): Promise<void> {
        const performanceResult = this.db.pragma('integrity_check') as { integrity_check: string }[];
        const structuralStatusCheck = performanceResult[0]?.integrity_check;

        if (structuralStatusCheck !== 'ok') {
            throw new Error(`Database verification failure: Integrity state damaged (${structuralStatusCheck}).`);
        }
        return Promise.resolve();
    }

    close(): void {
        this.db.close();
    }
}