/**
 * @fileoverview Compilation Strategy - Investigates compilation errors
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const COMPILATION_KEYWORDS = [
    'compilation', 'compile', 'typescript', 'tsc', 'type error',
    'syntax error', 'parse error', 'unexpected token',
];

export class CompilationStrategy implements InvestigationStrategy {
    readonly category = 'compilation_error' as const;
    readonly name = 'Compilation Error Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = COMPILATION_KEYWORDS.filter(k => requestLower.includes(k));

        const hasCompileError = requestLower.includes('compil') && requestLower.includes('error');
        const hasTypeError = requestLower.includes('type') && requestLower.includes('error');
        const hasSyntaxError = requestLower.includes('syntax') && requestLower.includes('error');

        if (hasCompileError || hasTypeError || hasSyntaxError) {
            return { category: 'compilation_error', confidence: 0.9, reasoning: 'Compilation error explicitly mentioned' };
        }

        if (keywordMatches.length >= 2) {
            return { category: 'compilation_error', confidence: 0.75, reasoning: `Multiple compilation keywords: ${keywordMatches.join(', ')}` };
        }

        return { category: 'compilation_error', confidence: 0, reasoning: 'No compilation error indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'TypeScript configuration',
            'Type definitions',
            'Import statements',
            'Export declarations',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        const requests: ToolRequest[] = [];

        if (snapshot.tsconfigExists) {
            requests.push({
                tool: 'filesystem.read',
                params: { path: `${snapshot.rootPath}/tsconfig.json` },
                priority: 10,
            });
        }

        requests.push({
            tool: 'grep.search',
            params: { pattern: 'import|export|from.*import|require', directory: snapshot.rootPath, maxResults: 20 },
            priority: 8,
        });

        return requests;
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['import', 'export', 'type', 'interface'],
            requiredConfigFiles: ['tsconfig.json'],
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'compilation_error',
            reasoning: 'Fallback: Generic compilation investigation',
            requiredEvidence: ['TypeScript config', 'Type definitions'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['build_failure', 'dependency_error'],
        };
    }
}
