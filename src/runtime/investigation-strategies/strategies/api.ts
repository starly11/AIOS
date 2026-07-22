/**
 * @fileoverview API Strategy - Investigates API-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const API_KEYWORDS = [
    'api', 'endpoint', 'route', 'router', 'rest', 'graphql',
    'request', 'response', 'http', 'fetch', 'axios', 'curl',
    'controller', 'handler', 'middleware', 'cors', 'headers',
];

const API_FRAMEWORKS = ['express', 'nestjs', 'django', 'flask', 'fastapi', 'spring', 'laravel'];

export class ApiStrategy implements InvestigationStrategy {
    readonly category = 'api' as const;
    readonly name = 'API Investigation';

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = API_KEYWORDS.filter(k => requestLower.includes(k));
        const isApiFramework = API_FRAMEWORKS.includes(snapshot.framework);

        if (keywordMatches.length >= 3) {
            return { category: 'api', confidence: 0.9, reasoning: `Multiple API keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length >= 1 && isApiFramework) {
            return { category: 'api', confidence: 0.8, reasoning: `API keyword with ${snapshot.framework}` };
        }

        return { category: 'api', confidence: 0, reasoning: 'No API indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Route definitions',
            'Controller/handler code',
            'API configuration',
            'Request/response types',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'router|Route|@Get|@Post|app\\.get|app\\.post', directory: snapshot.rootPath, maxResults: 25 },
                priority: 10,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'controller|handler|endpoint|api', directory: snapshot.rootPath, maxResults: 20 },
                priority: 8,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 4,
            requiredPatterns: ['route', 'controller', 'handler', 'request', 'response'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'api',
            reasoning: 'Fallback: Generic API investigation',
            requiredEvidence: ['Routes', 'Controllers'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'route|controller|api', directory: '.', maxResults: 20 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['configuration', 'networking'],
        };
    }
}
