/**
 * @fileoverview AIOS System State Persistence, Delta Tracking, and Ledger Replay Engine
 * Computes runtime state snapshots, manages historical delta streams,
 * and handles transactional ledger replay cycles.
 * @version 1.0.0
 */

import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import type {
    StateSnapshot,
    StateDelta,
    Task,
    Workspace,
    ReasoningSession,
    TaskId,
    WorkspaceId,
} from '../../shared/types.js';
import {
    toSnapshotId,
    toDeltaId,
} from '../../shared/types.js';
import { SQLiteStorage } from '../storage/sqlite.js';

const VERSION = '1.0.0';

export class StatePersister extends EventEmitter {
    private readonly storage: SQLiteStorage;
    private readonly snapshots: Map<string, StateSnapshot> = new Map();
    private isPersisting = false;
    private lastFullSnapshot: string | null = null;

    constructor(storage: SQLiteStorage) {
        super();
        this.storage = storage;
    }

    // ============================================================================
    // Snapshot Generation Channels
    // ============================================================================

    /**
     * Compiles and persists an independent, non-volatile system state snapshot.
     */
    public async createFullSnapshot(): Promise<StateSnapshot | null> {
        if (this.isPersisting) {
            console.warn('[StatePersister] Snapshot deferred: An active persistence routine is currently executing.');
            return null;
        }

        this.isPersisting = true;
        try {
            const snapshot: StateSnapshot = {
                id: toSnapshotId(randomUUID()),
                timestamp: new Date().toISOString(),
                type: 'full',
                data: {
                    tasks: await this.storage.listTasks(),
                    workspaces: await this.storage.listWorkspaces(),
                    sessions: await this.storage.listSessions(),
                    activeTaskId: await this.getActiveTaskId(),
                    activeWorkspaceId: await this.getActiveWorkspaceId(),
                },
                version: VERSION,
            };

            await this.storage.saveSnapshot(snapshot);
            this.snapshots.set(snapshot.id, snapshot);
            this.lastFullSnapshot = snapshot.id;

            this.emit('snapshot_created', snapshot);
            return snapshot;
        } finally {
            this.isPersisting = false;
        }
    }

    /**
     * Applies sequential delta variations on top of the latest checkpoint base to write an incremental state log.
     */
    public async createIncrementalSnapshot(deltas: StateDelta[]): Promise<StateSnapshot | null> {
        if (this.isPersisting) {
            console.warn('[StatePersister] Incremental backup deferred: Storage write pipeline is busy.');
            return null;
        }

        this.isPersisting = true;
        try {
            const compiledStateMatrix = await this.applyDeltas(deltas);
            const snapshot: StateSnapshot = {
                id: toSnapshotId(randomUUID()),
                timestamp: new Date().toISOString(),
                type: 'incremental',
                data: compiledStateMatrix,
                version: VERSION,
            };

            await this.storage.saveSnapshot(snapshot);
            this.snapshots.set(snapshot.id, snapshot);

            this.emit('snapshot_created', snapshot);
            return snapshot;
        } catch (err: any) {
            console.error('[StatePersister] Structural incremental rollback reconstruction failed:', err);
            throw err;
        } finally {
            this.isPersisting = false;
        }
    }

    /**
     * Replays historical mutation blocks across the foundational checkpoint layer.
     */
    private async applyDeltas(deltas: StateDelta[]): Promise<StateSnapshot['data']> {
        let baseState: StateSnapshot['data'] | null = null;

        if (this.lastFullSnapshot) {
            const lastSnapshot = await this.storage.getSnapshot(this.lastFullSnapshot);
            if (lastSnapshot) {
                // Deep clone the baseline arrays to avoid mutation leaks across cache mirrors
                baseState = {
                    tasks: Array.isArray(lastSnapshot.data.tasks) ? [...lastSnapshot.data.tasks] : [],
                    workspaces: Array.isArray(lastSnapshot.data.workspaces) ? [...lastSnapshot.data.workspaces] : [],
                    sessions: Array.isArray(lastSnapshot.data.sessions) ? [...lastSnapshot.data.sessions] : [],
                    activeTaskId: lastSnapshot.data.activeTaskId,
                    activeWorkspaceId: lastSnapshot.data.activeWorkspaceId,
                };
            }
        }

        if (!baseState) {
            return {
                tasks: await this.storage.listTasks(),
                workspaces: await this.storage.listWorkspaces(),
                sessions: await this.storage.listSessions(),
                activeTaskId: await this.getActiveTaskId(),
                activeWorkspaceId: await this.getActiveWorkspaceId(),
            };
        }

        // Explicit entity identity maps matching standard singular interface schemas
        const entityMaps = {
            task: new Map<string, Task>(),
            workspace: new Map<string, Workspace>(),
            session: new Map<string, ReasoningSession>(),
        };

        for (const task of baseState.tasks || []) {
            entityMaps.task.set(task.id, task);
        }
        for (const ws of baseState.workspaces || []) {
            entityMaps.workspace.set(ws.id, ws);
        }
        for (const session of baseState.sessions || []) {
            entityMaps.session.set(session.id, session);
        }

        // Process change logs sequentially
        for (const delta of deltas) {
            if (!delta?.changes) continue;
            for (const change of delta.changes) {
                const targetMap = entityMaps[change.entityType as keyof typeof entityMaps];
                if (!targetMap) continue;

                switch (change.type) {
                    case 'create':
                    case 'update':
                        if (change.entityType === 'task') {
                            entityMaps.task.set(change.entityId, change.data as Task);
                        } else if (change.entityType === 'workspace') {
                            entityMaps.workspace.set(change.entityId, change.data as Workspace);
                        } else if (change.entityType === 'session') {
                            entityMaps.session.set(change.entityId, change.data as ReasoningSession);
                        }
                        break;
                    case 'delete':
                        targetMap.delete(change.entityId);
                        break;
                }
            }
        }

        return {
            tasks: Array.from(entityMaps.task.values()),
            workspaces: Array.from(entityMaps.workspace.values()),
            sessions: Array.from(entityMaps.session.values()),
            activeTaskId: baseState.activeTaskId,
            activeWorkspaceId: baseState.activeWorkspaceId,
        };
    }

    // ============================================================================
    // Transactional Delta Logging
    // ============================================================================

    public async createDelta(change: {
        type: 'create' | 'update' | 'delete';
        entityType: 'task' | 'workspace' | 'session';
        entityId: string;
        data: any;
    }): Promise<StateDelta> {
        const delta: StateDelta = {
            id: toDeltaId(randomUUID()),
            timestamp: new Date().toISOString(),
            changes: [change],
        };

        await this.storage.saveDelta(delta);
        this.emit('delta_created', delta);

        return delta;
    }

    // ============================================================================
    // Recovery Mechanics
    // ============================================================================

    public async getLatestSnapshot(): Promise<StateSnapshot | null> {
        const snapshots = await this.storage.listSnapshots();
        if (snapshots.length === 0) return null;

        const targetElement = snapshots[snapshots.length - 1];
        return targetElement || null;
    }

    public async getSnapshotsSince(timestamp: string): Promise<StateSnapshot[]> {
        const snapshots = await this.storage.listSnapshots();
        return snapshots.filter(s => s.timestamp > timestamp);
    }

    /**
     * Overwrites current operational database rows by injecting a historical backup profile.
     */
    public async restoreFromSnapshot(snapshotId: string): Promise<void> {
        const snapshot = await this.storage.getSnapshot(snapshotId);
        if (!snapshot) {
            throw new ReferenceError(`Restore Blocked: Targeted historical snapshot frame "${snapshotId}" was not found.`);
        }

        const restorationQueue: Promise<void>[] = [];

        for (const task of snapshot.data.tasks || []) {
            restorationQueue.push(this.storage.saveTask(task));
        }
        for (const ws of snapshot.data.workspaces || []) {
            restorationQueue.push(this.storage.saveWorkspace(ws));
        }
        for (const session of snapshot.data.sessions || []) {
            restorationQueue.push(this.storage.saveSession(session));
        }

        if (restorationQueue.length > 0) {
            await Promise.all(restorationQueue);
        }

        this.emit('state_restored', { snapshotId });
    }

    // ============================================================================
    // Core Infrastructure Mappings Helpers
    // ============================================================================

    private async getActiveTaskId(): Promise<TaskId | null> {
        return null;
    }

    private async getActiveWorkspaceId(): Promise<WorkspaceId | null> {
        return null;
    }
}
