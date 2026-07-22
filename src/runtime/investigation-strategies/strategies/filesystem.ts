/**
 * @fileoverview Filesystem Strategy - Investigates filesystem-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const FS_KEYWORDS = [
    'file', 'directory', 'folder', 'path', 'read', 'write', 'open',
    'permission', 'access', 'exists', 'missing', 'not found',
    'enoent', 'eacces', 'symlink',
];

export class FilesystemStrategy implements InvestigationStrategy {
    readonly category = 'filesystem' as const;
    readonly name = 'Filesystem Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = FS_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 3) {
            return { category: 'filesystem', confidence: 0.8, reasoning: `Multiple filesystem keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length >= 1 && (requestLower.includes('not found') || requestLower.includes('enoent'))) {
            return { category: 'filesystem', confidence: 0.7, reasoning: 'Filesystem error keyword detected' };
        }

        return { category: 'filesystem', confidence: 0, reasoning: 'No filesystem indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'File system operations',
            'Path handling',
            'Permission checks',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [{
            tool: 'grep.search',
            params: { pattern: 'readFile|writeFile|open|close|existsSync|mkdir', directory: snapshot.rootPath, maxResults: 20 },
            priority: 9,
        }];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 2,
            requiredPatterns: ['file', 'path', 'read', 'write'],
            requiredConfigFiles: [],
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'filesystem',
            reasoning: 'Fallback: Generic filesystem investigation',
            requiredEvidence: ['File operations'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 1, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 1 },
            estimatedIterations: 1,
            alternativeStrategies: ['configuration'],
        };
    }
}
