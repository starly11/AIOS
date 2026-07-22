/**
 * @fileoverview Memory Strategy - Investigates memory-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const MEMORY_KEYWORDS = [
    'memory', 'leak', 'heap', 'stack', 'allocation',
    'gc', 'garbage', 'oom', 'out of memory', 'buffer',
];

export class MemoryStrategy implements InvestigationStrategy {
    readonly category = 'memory' as const;
    readonly name = 'Memory Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = MEMORY_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'memory', confidence: 0.85, reasoning: `Multiple memory keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'memory', confidence: 0.6, reasoning: `Memory keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'memory', confidence: 0, reasoning: 'No memory indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Memory allocation patterns',
            'Object lifecycle',
            'Event listener cleanup',
            'Buffer management',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'new |delete |alloc|free|malloc|buffer|Buffer', directory: snapshot.rootPath, maxResults: 20 },
                priority: 9,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'addEventListener|removeEventListener', directory: snapshot.rootPath, maxResults: 15 },
                priority: 7,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['memory', 'alloc', 'free', 'buffer', 'leak'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'memory',
            reasoning: 'Fallback: Generic memory investigation',
            requiredEvidence: ['Memory patterns'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['crash', 'performance'],
        };
    }
}
