/**
 * @fileoverview Crash Strategy - Investigates application crashes
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const CRASH_KEYWORDS = [
    'crash', 'segfault', 'segmentation', 'core dump', 'abort',
    'killed', 'oom', 'out of memory', 'stack overflow',
    'infinite loop', 'deadlock', 'race condition', 'hang',
];

export class CrashStrategy implements InvestigationStrategy {
    readonly category = 'crash' as const;
    readonly name = 'Crash Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = CRASH_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'crash', confidence: 0.9, reasoning: `Multiple crash keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'crash', confidence: 0.75, reasoning: `Crash keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'crash', confidence: 0, reasoning: 'No crash indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Crash logs',
            'Stack traces',
            'Memory usage patterns',
            'Signal handlers',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'signal|SIGSEGV|SIGABRT|SIGTERM|process\\.exit', directory: snapshot.rootPath, maxResults: 15 },
                priority: 9,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'memory|alloc|free|leak|buffer', directory: snapshot.rootPath, maxResults: 15 },
                priority: 7,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['crash', 'error', 'signal', 'memory'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'crash',
            reasoning: 'Fallback: Generic crash investigation',
            requiredEvidence: ['Crash logs'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 1, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 1 },
            estimatedIterations: 1,
            alternativeStrategies: ['runtime_exception', 'memory'],
        };
    }
}
