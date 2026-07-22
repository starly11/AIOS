/**
 * @fileoverview Strategy Engine - Deterministic investigation strategy selection
 * Receives user request, selects investigation methodology, produces InvestigationPlan.
 */

import { EventEmitter } from 'events';
import type { WorkspaceSnapshot } from '../workspace-intelligence/workspace-snapshot.js';
import type {
    InvestigationStrategy,
    StrategyCategory,
    StrategyDetectionResult,
    InvestigationPlan,
    InvestigationMetrics,
    ToolRequest,
} from './strategy-types.js';
import { StrategyRegistry } from './strategy-registry.js';
import { AIOSLogger } from '../logging/logger.js';

// Import all strategies
import { AuthenticationStrategy } from './strategies/authentication.js';
import { AuthorizationStrategy } from './strategies/authorization.js';
import { ConfigurationStrategy } from './strategies/configuration.js';
import { BuildStrategy } from './strategies/build.js';
import { CompilationStrategy } from './strategies/compilation.js';
import { DependencyStrategy } from './strategies/dependency.js';
import { DatabaseStrategy } from './strategies/database.js';
import { ApiStrategy } from './strategies/api.js';
import { NetworkingStrategy } from './strategies/networking.js';
import { DockerStrategy } from './strategies/docker.js';
import { EnvironmentStrategy } from './strategies/environment.js';
import { FilesystemStrategy } from './strategies/filesystem.js';
import { GitStrategy } from './strategies/git.js';
import { TestingStrategy } from './strategies/testing.js';
import { PerformanceStrategy } from './strategies/performance.js';
import { MemoryStrategy } from './strategies/memory.js';
import { CrashStrategy } from './strategies/crash.js';
import { RuntimeStrategy } from './strategies/runtime.js';
import { FallbackStrategy } from './strategies/fallback.js';

export class StrategyEngine extends EventEmitter {
    private readonly registry: StrategyRegistry;
    private readonly logger: AIOSLogger;
    private readonly metrics: InvestigationMetrics[] = [];

    constructor(logger: AIOSLogger) {
        super();
        this.logger = logger;
        this.registry = new StrategyRegistry();
        this.registerBuiltinStrategies();
    }

    private registerBuiltinStrategies(): void {
        const strategies: InvestigationStrategy[] = [
            new AuthenticationStrategy(),
            new AuthorizationStrategy(),
            new ConfigurationStrategy(),
            new BuildStrategy(),
            new CompilationStrategy(),
            new DependencyStrategy(),
            new DatabaseStrategy(),
            new ApiStrategy(),
            new NetworkingStrategy(),
            new DockerStrategy(),
            new EnvironmentStrategy(),
            new FilesystemStrategy(),
            new GitStrategy(),
            new TestingStrategy(),
            new PerformanceStrategy(),
            new MemoryStrategy(),
            new CrashStrategy(),
            new RuntimeStrategy(),
            new FallbackStrategy(),
        ];

        for (const strategy of strategies) {
            this.registry.register(strategy);
        }

        this.logger.info('strategy.engine', `Registered ${strategies.length} investigation strategies`);
    }

    /**
     * Select the best strategy for a given request and workspace snapshot.
     */
    selectStrategy(request: string, snapshot: WorkspaceSnapshot): {
        primary: InvestigationStrategy;
        confidence: number;
        alternatives: InvestigationStrategy[];
    } {
        const start = Date.now();
        const detections: Array<{ strategy: InvestigationStrategy; result: StrategyDetectionResult }> = [];

        for (const strategy of this.registry.getAll()) {
            const result = strategy.detect(request, snapshot);
            if (result.confidence > 0) {
                detections.push({ strategy, result });
            }
        }

        // Sort by confidence descending
        detections.sort((a, b) => b.result.confidence - a.result.confidence);

        const primary = detections[0]?.strategy || this.registry.get('unknown')!;
        const confidence = detections[0]?.result.confidence || 0;
        const alternatives = detections.slice(1, 4).map(d => d.strategy);

        this.logger.info('strategy.select', `Selected: ${primary.category} (confidence: ${confidence}) in ${Date.now() - start}ms`);

        return { primary, confidence, alternatives };
    }

    /**
     * Generate a full investigation plan for a request.
     */
    planInvestigation(request: string, snapshot: WorkspaceSnapshot): InvestigationPlan {
        const { primary, confidence, alternatives } = this.selectStrategy(request, snapshot);

        const plan: InvestigationPlan = {
            strategy: primary.category,
            reasoning: `Selected ${primary.name} with ${Math.round(confidence * 100)}% confidence`,
            requiredEvidence: primary.requiredEvidence(request, snapshot),
            priority: Math.round(confidence * 10),
            expectedFiles: this.estimateExpectedFiles(primary, snapshot),
            toolRequests: primary.toolRequests(request, snapshot),
            completionCriteria: primary.completionCriteria(request, snapshot),
            estimatedIterations: this.estimateIterations(confidence),
            alternativeStrategies: alternatives.map(a => a.category),
        };

        this.logger.info('strategy.plan', `Plan: ${plan.strategy}, ${plan.toolRequests.length} tool requests, ~${plan.estimatedIterations} iterations`);

        return plan;
    }

    /**
     * Merge tool requests from multiple strategies.
     */
    mergeToolRequests(
        primary: InvestigationPlan,
        secondaryStrategies: StrategyCategory[],
        request: string,
        snapshot: WorkspaceSnapshot
    ): readonly ToolRequest[] {
        const allRequests: ToolRequest[] = [...primary.toolRequests];

        for (const category of secondaryStrategies) {
            const strategy = this.registry.get(category);
            if (strategy) {
                const additional = strategy.toolRequests(request, snapshot);
                // Avoid duplicates by tool name
                for (const req of additional) {
                    if (!allRequests.some(r => r.tool === req.tool && JSON.stringify(r.params) === JSON.stringify(req.params))) {
                        allRequests.push(req);
                    }
                }
            }
        }

        return allRequests.sort((a, b) => b.priority - a.priority);
    }

    /**
     * Check if investigation is complete based on strategy criteria.
     */
    checkCompletion(
        plan: InvestigationPlan,
        evidenceCollected: number,
        filesRead: number,
        patternsFound: string[],
        iterations: number
    ): { complete: boolean; reason: string } {
        const criteria = plan.completionCriteria;

        if (iterations >= criteria.maxIterations) {
            return { complete: true, reason: `Max iterations (${criteria.maxIterations}) reached` };
        }

        if (filesRead < criteria.minFilesRead) {
            return { complete: false, reason: `Need ${criteria.minFilesRead - filesRead} more files` };
        }

        const missingPatterns = criteria.requiredPatterns.filter(p => !patternsFound.some(f => f.toLowerCase().includes(p)));
        if (missingPatterns.length > 0 && filesRead >= criteria.minFilesRead) {
            return { complete: false, reason: `Missing patterns: ${missingPatterns.join(', ')}` };
        }

        if (evidenceCollected >= criteria.minFilesRead && missingPatterns.length === 0) {
            return { complete: true, reason: 'All criteria met' };
        }

        return { complete: false, reason: 'Collecting evidence' };
    }

    /**
     * Record investigation metrics.
     */
    recordMetrics(metrics: InvestigationMetrics): void {
        this.metrics.push(metrics);
        this.emit('metrics_recorded', metrics);
    }

    /**
     * Get aggregated metrics.
     */
    getMetrics(): {
        totalInvestigations: number;
        averageConfidence: number;
        averageIterations: number;
        successRate: number;
        fallbackRate: number;
        strategyDistribution: Readonly<Record<string, number>>;
    } {
        if (this.metrics.length === 0) {
            return {
                totalInvestigations: 0,
                averageConfidence: 0,
                averageIterations: 0,
                successRate: 0,
                fallbackRate: 0,
                strategyDistribution: {},
            };
        }

        const total = this.metrics.length;
        const avgConfidence = this.metrics.reduce((s, m) => s + m.confidence, 0) / total;
        const avgIterations = this.metrics.reduce((s, m) => s + m.iterations, 0) / total;
        const successCount = this.metrics.filter(m => m.success).length;
        const fallbackCount = this.metrics.filter(m => m.fallbackUsed).length;

        const strategyDist: Record<string, number> = {};
        for (const m of this.metrics) {
            strategyDist[m.strategy] = (strategyDist[m.strategy] || 0) + 1;
        }

        return {
            totalInvestigations: total,
            averageConfidence: Math.round(avgConfidence * 100) / 100,
            averageIterations: Math.round(avgIterations * 10) / 10,
            successRate: Math.round((successCount / total) * 100) / 100,
            fallbackRate: Math.round((fallbackCount / total) * 100) / 100,
            strategyDistribution: strategyDist,
        };
    }

    getRegistry(): StrategyRegistry {
        return this.registry;
    }

    private estimateExpectedFiles(_strategy: InvestigationStrategy, snapshot: WorkspaceSnapshot): string[] {
        const files: string[] = [];

        // Add config files relevant to strategy
        for (const config of snapshot.configFiles.slice(0, 3)) {
            files.push(config.path);
        }

        // Add entry points
        if (snapshot.entryPoints.main) {
            files.push(snapshot.entryPoints.main);
        }

        return files;
    }

    private estimateIterations(confidence: number): number {
        if (confidence >= 0.8) return 2;
        if (confidence >= 0.5) return 3;
        return 4;
    }
}
