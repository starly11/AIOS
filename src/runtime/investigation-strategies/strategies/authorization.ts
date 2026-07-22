/**
 * @fileoverview Authorization Strategy - Investigates authorization issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const AUTHZ_KEYWORDS = [
    'authorization', 'authorize', 'permission', 'role', 'rbac', 'acl',
    'access', 'allowed', 'denied', 'forbidden', '403', 'unauthorized',
    'admin', 'moderator', 'privilege', 'scope',
];

export class AuthorizationStrategy implements InvestigationStrategy {
    readonly category = 'authorization' as const;
    readonly name = 'Authorization Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = AUTHZ_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'authorization', confidence: 0.85, reasoning: `Multiple authz keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'authorization', confidence: 0.65, reasoning: `Authz keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'authorization', confidence: 0, reasoning: 'No authorization indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Role definitions',
            'Permission checks',
            'Access control middleware',
            'Route guards',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [{
            tool: 'grep.search',
            params: { pattern: 'role|permission|authorize|guard|forbidden|403', directory: snapshot.rootPath, maxResults: 20 },
            priority: 9,
        }];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['role', 'permission', 'authorize', 'access'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'authorization',
            reasoning: 'Fallback: Generic authorization investigation',
            requiredEvidence: ['Permission code'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['authentication', 'configuration'],
        };
    }
}
