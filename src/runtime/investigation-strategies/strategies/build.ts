/**
 * @fileoverview Build Strategy - Investigates build/compilation failures
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const BUILD_KEYWORDS = [
    'build', 'compile', 'compilation', 'error', 'fail', 'failure',
    'typescript', 'tsc', 'webpack', 'vite', 'rollup', 'esbuild',
    'make', 'cargo', 'gradle', 'maven', 'npm', 'yarn', 'pnpm',
];

export class BuildStrategy implements InvestigationStrategy {
    readonly category = 'build_failure' as const;
    readonly name = 'Build Failure Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = BUILD_KEYWORDS.filter(k => requestLower.includes(k));

        const hasBuildError = requestLower.includes('build') && (requestLower.includes('error') || requestLower.includes('fail'));
        const hasCompileError = requestLower.includes('compil') && (requestLower.includes('error') || requestLower.includes('fail'));

        if (hasBuildError || hasCompileError) {
            return { category: 'build_failure', confidence: 0.95, reasoning: 'Build/compile error explicitly mentioned' };
        }

        if (keywordMatches.length >= 3) {
            return { category: 'build_failure', confidence: 0.8, reasoning: `Multiple build keywords: ${keywordMatches.join(', ')}` };
        }

        return { category: 'build_failure', confidence: 0, reasoning: 'No build failure indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, snapshot: WorkspaceSnapshot): readonly string[] {
        const evidence: string[] = [
            'Build configuration',
            'TypeScript configuration',
            'Package.json scripts',
            'Error messages',
        ];

        if (snapshot.buildSystem === 'npm' || snapshot.buildSystem === 'yarn' || snapshot.buildSystem === 'pnpm') {
            evidence.push('node_modules integrity');
            evidence.push('Lock file consistency');
        }

        return evidence;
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

        const pkgConfig = snapshot.configFiles.find((c: { name: string }) => c.name === 'package.json');
        if (pkgConfig) {
            requests.push({
                tool: 'filesystem.read',
                params: { path: `${snapshot.rootPath}/package.json` },
                priority: 9,
            });
        }

        requests.push({
            tool: 'grep.search',
            params: { pattern: 'error|Error|ERROR', directory: snapshot.rootPath, maxResults: 20 },
            priority: 7,
        });

        return requests;
    }

    completionCriteria(_request: string, snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['error', 'build', 'compile', 'type'],
            requiredConfigFiles: ['tsconfig.json', 'package.json'].filter(f =>
                snapshot.configFiles.some((c: { name: string }) => c.name === f)
            ),
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'build_failure',
            reasoning: 'Fallback: Generic build investigation',
            requiredEvidence: ['Build config', 'Error messages'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'error|Error', directory: '.', maxResults: 15 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['compilation_error', 'dependency_error'],
        };
    }
}
