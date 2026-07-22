/**
 * @fileoverview Environment Strategy - Investigates environment variable issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const ENV_KEYWORDS = [
    'environment', 'env', 'variable', 'dotenv', '.env', 'secret',
    'key', 'token', 'api_key', 'credential', 'process.env', 'os.environ',
];

export class EnvironmentStrategy implements InvestigationStrategy {
    readonly category = 'environment_variables' as const;
    readonly name = 'Environment Variables Investigation';

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = ENV_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'environment_variables', confidence: 0.85, reasoning: `Multiple env keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1 && snapshot.environmentFiles.length > 0) {
            return { category: 'environment_variables', confidence: 0.7, reasoning: 'Env keyword with .env files present' };
        }

        return { category: 'environment_variables', confidence: 0, reasoning: 'No environment variable indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Environment variable files',
            'process.env / os.environ usage',
            'Configuration that reads env vars',
            '.env.example',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        const requests: ToolRequest[] = [];

        for (const envFile of snapshot.environmentFiles.slice(0, 2)) {
            requests.push({
                tool: 'filesystem.read',
                params: { path: `${snapshot.rootPath}/${envFile}` },
                priority: 10,
            });
        }

        requests.push({
            tool: 'grep.search',
            params: { pattern: 'process\\.env|os\\.environ|std::env', directory: snapshot.rootPath, maxResults: 25 },
            priority: 9,
        });

        return requests;
    }

    completionCriteria(_request: string, snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 2,
            requiredPatterns: ['env', 'process.env', 'variable'],
            requiredConfigFiles: snapshot.environmentFiles.slice(0, 2),
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'environment_variables',
            reasoning: 'Fallback: Generic env investigation',
            requiredEvidence: ['.env files', 'env usage'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'process\\.env|\\.env', directory: '.', maxResults: 15 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 1, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 1 },
            estimatedIterations: 1,
            alternativeStrategies: ['configuration'],
        };
    }
}
