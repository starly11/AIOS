/**
 * @fileoverview Docker Strategy - Investigates Docker-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const DOCKER_KEYWORDS = [
    'docker', 'container', 'compose', 'dockerfile', 'image',
    'volume', 'network', 'port', 'expose', 'service', 'deploy',
];

export class DockerStrategy implements InvestigationStrategy {
    readonly category = 'docker' as const;
    readonly name = 'Docker Investigation';

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = DOCKER_KEYWORDS.filter(k => requestLower.includes(k));
        const hasDockerFiles = snapshot.dockerFiles.length > 0;

        if (keywordMatches.length >= 2) {
            return { category: 'docker', confidence: 0.9, reasoning: `Multiple Docker keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1 && hasDockerFiles) {
            return { category: 'docker', confidence: 0.8, reasoning: 'Docker keyword with Docker files present' };
        }

        return { category: 'docker', confidence: 0, reasoning: 'No Docker indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Dockerfile',
            'docker-compose.yml',
            '.dockerignore',
            'Docker configuration',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return snapshot.dockerFiles.slice(0, 3).map((dockerFile: string) => ({
            tool: 'filesystem.read',
            params: { path: `${snapshot.rootPath}/${dockerFile}` },
            priority: 10,
        }));
    }

    completionCriteria(_request: string, snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 2,
            requiredPatterns: ['docker', 'FROM', 'RUN', 'COPY', 'EXPOSE'],
            requiredConfigFiles: snapshot.dockerFiles.slice(0, 2),
            maxIterations: 2,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'docker',
            reasoning: 'Fallback: Generic Docker investigation',
            requiredEvidence: ['Dockerfile', 'docker-compose'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 1, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 1 },
            estimatedIterations: 1,
            alternativeStrategies: ['configuration', 'build_failure'],
        };
    }
}
