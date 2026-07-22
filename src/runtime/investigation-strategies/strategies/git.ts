/**
 * @fileoverview Git Strategy - Investigates git-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const GIT_KEYWORDS = [
    'git', 'commit', 'branch', 'merge', 'rebase', 'stash', 'pull',
    'push', 'fetch', 'clone', 'conflict', 'head', 'remote', 'diff',
];

export class GitStrategy implements InvestigationStrategy {
    readonly category = 'git' as const;
    readonly name = 'Git Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = GIT_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'git', confidence: 0.9, reasoning: `Multiple git keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'git', confidence: 0.7, reasoning: `Git keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'git', confidence: 0, reasoning: 'No git indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Git status',
            'Recent commits',
            'Branch information',
            'Merge conflicts',
        ];
    }

    toolRequests(_request: string, _snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [{
            tool: 'git.blame',
            params: { file: '.' },
            priority: 5,
        }];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 1,
            requiredPatterns: [],
            requiredConfigFiles: [],
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'git',
            reasoning: 'Fallback: Generic git investigation',
            requiredEvidence: ['Git status'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 1, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 1 },
            estimatedIterations: 1,
            alternativeStrategies: [],
        };
    }
}
