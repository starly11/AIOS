import type { SQLiteStorage } from '../storage/sqlite.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
    readonly timestamp: string;
    readonly level: LogLevel;
    readonly operation: string;
    readonly taskId?: string;
    readonly provider?: string;
    readonly message: string;
    readonly data?: unknown;
}

export class AIOSLogger {
    private storage: SQLiteStorage | null = null;
    private readonly prefix: string;

    constructor(prefix: string = 'AIOS') {
        this.prefix = prefix;
    }

    setStorage(storage: SQLiteStorage): void {
        this.storage = storage;
    }

    private log(level: LogLevel, operation: string, message: string, context: { taskId?: string; provider?: string; data?: unknown } = {}): void {
        const entry: LogEntry = {
            timestamp: new Date().toISOString(),
            level,
            operation,
            taskId: context.taskId,
            provider: context.provider,
            message,
            data: context.data,
        };

        const tag = context.taskId ? `[${this.prefix}][${operation}][${context.taskId.slice(0, 8)}]` : `[${this.prefix}][${operation}]`;
        const logFn = level === 'error' ? console.error : level === 'warn' ? console.warn : level === 'debug' ? console.debug : console.log;
        logFn(`${tag} ${message}`);

        if (this.storage) {
            this.storage.saveLogEntry(entry).catch(() => {});
        }
    }

    debug(operation: string, message: string, context?: { taskId?: string; provider?: string; data?: unknown }): void {
        this.log('debug', operation, message, context);
    }

    info(operation: string, message: string, context?: { taskId?: string; provider?: string; data?: unknown }): void {
        this.log('info', operation, message, context);
    }

    warn(operation: string, message: string, context?: { taskId?: string; provider?: string; data?: unknown }): void {
        this.log('warn', operation, message, context);
    }

    error(operation: string, message: string, context?: { taskId?: string; provider?: string; data?: unknown }): void {
        this.log('error', operation, message, context);
    }

    taskCreated(taskId: string, prompt: string): void {
        this.info('task.created', `Task created: "${prompt.slice(0, 60)}${prompt.length > 60 ? '...' : ''}"`, { taskId });
    }

    plannerStarted(taskId: string, iteration: number): void {
        this.info('planner.started', `Planner iteration ${iteration} started`, { taskId });
    }

    plannerDecision(taskId: string, status: string, confidence: number): void {
        this.info('planner.decision', `Decision: ${status} (confidence: ${confidence})`, { taskId });
    }

    toolRequested(taskId: string, tool: string): void {
        this.info('tool.requested', `Tool requested: ${tool}`, { taskId });
    }

    toolFinished(taskId: string, tool: string, status: string, duration?: number): void {
        this.info('tool.finished', `Tool ${tool}: ${status}${duration ? ` (${duration}ms)` : ''}`, { taskId });
    }

    workerStarted(taskId: string): void {
        this.info('worker.started', 'Worker started', { taskId });
    }

    promptSent(taskId: string, provider: string): void {
        this.info('prompt.sent', `Prompt sent to ${provider}`, { taskId, provider });
    }

    generationFinished(taskId: string, provider: string): void {
        this.info('generation.finished', `Generation finished on ${provider}`, { taskId, provider });
    }

    responseParsed(taskId: string, length: number): void {
        this.info('response.parsed', `Response parsed (${length} chars)`, { taskId });
    }

    taskCompleted(taskId: string): void {
        this.info('task.completed', 'Task completed', { taskId });
    }

    taskFailed(taskId: string, reason: string): void {
        this.error('task.failed', `Task failed: ${reason}`, { taskId });
    }

    recoveryStarted(taskId: string, action: string): void {
        this.info('recovery.started', `Recovery action: ${action}`, { taskId });
    }

    sessionHealthChecked(sessionId: string, healthy: boolean): void {
        this.debug('session.health', `Session ${sessionId.slice(0, 8)}: ${healthy ? 'healthy' : 'degraded'}`);
    }
}
