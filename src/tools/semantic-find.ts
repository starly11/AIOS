/**
 * @fileoverview AIOS Semantic Cross-Referencing Search Engine
 * Aggregates text grep patterns, filename weights, abstract dependency link proximity, 
 * and git blame modification epochs to calculate a unified file relevance score matrix.
 * @version 1.0.0
 */

import { existsSync, readFileSync, statSync } from 'fs';
import { basename, resolve, normalize } from 'path';
import { glob } from 'glob';
import { grepSearch } from './grep.js';
import { buildImportGraph, findDependents, findDependencies } from './import-graph.js';
import { getFileBlame } from './git-blame.js';
import type { ImportGraph } from './import-graph.js';
import type {
    FileMatch,
    SemanticSearchRequest,
    SemanticSearchResult
} from '../shared/types.js';

// Mutable version for internal use
type MutableFileMatch = {
    path: string;
    score: number;
    reason: string;
    lines?: string[];
    imports?: string[];
    blameInfo?: {
        author: string;
        lastModified: string;
        commit: string;
    };
};

/**
 * Normalizes system paths to maintain standard slash integrity across execution platforms.
 */
function normalizeSystemPath(targetPath: string): string {
    return resolve(normalize(targetPath)).replace(/\\/g, '/');
}

export default class SemanticFinder {
    private readonly rootDir: string;
    private importGraph: ImportGraph | null = null;
    private readonly fileCache: Map<string, { readonly content: string; readonly lastScannedMs: number }> = new Map();

    constructor(rootDir: string) {
        this.rootDir = normalizeSystemPath(rootDir);
    }

    /**
     * Initializes static analytical components and triggers the dependency graph builder pass.
     */
    async initialize(): Promise<void> {
        console.log('[SemanticFinder] Building structural directory import graph...');
        this.importGraph = await buildImportGraph(this.rootDir);
        console.log(`[SemanticFinder] Graph compilation complete. Registered nodes: ${this.importGraph.nodes.size}`);
    }

    /**
     * Computes multi-dimensional relevance matrix matching a query payload criterion against workspace assets.
     */
    async search(request: SemanticSearchRequest): Promise<SemanticSearchResult> {
        const startTimeEpoch = Date.now();
        const { query, maxFiles = 10, includeImports = true, includeBlame = true } = request;

        if (!query || query.trim() === '') {
            return { matches: [], totalScanned: 0, duration: 0, query: query || '' };
        }

        // Explicit internal mapping matrix matching absolute path keys to concrete Match records
        const scoredFilesMap = new Map<string, MutableFileMatch>();

        const getOrCreateMatchRecord = (absolutePath: string): MutableFileMatch => {
            const standardPath = normalizeSystemPath(absolutePath);
            let record = scoredFilesMap.get(standardPath);
            if (!record) {
                record = {
                    path: standardPath,
                    score: 0,
                    reason: '',
                    lines: [],
                };
                scoredFilesMap.set(standardPath, record);
            }
            return record;
        };

        // ============================================================================
        // 1. Context Content Matching Engine (Grep Search Pass)
        // ============================================================================
        try {
            console.log(`[SemanticFinder] Initiating stream text grep check for: "${query}"`);
            const grepHits = await grepSearch({
                pattern: query,
                path: this.rootDir,
                maxResults: 100,
                contextLines: 0,
            });

            for (const hit of grepHits) {
                const fileRecord = getOrCreateMatchRecord(hit.file);
                fileRecord.score += 10;
                fileRecord.lines = [...(fileRecord.lines || []), `Line ${hit.line}: ${hit.match}`];

                const contextualReason = `matched text pattern "${query}" (+10)`;
                fileRecord.reason = fileRecord.reason ? `${fileRecord.reason}; ${contextualReason}` : contextualReason;
            }
        } catch (grepFault) {
            console.warn('[SemanticFinder Warning] Grep execution pass degraded or encountered error:', grepFault);
        }

        // ============================================================================
        // 2. Lexical File Name Similarity Evaluation Matrix
        // ============================================================================
        console.log(`[SemanticFinder] Evaluating filename token distances...`);
        const discoverableFiles = await glob('**/*', {
            cwd: this.rootDir,
            ignore: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/coverage/**'],
            nodir: true,
            absolute: true,
        });

        const queryTokenLower = query.toLowerCase();
        const splitQueryWords = queryTokenLower.split(/\s+/).filter(word => word.length > 0);

        for (const absoluteFile of discoverableFiles) {
            const normalizedFile = normalizeSystemPath(absoluteFile);
            const fileBaseName = basename(normalizedFile).toLowerCase();
            let accumulatedFileScore = 0;
            const associatedReasons: string[] = [];

            if (fileBaseName === queryTokenLower ||
                fileBaseName === `${queryTokenLower}.ts` ||
                fileBaseName === `${queryTokenLower}.js` ||
                fileBaseName === `${queryTokenLower}.tsx`) {
                accumulatedFileScore += 50;
                associatedReasons.push('exact lexical filename identity match (+50)');
            }

            for (const wordToken of splitQueryWords) {
                if (fileBaseName.includes(wordToken)) {
                    accumulatedFileScore += 5;
                    associatedReasons.push(`filename segment containing substring token "${wordToken}" (+5)`);
                }
            }

            if (accumulatedFileScore > 0) {
                const fileRecord = getOrCreateMatchRecord(normalizedFile);
                fileRecord.score += accumulatedFileScore;

                const evaluationPayload = associatedReasons.join(', ');
                fileRecord.reason = fileRecord.reason ? `${fileRecord.reason}; ${evaluationPayload}` : evaluationPayload;
            }
        }

        // ============================================================================
        // 3. Structural Link Traversal Amplification (Import Graph Pass)
        // ============================================================================
        if (includeImports && this.importGraph) {
            console.log(`[SemanticFinder] Traversing link proximity intersections...`);

            const prioritizedTargetSeeds = Array.from(scoredFilesMap.values())
                .sort((a, b) => b.score - a.score)
                .slice(0, 5)
                .map(record => record.path);

            for (const seedPath of prioritizedTargetSeeds) {
                const downstreamDependents = findDependents(this.importGraph, seedPath);
                for (const dependentModule of downstreamDependents) {
                    const dependentRecord = getOrCreateMatchRecord(dependentModule);
                    dependentRecord.score += 15;

                    const linkageMessage = `downstream dependent linking to highly relevant file ${basename(seedPath)} (+15)`;
                    dependentRecord.reason = dependentRecord.reason ? `${dependentRecord.reason}; ${linkageMessage}` : linkageMessage;
                }

                const upstreamDependencies = findDependencies(this.importGraph, seedPath, 2);
                for (const dependencyModule of upstreamDependencies) {
                    const dependencyRecord = getOrCreateMatchRecord(dependencyModule);
                    dependencyRecord.score += 10;

                    const reverseLinkageMessage = `upstream operational provider imported by ${basename(seedPath)} (+10)`;
                    dependencyRecord.reason = dependencyRecord.reason ? `${dependencyRecord.reason}; ${reverseLinkageMessage}` : reverseLinkageMessage;
                }
            }
        }

        // ============================================================================
        // 4. Chronological Code Activity Assessment (Git Blame Pass)
        // ============================================================================
        if (includeBlame) {
            console.log(`[SemanticFinder] Evaluating contextual commit velocities...`);
            try {
                const structuralSourceFiles = await glob('**/*.{ts,js,jsx,tsx,py,go}', {
                    cwd: this.rootDir,
                    ignore: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/coverage/**'],
                    absolute: true,
                });

                // Limit the heavy external Git pipeline process invocations to an optimized cohort chunk
                const evaluationChunk = structuralSourceFiles.slice(0, 25);

                for (const targetedFile of evaluationChunk) {
                    const normalizedGitFile = normalizeSystemPath(targetedFile);
                    try {
                        const ownershipInfo = await getFileBlame(normalizedGitFile, this.rootDir);
                        if (!ownershipInfo.lastModified) continue;

                        const timeDeltaDays = (Date.now() - new Date(ownershipInfo.lastModified).getTime()) / (1000 * 60 * 60 * 24);

                        if (timeDeltaDays >= 0 && timeDeltaDays < 7) {
                            const gitTargetRecord = getOrCreateMatchRecord(normalizedGitFile);
                            const computedVelocityWeight = Math.max(1, Math.round(20 - timeDeltaDays));

                            gitTargetRecord.score += computedVelocityWeight;
                            const historicalReason = `recently active tracking branch changes authored by ${ownershipInfo.lastAuthor} (+${computedVelocityWeight})`;
                            gitTargetRecord.reason = gitTargetRecord.reason ? `${gitTargetRecord.reason}; ${historicalReason}` : historicalReason;

                            gitTargetRecord.blameInfo = {
                                author: ownershipInfo.lastAuthor,
                                lastModified: ownershipInfo.lastModified,
                                commit: ownershipInfo.blames[ownershipInfo.blames.length - 1]?.commit || 'untracked',
                            };
                        }
                    } catch {
                        // Suppress file instances outside local active Git repository trees
                    }
                }
            } catch (gitContextException) {
                console.warn('[SemanticFinder Warning] High-level repository blame run exception:', gitContextException);
            }
        }

        // ============================================================================
        // 5. Normalization, Filtering, and Final Context Stitching
        // ============================================================================
        const consolidatedMatches: FileMatch[] = [];

        for (const finalMatch of Array.from(scoredFilesMap.values())
            .filter(m => m.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, maxFiles)) {
            let processedMatch: MutableFileMatch = { ...finalMatch };

            if (existsSync(finalMatch.path)) {
                try {
                    let fileTextContent = '';
                    const currentStat = statSync(finalMatch.path);
                    const memoizedEntry = this.fileCache.get(finalMatch.path);

                    if (memoizedEntry && memoizedEntry.lastScannedMs === currentStat.mtimeMs) {
                        fileTextContent = memoizedEntry.content;
                    } else {
                        fileTextContent = readFileSync(finalMatch.path, 'utf-8');
                        this.fileCache.set(finalMatch.path, {
                            content: fileTextContent,
                            lastScannedMs: currentStat.mtimeMs,
                        });
                    }

                    const fileLines = fileTextContent.split('\n');
                    const proximityWindowSnippets: string[] = [];

                    for (let index = 0; index < fileLines.length; index++) {
                        if (fileLines[index].toLowerCase().includes(queryTokenLower)) {
                            const boundsStart = Math.max(0, index - 2);
                            const boundsEnd = Math.min(fileLines.length, index + 3);

                            const windowChunk = fileLines.slice(boundsStart, boundsEnd).map(l => l.trim());
                            proximityWindowSnippets.push(...windowChunk);

                            if (proximityWindowSnippets.length >= 10) break;
                        }
                    }

                    if (proximityWindowSnippets.length > 0) {
                        processedMatch.lines = proximityWindowSnippets.slice(0, 10);
                    } else if (!finalMatch.lines || finalMatch.lines.length === 0) {
                        processedMatch.lines = fileLines.slice(0, 5).map(l => l.trim());
                    }

                    if (includeImports && this.importGraph) {
                        const correspondingNode = this.importGraph.nodes.get(finalMatch.path);
                        if (correspondingNode && correspondingNode.imports.length > 0) {
                            processedMatch.imports = correspondingNode.imports.map(edge => edge.target);
                        }
                    }
                } catch {
                    // Gracefully isolate file locks or access permission denials
                }
            }

            consolidatedMatches.push(processedMatch as FileMatch);
        }

        return {
            matches: Object.freeze(consolidatedMatches),
            totalScanned: scoredFilesMap.size,
            duration: Date.now() - startTimeEpoch,
            query,
        };
    }

    /**
     * Fast-path abstraction executing a standard matrix run returning array strings of relevant resources.
     */
    async findRelevantFiles(query: string, maxFiles: number = 10): Promise<readonly string[]> {
        const searchResultPayload = await this.search({
            query,
            maxFiles,
            includeImports: true,
            includeBlame: true,
            projectPath: this.rootDir,
        });

        return Object.freeze(searchResultPayload.matches.map(matchRecord => matchRecord.path));
    }
}