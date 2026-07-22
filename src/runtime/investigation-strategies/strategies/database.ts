/**
 * @fileoverview Database Strategy - Investigates database-related issues
 */

import type { WorkspaceSnapshot } from '../../workspace-intelligence/workspace-snapshot.js';
import type { InvestigationStrategy, StrategyDetectionResult, InvestigationPlan, ToolRequest, CompletionCriteria } from '../strategy-types.js';

const DB_KEYWORDS = [
    'database', 'db', 'sql', 'postgres', 'mysql', 'sqlite',
    'mongo', 'redis', 'model', 'schema', 'migration', 'query',
    'orm', 'sequelize', 'prisma', 'typeorm', 'knex', 'drizzle',
];

export class DatabaseStrategy implements InvestigationStrategy {
    readonly category = 'database' as const;
    readonly name = 'Database Investigation';

    detect(request: string, snapshot: WorkspaceSnapshot): StrategyDetectionResult {
        const requestLower = request.toLowerCase();
        const keywordMatches = DB_KEYWORDS.filter(k => requestLower.includes(k));

        if (keywordMatches.length >= 3) {
            return { category: 'database', confidence: 0.9, reasoning: `Multiple DB keywords: ${keywordMatches.join(', ')}` };
        }
        if (keywordMatches.length >= 1) {
            return { category: 'database', confidence: 0.7, reasoning: `DB keyword detected: ${keywordMatches[0]}` };
        }

        const hasDbFiles = snapshot.configFiles.some((c: { name: string }) =>
            c.name.toLowerCase().includes('migration') || c.name.toLowerCase().includes('schema')
        );
        if (hasDbFiles) {
            return { category: 'database', confidence: 0.5, reasoning: 'Database-related config files present' };
        }

        return { category: 'database', confidence: 0, reasoning: 'No database indicators' };
    }

    confidence(request: string, snapshot: WorkspaceSnapshot): number {
        return this.detect(request, snapshot).confidence;
    }

    requiredEvidence(_request: string, _snapshot: WorkspaceSnapshot): readonly string[] {
        return [
            'Database configuration',
            'Schema definitions',
            'Migration files',
            'Model definitions',
            'ORM configuration',
        ];
    }

    toolRequests(_request: string, snapshot: WorkspaceSnapshot): readonly ToolRequest[] {
        return [
            {
                tool: 'grep.search',
                params: { pattern: 'database|prisma|sequelize|typeorm|mongoose|knex|drizzle', directory: snapshot.rootPath, maxResults: 25 },
                priority: 10,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'schema|migration|model|entity', directory: snapshot.rootPath, maxResults: 20 },
                priority: 8,
            },
            {
                tool: 'grep.search',
                params: { pattern: 'CREATE TABLE|ALTER TABLE|SELECT.*FROM', directory: snapshot.rootPath, maxResults: 15 },
                priority: 7,
            },
        ];
    }

    completionCriteria(_request: string, snapshot: WorkspaceSnapshot): CompletionCriteria {
        return {
            minFilesRead: 4,
            requiredPatterns: ['database', 'schema', 'model', 'query', 'connection'],
            requiredConfigFiles: snapshot.configFiles.filter((c: { name: string }) =>
                c.name.toLowerCase().includes('migration') || c.name.toLowerCase().includes('schema')
            ).map((c: { name: string }) => c.name).slice(0, 2),
            maxIterations: 3,
        };
    }

    fallback(): InvestigationPlan {
        return {
            strategy: 'database',
            reasoning: 'Fallback: Generic database investigation',
            requiredEvidence: ['DB config', 'Schema', 'Models'],
            priority: 5,
            expectedFiles: [],
            toolRequests: [{
                tool: 'grep.search',
                params: { pattern: 'database|schema|model', directory: '.', maxResults: 20 },
                priority: 5,
            }],
            completionCriteria: { minFilesRead: 2, requiredPatterns: [], requiredConfigFiles: [], maxIterations: 2 },
            estimatedIterations: 2,
            alternativeStrategies: ['configuration', 'api'],
        };
    }
}
