/**
 * @fileoverview Networking Strategy - Investigates networking issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const NET_KEYWORDS = [
    'network', 'http', 'https', 'tcp', 'udp', 'socket', 'websocket',
    'fetch', 'axios', 'request', 'response', 'timeout', 'connection',
    'dns', 'proxy', 'cors', 'ssl', 'tls', 'port',
];

export class NetworkingStrategy implements InvestigationStrategy {
    readonly category = 'networking' as const;
    readonly name = 'Networking Investigation';

    detect(request: string, _snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = NET_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 3) {
            return { category: 'networking', confidence: 0.85, reasoning: `Multiple networking keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length >= 1) {
            return { category: 'networking', confidence: 0.6, reasoning: `Networking keyword detected: ${keywordMatches[0]}` };
        }

        return { category: 'networking', confidence: 0, reasoning: 'No networking indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'HTTP client configuration',
            'WebSocket setup',
            'Network requests',
            'CORS configuration',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'fetch\\(|axios\\.|http\\.get|WebSocket|socket', directory: snapshot.rootPath, maxResults: 20 },
                priority: 9,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'cors|proxy|ssl|tls', directory: snapshot.rootPath, maxResults: 15 },
                priority: 7,
            },
        ];
    }

    completionCriteria(_request: string, _snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 3,
            requiredPatterns: ['http', 'fetch', 'request', 'response', 'network'],
            requiredConfigFiles: [],
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'networking',
            reasoning: 'Fallback: Generic networking investigation',
            requiredEvidence: ['Network code'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['api', 'configuration'],
        };
    }
}
