/**
 * @fileoverview Fallback Strategy - Default investigation for unknown issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

export class FallbackStrategy implements InvestigationStrategy {
    readonly category = 'unknown' as const;
    readonly name = 'Generic Investigation';

    detect(_request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        return { category: 'unknown', confidence: 0.3, reasoning: 'Default fallback strategy' };
    }

    confidence(_request: string, _snapshot: WorkspaceSnapshot): number {
        return 0.3;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Repository structure',
            'Entry points',
            'Configuration files',
            'README',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [{
            tool: 'grep.search',
            params: { pattern: 'export|module\\.exports|def |fn |func ', directory: snapshot.rootPath, maxResults: 20 },
            priority: 5,
        }];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: [],
            requiredConfigFiles: [],
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'unknown',
            reasoning: 'Fallback of fallback - minimal investigation',
            requiredEvidence: ['Entry points'],
            priority: 1,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 1, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 1 },
            estimatedIterations: 1,
            alternativeStrategies: [],
        };
    }
}
