/**
 * @fileoverview Authentication Strategy - Investigates auth-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const AUTH_KEYWORDS = [
    'auth', 'login', 'signin', 'signup', 'session', 'token', 'jwt', 'oauth',
    'passport', 'cookie', 'credential', 'password', 'bearer', 'permission',
    'role', 'rbac', 'acl', 'middleware', 'guard', 'protect', 'secure',
];

export class AuthenticationStrategy implements InvestigationStrategy {
    readonly category = 'authentication' as const;
    readonly name = 'Authentication Investigation';

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = AUTH_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 2) {
            return { category: 'authentication', confidence: 0.9, reasoning: `Multiple auth keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length === 1) {
            return { category: 'authentication', confidence: 0.7, reasoning: `Auth keyword detected: ${keywordMatches[0]}` };
        }

        const hasAuthFiles = snapshot.configFiles.some((c: { name: string }) =>
            c.name.toLowerCase().includes('auth') || c.name.toLowerCase().includes('session')
        );
        if (hasAuthFiles) {
            return { category: 'authentication', confidence: 0.5, reasoning: 'Auth-related config files present' };
        }

        return { category: 'authentication', confidence: 0, reasoning: 'No auth indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, snapshot: WorkspaceSnapshot): readonly string[] {
        const evidence: string[] = [
            'Repository structure',
            'Middleware definitions',
            'Route definitions',
            'Environment variables',
        ];

        if (snapshot.framework !== 'unknown') {
            evidence.push(`${snapshot.framework} authentication configuration`);
        }

        return evidence;
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'auth|login|session|token|jwt|passport', directory: snapshot.rootPath, maxResults: 30 },
                priority: 10,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'middleware|guard|protect', directory: snapshot.rootPath, maxResults: 20 },
                priority: 8,
            },
        ];
    }

    completionCriteria(_request: string, snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 5,
            requiredPatterns: ['auth', 'session', 'token', 'middleware'],
            requiredConfigFiles: snapshot.configFiles.filter((c: { name: string }) =>
                c.name.toLowerCase().includes('auth') || c.name.toLowerCase().includes('session')
            ).map((c: { name: string }) => c.name),
            maxIterations: 4,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'authentication',
            reasoning: 'Fallback: Generic auth investigation',
            requiredEvidence: ['Repository structure', 'Route definitions', 'Middleware'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'auth|login|session', directory: '.', maxResults: 20 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 3, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 3 },
            estimatedIterations: 3,
            alternativeStrategies: ['authorization', 'configuration'],
        };
    }
}
