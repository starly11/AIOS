/**
 * @fileoverview Runtime Strategy - Investigates runtime exceptions and crashes
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const RUNTIME_KEYWORDS = [
    'runtime', 'exception', 'error', 'crash', 'panic',
    'stack', 'trace', 'unhandled', 'undefined', 'null',
    'reference', 'type', 'syntax', 'bug',
];

export class RuntimeStrategy implements InvestigationStrategy {
    readonly category = 'runtime_exception' as const;
    readonly name = 'Runtime Exception Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = RUNTIME_KEYWORDS.filter(k => requestLower.includes(k));

        const hasRuntimeError = requestLower.includes('runtime') && requestLower.includes('error');
        const hasException = requestLower.includes('exception') || requestLower.includes('unhandled');

        if (hasRuntimeError || hasException) {
            return { category: 'runtime_exception', confidence: 0.9, reasoning: 'Runtime exception explicitly mentioned' };
        }

        if (keywordMatches.length >= 3) {
            return { category: 'runtime_exception', confidence: 0.7, reasoning: `Multiple runtime keywords: ${keywordMatches.join(', ')}` };
        }

        return { category: 'runtime_exception', confidence: 0, reasoning: 'No runtime exception indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Error stack traces',
            'Exception handlers',
            'Try-catch blocks',
            'Error boundaries',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'try|catch|except|raise|throw|panic|error', directory: snapshot.rootPath, maxResults: 25 },
                priority: 10,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'Error|Exception|Fault', directory: snapshot.rootPath, maxResults: 20 },
                priority: 8,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['error', 'exception', 'catch', 'throw', 'try'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'runtime_exception',
            reasoning: 'Fallback: Generic runtime investigation',
            requiredEvidence: ['Error handling code'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'error|exception|catch', directory: '.', maxResults: 15 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['crash', 'testing'],
        };
    }
}
