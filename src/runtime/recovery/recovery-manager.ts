/**
 * @fileoverview AIOS Core Structural Recovery, Failover, and State Checkpointing Engine
 * Discovers stalled background threads, analyzes processing error context flags,
 * evaluates mitigation strategies, and manages systemic state failover logic.
 * @version 1.0.0
 */

import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import type {
    Task,
    TaskCheckpoint,
    RecoveryState,
    RecoveryPlan,
    MutableTask,
    MutableRecoveryState,
} from '../../shared/types.js';
import { SQLiteStorage } from '../storage/sqlite.js';

export class RecoveryManager extends EventEmitter {
    private readonly storage: SQLiteStorage;
    private readonly recoveryStates: Map<string, RecoveryState> = new Map();
    private readonly taskIdToRecoveryId: Map<string, string> = new Map();
    private isRecovering = false;
    private readonly maxRetries = 3;
    private restartFn: ((taskId: string) => Promise<void>) | null = null;

    constructor(storage: SQLiteStorage) {
        super();
        this.storage = storage;
    }

    setRestartFn(fn: (taskId: string) => Promise<void>): void {
        this.restartFn = fn;
    }

    // ============================================================================
    // Failure Detection and State Checkpointing Channels
    // ============================================================================

    /**
     * Scans active operational contexts to identify dangling or interrupted background tasks.
     */
    public async detectInterruptedTasks(): Promise<Task[]> {
        const rawSystemTasks = await this.storage.listTasks();
        const interruptedTasks = rawSystemTasks.filter(task =>
            task.status === 'planning' ||
            task.status === 'waiting_for_tool' ||
            task.status === 'executing_tool' ||
            task.status === 'evaluating' ||
            task.status === 'working' ||
            (task.status === 'created' && task.interrupted)
        );

        console.log(`[RecoveryManager] Detected ${interruptedTasks.length} interrupted task runners awaiting evaluation.`);
        return interruptedTasks;
    }

    /**
     * Serializes runtime telemetry state flags and dumps data into persistence.
     */
    public async createCheckpoint(task: Task): Promise<TaskCheckpoint> {
        const mutableTask = task as MutableTask;
        const freshCheckpointRecord: TaskCheckpoint = {
            taskId: task.id,
            status: task.status,
            contextBundle: task.contextBundle,
            plannerIterations: task.plannerIterations,
            toolExecutions: task.toolExecutions,
            steps: task.steps,
            timestamp: new Date().toISOString(),
            metadata: {
                sessionIds: [
                    task.plannerSessionId,
                    task.workerSessionId,
                ].filter(Boolean) as string[],
                currentStepIndex: Math.max(0, task.steps.length - 1),
                totalSteps: task.steps.length,
            },
        };

        await this.storage.saveCheckpoint(task.id, freshCheckpointRecord);

        mutableTask.checkpoint = freshCheckpointRecord;
        mutableTask.lastCheckpointAt = freshCheckpointRecord.timestamp;
        await this.storage.saveTask(mutableTask);

        return freshCheckpointRecord;
    }

    public async restoreCheckpoint(taskId: string): Promise<TaskCheckpoint | null> {
        return this.storage.getCheckpoint(taskId);
    }

    // ============================================================================
    // Auto-Recovery Management Operations
    // ============================================================================

    /**
     * Sweeps, calculates strategies, and loops execution threads for all interrupted tasks.
     */
    public async recoverTasks(): Promise<RecoveryPlan[]> {
        if (this.isRecovering) {
            console.warn('[RecoveryManager] Execution Blocked: High-priority auto-recovery pass is already running.');
            return [];
        }

        this.isRecovering = true;
        const generatedActionPlans: RecoveryPlan[] = [];

        try {
            const interruptedTasks = await this.detectInterruptedTasks();

            for (const singleTask of interruptedTasks) {
                const actionPlan = await this.createRecoveryPlan(singleTask);
                generatedActionPlans.push(actionPlan);
            }

            for (const actionPlan of generatedActionPlans) {
                await this.executeRecoveryPlan(actionPlan);
            }
        } finally {
            this.isRecovering = false;
        }

        return generatedActionPlans;
    }

    private async createRecoveryPlan(task: Task): Promise<RecoveryPlan> {
        const historicalCheckpoint = await this.restoreCheckpoint(task.id);

        if (!historicalCheckpoint) {
            return {
                taskId: task.id,
                checkpoint: null,
                action: 'manual_review',
                reason: 'Infrastructure Mismatch: Persistent checkpoint trace index could not be located.',
                requiresUserInput: true,
            };
        }

        if ((task.retryCount || 0) >= this.maxRetries) {
            return {
                taskId: task.id,
                checkpoint: historicalCheckpoint,
                action: 'manual_review',
                reason: `Threshold Exceeded: Retries crashed past maximum runtime allocation constraints (${this.maxRetries}).`,
                requiresUserInput: true,
            };
        }

        switch (task.status) {
            case 'planning':
                return {
                    taskId: task.id,
                    checkpoint: historicalCheckpoint,
                    action: 'resume',
                    reason: 'Auto-Recovery Routine: Resuming active reasoning loop pass from saved checkpoint data.',
                };

            case 'waiting_for_tool':
            case 'executing_tool':
                return {
                    taskId: task.id,
                    checkpoint: historicalCheckpoint,
                    action: 'retry',
                    reason: 'Auto-Recovery Routine: Re-dispatching tool execution pass following unexpected workflow termination.',
                };

            case 'working':
                return {
                    taskId: task.id,
                    checkpoint: historicalCheckpoint,
                    action: 'resume',
                    reason: 'Auto-Recovery Routine: Restoring active worker nodes using preserved context buffers.',
                };

            default:
                return {
                    taskId: task.id,
                    checkpoint: historicalCheckpoint,
                    action: 'manual_review',
                    reason: `Unrecognized State Drift: Task process contains unsupported processing status flag: "${task.status}"`,
                    requiresUserInput: true,
                };
        }
    }

    private async executeRecoveryPlan(plan: RecoveryPlan): Promise<void> {
        const matchingLiveTask = await this.storage.getTask(plan.taskId);
        if (!matchingLiveTask) {
            this.emit('recovery_failed', { taskId: plan.taskId, reason: 'Target workflow task instance lacks database records.' });
            return;
        }

        console.log(`[RecoveryManager] Dispatched operational mode "${plan.action}" to resolve task trace: ${plan.taskId}`);

        const executionTrackingId = randomUUID();
        const runtimeRecoveryState: MutableRecoveryState = {
            id: executionTrackingId,
            taskId: plan.taskId,
            checkpoint: plan.checkpoint,
            status: 'pending',
            attempts: matchingLiveTask.retryCount || 0,
            maxAttempts: this.maxRetries,
            lastAttemptAt: new Date().toISOString(),
            recoveryLog: [`Starting execution track pass. Root context signature: ${plan.reason}`],
        };

        // Cache indexing to allow O(1) tracking lookups
        this.recoveryStates.set(executionTrackingId, runtimeRecoveryState);
        this.taskIdToRecoveryId.set(plan.taskId, executionTrackingId);

        this.emit('recovery_started', { taskId: plan.taskId, action: plan.action });

        try {
            switch (plan.action) {
                case 'resume':
                    if (plan.checkpoint) await this.resumeTask(matchingLiveTask, plan.checkpoint);
                    break;
                case 'retry':
                    if (plan.checkpoint) await this.retryTask(matchingLiveTask, plan.checkpoint);
                    break;
                case 'abandon':
                    await this.abandonTask(matchingLiveTask);
                    break;
                case 'manual_review':
                    await this.requestManualReview(matchingLiveTask, plan.reason);
                    break;
            }

            runtimeRecoveryState.status = 'recovered';
            runtimeRecoveryState.recoveryLog.push(`Task state recovered successfully. Status shifted to operational.`);
            this.emit('recovery_complete', { taskId: plan.taskId, action: plan.action });
        } catch (err) {
            const capturedErrorMessage = err instanceof Error ? err.message : 'Unknown exception intercepted during structural thread recovery.';

            runtimeRecoveryState.status = 'failed';
            runtimeRecoveryState.recoveryLog.push(`Critical Recovery Error: ${capturedErrorMessage}`);
            this.emit('recovery_failed', { taskId: plan.taskId, error: capturedErrorMessage });
        } finally {
            // Guarantees persistence sync regardless of runtime processing success or pipeline failures
            await this.storage.saveRecoveryState(runtimeRecoveryState);
        }
    }

    // ============================================================================
    // Isolated Core Task State Modification Methods
    // ============================================================================

    private async resumeTask(task: Task, checkpoint: TaskCheckpoint): Promise<void> {
        const mutableTask = task as MutableTask;
        mutableTask.status = checkpoint.status;
        mutableTask.contextBundle = checkpoint.contextBundle;
        mutableTask.plannerIterations = checkpoint.plannerIterations;
        mutableTask.toolExecutions = [...checkpoint.toolExecutions];
        mutableTask.steps = [...checkpoint.steps];
        mutableTask.interrupted = false;
        mutableTask.retryCount = (mutableTask.retryCount || 0) + 1;

        await this.storage.saveTask(mutableTask);

        this.emit('task_resumed', {
            taskId: mutableTask.id,
            status: mutableTask.status,
            checkpoint,
        });

        if (this.restartFn) {
            await this.restartFn(mutableTask.id);
        }
    }

    private async retryTask(task: Task, checkpoint: TaskCheckpoint): Promise<void> {
        const mutableTask = task as MutableTask;
        mutableTask.status = checkpoint.status;
        mutableTask.contextBundle = checkpoint.contextBundle;
        mutableTask.plannerIterations = checkpoint.plannerIterations;
        mutableTask.toolExecutions = [...checkpoint.toolExecutions];
        mutableTask.steps = [...checkpoint.steps];
        mutableTask.interrupted = false;
        mutableTask.retryCount = (mutableTask.retryCount || 0) + 1;

        if (mutableTask.steps.length > 0) {
            const tailStepIndex = mutableTask.steps[mutableTask.steps.length - 1];
            if (tailStepIndex && tailStepIndex.type === 'tool_request') {
                mutableTask.steps.pop();
            }
        }

        await this.storage.saveTask(mutableTask);

        this.emit('task_retry', {
            taskId: mutableTask.id,
            attempt: mutableTask.retryCount,
        });

        if (this.restartFn) {
            await this.restartFn(mutableTask.id);
        }
    }

    private async abandonTask(task: Task): Promise<void> {
        const mutableTask = task as MutableTask;
        mutableTask.status = 'failed';
        mutableTask.interrupted = true;
        await this.storage.saveTask(mutableTask);

        this.emit('task_abandoned', {
            taskId: mutableTask.id,
            reason: 'System Pipeline Override: Recovery manager opted to abandon un-executable task matrix.',
        });
    }

    private async requestManualReview(task: Task, reason: string): Promise<void> {
        const mutableTask = task as MutableTask;
        mutableTask.status = 'stalled';
        await this.storage.saveTask(mutableTask);

        this.emit('manual_review_needed', {
            taskId: mutableTask.id,
            task: mutableTask,
            reason,
        });
    }

    // ============================================================================
    // Operator Manual Intervention Methods
    // ============================================================================

    public async manualResume(taskId: string): Promise<void> {
        const activeTaskInstance = await this.storage.getTask(taskId);
        if (!activeTaskInstance) throw new ReferenceError(`Operator Error: Task identity reference matching "${taskId}" not found.`);

        const structuredCheckpoint = await this.restoreCheckpoint(taskId);
        if (!structuredCheckpoint) throw new ReferenceError(`Operator Error: Missing required checkpoint markers to execute step restoration on "${taskId}".`);

        await this.resumeTask(activeTaskInstance, structuredCheckpoint);
    }

    public async manualRetry(taskId: string): Promise<void> {
        const activeTaskInstance = await this.storage.getTask(taskId);
        if (!activeTaskInstance) throw new ReferenceError(`Operator Error: Task identity reference matching "${taskId}" not found.`);

        const structuredCheckpoint = await this.restoreCheckpoint(taskId);
        if (!structuredCheckpoint) throw new ReferenceError(`Operator Error: Missing required checkpoint markers to execute retry routine on "${taskId}".`);

        const mutableTask = activeTaskInstance as MutableTask;
        mutableTask.retryCount = 0;
        await this.retryTask(mutableTask, structuredCheckpoint);
    }

    public async manualAbandon(taskId: string): Promise<void> {
        const targetedTask = await this.storage.getTask(taskId);
        if (!targetedTask) return;
        await this.abandonTask(targetedTask);
    }

    // ============================================================================
    // Telemetry Metrics Resolution Mappings
    // ============================================================================

    public getRecoveryState(taskId: string): RecoveryState | null {
        const registeredTrackingId = this.taskIdToRecoveryId.get(taskId);
        if (!registeredTrackingId) return null;
        return this.recoveryStates.get(registeredTrackingId) || null;
    }

    public listRecoveryStates(): RecoveryState[] {
        return Array.from(this.recoveryStates.values());
    }

    public isRecoveringTask(taskId: string): boolean {
        const targetsTrackingId = this.taskIdToRecoveryId.get(taskId);
        if (!targetsTrackingId) return false;

        const operationalStateRecord = this.recoveryStates.get(targetsTrackingId);
        return operationalStateRecord ? operationalStateRecord.status === 'pending' : false;
    }
}