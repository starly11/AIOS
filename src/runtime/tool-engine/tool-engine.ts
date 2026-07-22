/**
 * @fileoverview AIOS Core High-Performance Tool Orchestration Engine
 * Enforces sandboxed capability restrictions, evaluates workflow runtime 
 * user approval loops, and tracks comprehensive telemetry history logs.
 * @version 1.0.0
 */

import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import { readFile } from 'fs/promises';
import type {
    ToolDefinition,
    ToolRequest,
    ToolResult,
    ToolExecution,
    WorkspacePermissions,
    StorageAdapter,
} from '../../shared/types.js';
import { toWorkspaceId } from '../../shared/types.js';
import SemanticFinder from '../../tools/semantic-find.js';
import { grepFiles } from '../../tools/grep.js';
import { getFileBlame } from '../../tools/git-blame.js';

interface GrepParams {
    readonly pattern: string;
    readonly directory: string;
    readonly maxResults?: number;
    readonly fileTypes?: string[];
}

export class ToolEngine extends EventEmitter {
    private readonly tools: Map<string, ToolDefinition> = new Map();
    private readonly executions: Map<string, ToolExecution> = new Map();
    private readonly semanticFinders: Map<string, SemanticFinder> = new Map();
    private storage: StorageAdapter | null = null;

    constructor() {
        super();
        this.registerBuiltinTools();
    }

    /**
     * Injects the global persistence context driver to resolve workspace properties safely.
     */
    public setStorageDriver(storage: StorageAdapter): void {
        this.storage = storage;
    }

    private registerBuiltinTools(): void {
        // 1. Filesystem Read Sandboxed Utility
        this.registerTool({
            name: 'filesystem.read',
            paramsSchema: {
                type: 'object',
                properties: {
                    path: { type: 'string' },
                },
                required: ['path'],
            },
            requiredPermission: 'filesystem',
            handler: async (params: unknown, _workspaceId: any): Promise<ToolResult> => {
                const record = params as Record<string, any>;
                const targetPath = String(record['path']);
                const content = await readFile(targetPath, 'utf-8');
                return {
                    id: randomUUID(),
                    requestId: '',
                    status: 'success',
                    data: {
                        path: targetPath,
                        content,
                        size: content.length,
                    },
                    timestamp: new Date().toISOString(),
                };
            },
        });

        // 2. Structured Grep Scanning Utility
        this.registerTool({
            name: 'grep.search',
            paramsSchema: {
                type: 'object',
                properties: {
                    pattern: { type: 'string' },
                    directory: { type: 'string' },
                    maxResults: { type: 'number', default: 50 },
                    fileTypes: { type: 'array', items: { type: 'string' } },
                },
                required: ['pattern', 'directory'],
            },
            requiredPermission: 'grep',
            handler: async (params: unknown, _workspaceId: any): Promise<ToolResult> => {
                const record = params as Record<string, any>;
                const grepArgs: GrepParams = {
                    pattern: String(record['pattern']),
                    directory: String(record['directory']),
                    maxResults: typeof record['maxResults'] === 'number' ? record['maxResults'] : 50,
                };

                const files = await grepFiles({
                    pattern: grepArgs.pattern,
                    directory: grepArgs.directory,
                    maxResults: grepArgs.maxResults,
                });

                return {
                    id: randomUUID(),
                    requestId: '',
                    status: 'success',
                    data: {
                        pattern: grepArgs.pattern,
                        files,
                        count: files.length,
                    },
                    timestamp: new Date().toISOString(),
                };
            },
        });

        // 3. Vector-Space Semantic Finder Routine
        this.registerTool({
            name: 'semantic.search',
            paramsSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string' },
                    maxFiles: { type: 'number', default: 10 },
                },
                required: ['query'],
            },
            requiredPermission: 'semanticSearch',
            handler: async (params: unknown, workspaceId: any): Promise<ToolResult> => {
                const record = params as Record<string, any>;
                const searchTargetQuery = String(record['query']);
                const requestMaxFilesLimit = typeof record['maxFiles'] === 'number' ? record['maxFiles'] : 10;
                const workspaceIdStr = String(workspaceId);

                let finder = this.semanticFinders.get(workspaceIdStr);
                let projectPath = '';
                if (!finder) {
                    const workspace = await this.resolveWorkspaceContext(workspaceIdStr);
                    projectPath = workspace.projectPath;
                    finder = new SemanticFinder(projectPath);
                    await finder.initialize();
                    this.semanticFinders.set(workspaceIdStr, finder);
                } else {
                    projectPath = (finder as any).projectPath || '';
                }

                const result = await finder.search({
                    query: searchTargetQuery,
                    maxFiles: requestMaxFilesLimit,
                    includeImports: true,
                    includeBlame: true,
                    projectPath,
                });

                return {
                    id: randomUUID(),
                    requestId: '',
                    status: 'success',
                    data: {
                        query: searchTargetQuery,
                        matches: result.matches,
                        totalScanned: result.totalScanned,
                        duration: result.duration,
                    },
                    timestamp: new Date().toISOString(),
                };
            },
        });

        // 4. Git Metadata Blame Extraction Layer
        this.registerTool({
            name: 'git.blame',
            paramsSchema: {
                type: 'object',
                properties: {
                    file: { type: 'string' },
                },
                required: ['file'],
            },
            requiredPermission: 'git',
            handler: async (params: unknown, _workspaceId: any): Promise<ToolResult> => {
                const record = params as Record<string, any>;
                const targetedFilePath = String(record['file']);
                const blame = await getFileBlame(targetedFilePath);
                return {
                    id: randomUUID(),
                    requestId: '',
                    status: 'success',
                    data: {
                        file: targetedFilePath,
                        lastModified: blame.lastModified,
                        lastAuthor: blame.lastAuthor,
                        authorship: blame.authorship,
                        totalLines: blame.totalLines,
                    },
                    timestamp: new Date().toISOString(),
                };
            },
        });
    }

    private async resolveWorkspaceContext(workspaceId: string): Promise<{ projectPath: string }> {
        const brandedWorkspaceId = toWorkspaceId(workspaceId);
        if (this.storage) {
            const liveWorkspaceRecord = await this.storage.getWorkspace(brandedWorkspaceId);
            if (liveWorkspaceRecord) return liveWorkspaceRecord;
        }
        throw new ReferenceError(`Execution Engine Error: Workspace container context matching ID "${workspaceId}" is missing. Ensure storage driver is set.`);
    }

    public registerTool(definition: ToolDefinition): void {
        if (this.tools.has(definition.name)) {
            throw new Error(`Tool configuration indexing collision: ${definition.name} has already been bound.`);
        }
        this.tools.set(definition.name, definition);
    }

    public async execute(
        toolRequest: ToolRequest,
        workspaceId: string,
        permissions: WorkspacePermissions
    ): Promise<ToolResult> {
        const executionId = randomUUID();
        let execution: ToolExecution = {
            id: executionId,
            toolRequest,
            result: null,
            status: 'pending',
            startedAt: new Date().toISOString(),
        };

        this.executions.set(execution.id, execution);
        this.emit('execution_started', execution);

        try {
            const tool = this.tools.get(toolRequest.tool);
            if (!tool) {
                throw new Error(`Target component implementation for tool selector "${toolRequest.tool}" is not registered.`);
            }

            const explicitPermissionState = permissions[tool.requiredPermission];

            if (explicitPermissionState === 'denied') {
                const result: ToolResult = {
                    id: executionId,
                    requestId: toolRequest.id,
                    status: 'denied',
                    error: `Execution Refused: Security matrix limits access to execution block: ${toolRequest.tool}`,
                    timestamp: new Date().toISOString(),
                };
                execution = { ...execution, result, status: 'denied' };
                this.executions.set(executionId, execution);
                this.emit('execution_denied', execution);
                return result;
            }

            if (explicitPermissionState === 'ask') {
                this.emit('permission_required', { execution, toolRequest });

                return new Promise<ToolResult>((resolve, reject) => {
                    const maximumApprovalWindowTimeout = setTimeout(() => {
                        cleanApprovalListeners();
                        reject(new Error(`Security Timeout Exception: User authentication window for operational block ${executionId} expired.`));
                    }, 30000);

                    const handleApprovalEvent = (data: { executionId: string }) => {
                        if (data.executionId === executionId) {
                            clearTimeout(maximumApprovalWindowTimeout);
                            cleanApprovalListeners();
                            this.executeApproved(executionId, execution, tool, workspaceId).then(resolve).catch(reject);
                        }
                    };

                    const handleDenialEvent = (data: { executionId: string }) => {
                        if (data.executionId === executionId) {
                            clearTimeout(maximumApprovalWindowTimeout);
                            cleanApprovalListeners();

                            const rejectedResult: ToolResult = {
                                id: executionId,
                                requestId: toolRequest.id,
                                status: 'denied',
                                error: 'Security Authorization rejected by host operator actions.',
                                timestamp: new Date().toISOString(),
                            };
                            execution = { ...execution, result: rejectedResult, status: 'denied' };
                            this.executions.set(executionId, execution);
                            this.emit('execution_denied', execution);
                            resolve(rejectedResult);
                        }
                    };

                    const cleanApprovalListeners = () => {
                        this.removeListener('permission_approved', handleApprovalEvent);
                        this.removeListener('permission_denied', handleDenialEvent);
                    };

                    this.on('permission_approved', handleApprovalEvent);
                    this.on('permission_denied', handleDenialEvent);
                });
            }

            return this.executeApproved(executionId, execution, tool, workspaceId);
        } catch (err) {
            const executionErrorMessage = err instanceof Error ? err.message : 'Unknown unexpected pipeline crash condition execution runtime block.';
            const failureResult: ToolResult = {
                id: executionId,
                requestId: toolRequest.id,
                status: 'error',
                error: executionErrorMessage,
                timestamp: new Date().toISOString(),
            };
            execution = { ...execution, result: failureResult, status: 'failed' };
            this.executions.set(executionId, execution);
            this.emit('execution_failed', execution);
            return failureResult;
        }
    }

    private async executeApproved(
        executionId: string,
        execution: ToolExecution,
        tool: ToolDefinition,
        workspaceId: string
    ): Promise<ToolResult> {
        // Update execution status to executing
        let currentExecution: ToolExecution = { ...execution, status: 'executing' };
        this.executions.set(executionId, currentExecution);

        try {
            const computationExecutionStartEpoch = Date.now();
            const executionResultPayload = await tool.handler(
                execution.toolRequest.params,
                toWorkspaceId(workspaceId)
            );
            const dynamicDurationMetricsMs = Date.now() - computationExecutionStartEpoch;

            const successfulResult: ToolResult = {
                id: executionId,
                requestId: execution.toolRequest.id,
                status: 'success',
                data: executionResultPayload.data,
                duration: dynamicDurationMetricsMs,
                timestamp: new Date().toISOString(),
            };

            currentExecution = { ...currentExecution, result: successfulResult, status: 'complete', completedAt: new Date().toISOString() };
            this.executions.set(executionId, currentExecution);
            this.emit('execution_complete', currentExecution);
            return successfulResult;
        } catch (err) {
            const operationalExceptionString = err instanceof Error ? err.message : 'Tool logic step execution failure exception.';
            const contextFailureResult: ToolResult = {
                id: executionId,
                requestId: execution.toolRequest.id,
                status: 'error',
                error: operationalExceptionString,
                timestamp: new Date().toISOString(),
            };
            currentExecution = { ...currentExecution, result: contextFailureResult, status: 'failed', completedAt: new Date().toISOString() };
            this.executions.set(executionId, currentExecution);
            this.emit('execution_failed', currentExecution);
            return contextFailureResult;
        }
    }

    public getExecution(executionId: string): ToolExecution | null {
        return this.executions.get(executionId) || null;
    }

    public listExecutions(taskId?: string): ToolExecution[] {
        const historicalRecords = Array.from(this.executions.values());
        if (taskId) {
            return historicalRecords.filter(e => e.toolRequest.taskId === taskId);
        }
        return historicalRecords;
    }
}