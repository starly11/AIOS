/**
 * @fileoverview Investigation Strategy Types - Core interfaces for deterministic investigation
 */

import type { WorkspaceSnapshot } from '../workspace-intelligence/workspace-snapshot.js';

export type StrategyCategory =
    | 'authentication' | 'authorization' | 'configuration'
    | 'build_failure' | 'compilation_error' | 'dependency_error'
    | 'database' | 'api' | 'networking' | 'docker'
    | 'environment_variables' | 'filesystem' | 'git'
    | 'testing' | 'performance' | 'memory'
    | 'crash' | 'runtime_exception' | 'unknown';

export interface ToolRequest {
    readonly tool: string;
    readonly params: Record<string, unknown>;
    readonly priority: number;
}

export interface StrategyDetectionResult {
    readonly category: StrategyCategory;
    readonly confidence: number;
    readonly reasoning: string;
}

export interface InvestigationPlan {
    readonly strategy: StrategyCategory;
    readonly reasoning: string;
    readonly requiredEvidence: readonly string[];
    readonly priority: number;
    readonly expectedFiles: readonly string[];
    readonly toolRequests: readonly ToolRequest[];
    readonly completionCriteria: CompletionCriteria;
    readonly estimatedIterations: number;
    readonly alternativeStrategies: readonly StrategyCategory[];
}

export interface CompletionCriteria {
    readonly minFilesRead: number;
    readonly requiredPatterns: readonly string[];
    readonly requiredConfigFiles: readonly string[];
    readonly maxIterations: number;
}

export interface InvestigationMetrics {
    readonly strategy: StrategyCategory;
    readonly confidence: number;
    readonly iterations: number;
    readonly evidenceCollected: number;
    readonly completionTime: number;
    readonly success: boolean;
    readonly fallbackUsed: boolean;
}

export interface InvestigationStrategy {
    readonly category: StrategyCategory;
    readonly name: string;

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult;
    confidence(request: string, snapshot: WorkspaceSnapshot): number;
    requiredEvidence(request: string, snapshot: WorkspaceSnapshot): readonly string[];
    toolRequests(request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[];
    completionCriteria(request: string, snapshot: WorkspaceSnapshot): CompletionCriteria;
    fallback(): InvestigationPlan;
}
