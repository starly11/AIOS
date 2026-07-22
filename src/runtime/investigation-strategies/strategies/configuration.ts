/**
 * @fileoverview Configuration Strategy - Investigates config-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const CONFIG_KEYWORDS = [
    'config', 'configuration', 'settings', 'env', 'environment',
    'variable', 'dotenv', 'properties', 'yaml', 'yml', 'json',
    'toml', 'ini', 'secret', 'key', 'value',
];

export class ConfigurationStrategy implements InvestigationStrategy {
    readonly category = 'configuration' as const;
    readonly name = 'Configuration Investigation';

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = CONFIG_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'configuration', confidence: 0.85, reasoning: `Multiple config keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'configuration', confidence: 0.6, reasoning: `Config keyword detected: ${keywordMatches[0]}` };
        }

        if (snapshot.configFiles.length > 3) {
            return { category: 'configuration', confidence: 0.4, reasoning: 'Multiple config files present' };
        }

        return { category: 'configuration', confidence: 0, reasoning: 'No config indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Configuration files',
            'Environment variable usage',
            'Default values',
            'Configuration validation',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        const requests: ToolRequest[] = [
            {
                tool: 'grep.search',
                params: { pattern: 'process\\.env|os\\.environ|std::env', directory: snapshot.rootPath, maxResults: 30 },
                priority: 10,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'config|settings|configuration', directory: snapshot.rootPath, maxResults: 25 },
                priority: 8,
            },
        ];

        if (snapshot.environmentFiles.length > 0) {
            requests.push({
                tool: 'filesystem.read',
                params: { path: `${snapshot.rootPath}/${snapshot.environmentFiles[0]}` },
                priority: 9,
            });
        }

        return requests;
    }

    completionCriteria(_request: string, snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 4,
            requiredPatterns: ['config', 'env', 'settings', 'process.env'],
            requiredConfigFiles: snapshot.configFiles.filter((c: { name: string }) =>
                c.name.includes('.env') || c.name.includes('config') || c.name.includes('settings')
            ).map((c: { name: string }) => c.name).slice(0, 3),
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'configuration',
            reasoning: 'Fallback: Generic config investigation',
            requiredEvidence: ['Config files', 'Environment variables'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'config|env|settings', directory: '.', maxResults: 20 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['environment_variables', 'build_failure'],
        };
    }
}
