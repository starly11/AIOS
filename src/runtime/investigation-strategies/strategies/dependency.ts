/**
 * @fileoverview Dependency Strategy - Investigates dependency-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const DEP_KEYWORDS = [
    'dependency', 'dependencies', 'package', 'install', 'npm', 'yarn', 'pnpm',
    'version', 'upgrade', 'update', 'lock', 'conflict', 'missing',
    'module', 'import', 'require', 'resolve',
];

export class DependencyStrategy implements InvestigationStrategy {
    readonly category = 'dependency_error' as const;
    readonly name = 'Dependency Error Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = DEP_KEYWORDS.filter(k => requestLower.includes(k));

        const hasDepError = requestLower.includes('dependenc') && (requestLower.includes('error') || requestLower.includes('fail') || requestLower.includes('missing'));
        const hasModuleError = requestLower.includes('module') && requestLower.includes('error');

        if (hasDepError || hasModuleError) {
            return { category: 'dependency_error', confidence: 0.9, reasoning: 'Dependency/module error explicitly mentioned' };
        }

        if (keywordMatches.length >= 3) {
            return { category: 'dependency_error', confidence: 0.7, reasoning: `Multiple dependency keywords: ${keywordMatches.join(', ')}` };
        }

        return { category: 'dependency_error', confidence: 0, reasoning: 'No dependency error indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Package.json / dependency file',
            'Lock file',
            'node_modules structure',
            `Lock files: ${snapshot.lockFiles.join(', ')}`,
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        const requests: ToolRequest[] = [];

        const pkgConfig = snapshot.configFiles.find((c: { name: string }) => c.name === 'package.json');
        if (pkgConfig) {
            requests.push({
                tool: 'filesystem.read',
                params: { path: `${snapshot.rootPath}/package.json` },
                priority: 10,
            });
        }

        if (snapshot.lockFiles.length > 0) {
            requests.push({
                tool: 'filesystem.read',
                params: { path: `${snapshot.rootPath}/${snapshot.lockFiles[0]}` },
                priority: 8,
            });
        }

        return requests;
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['import', 'require', 'dependencies', 'version'],
            requiredConfigFiles: ['package.json'],
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'dependency_error',
            reasoning: 'Fallback: Generic dependency investigation',
            requiredEvidence: ['Package file', 'Lock file'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'filesystem.read',
                params: { path: './package.json' },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['build_failure', 'configuration'],
        };
    }
}
