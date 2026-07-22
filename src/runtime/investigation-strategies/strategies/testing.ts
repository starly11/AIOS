/**
 * @fileoverview Testing Strategy - Investigates test-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const TEST_KEYWORDS = [
    'test', 'testing', 'spec', 'unit', 'integration', 'e2e',
    'vitest', 'jest', 'mocha', 'pytest', 'coverage', 'mock',
    'assert', 'expect', 'describe', 'it',
];

export class TestingStrategy implements InvestigationStrategy {
    readonly category = 'testing' as const;
    readonly name = 'Testing Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = TEST_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'testing', confidence: 0.85, reasoning: `Multiple test keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'testing', confidence: 0.6, reasoning: `Test keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'testing', confidence: 0, reasoning: 'No testing indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Test configuration',
            'Test files',
            'Test utilities',
            'Coverage reports',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'describe\\(|it\\(|test\\(|expect\\(|assert', directory: snapshot.rootPath, maxResults: 25 },
                priority: 10,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'test|spec|__test__|__spec__', directory: snapshot.rootPath, maxResults: 15 },
                priority: 8,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['test', 'describe', 'it', 'expect', 'assert'],
            requiredConfigFiles: [],
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'testing',
            reasoning: 'Fallback: Generic testing investigation',
            requiredEvidence: ['Test files'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'test|spec', directory: '.', maxResults: 15 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['build_failure', 'runtime_exception'],
        };
    }
}
