/**
 * @fileoverview Performance Strategy - Investigates performance issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const PERF_KEYWORDS = [
    'performance', 'slow', 'speed', 'latency', 'throughput',
    'optimization', 'optimize', 'bottleneck', 'profiling',
    'benchmark', 'cache', 'memoization', 'lazy', 'async',
];

export class PerformanceStrategy implements InvestigationStrategy {
    readonly category = 'performance' as const;
    readonly name = 'Performance Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = PERF_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'performance', confidence: 0.85, reasoning: `Multiple performance keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'performance', confidence: 0.6, reasoning: `Performance keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'performance', confidence: 0, reasoning: 'No performance indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Hot paths',
            'Async operations',
            'Database queries',
            'Cache usage',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'async|await|Promise|setTimeout', directory: snapshot.rootPath, maxResults: 20 },
                priority: 9,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'SELECT|INSERT|UPDATE|DELETE|query', directory: snapshot.rootPath, maxResults: 15 },
                priority: 8,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['async', 'await', 'query', 'cache'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'performance',
            reasoning: 'Fallback: Generic performance investigation',
            requiredEvidence: ['Async code', 'Queries'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['memory', 'database'],
        };
    }
}
