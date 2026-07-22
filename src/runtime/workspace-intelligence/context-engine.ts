/**
 * @fileoverview Context Engine - Assembles context for investigations
 * Receives investigation requests, consults WorkspaceSnapshot,
 * determines relevant areas, assembles ContextPackage.
 */

import { readFileSync, statSync, readdirSync } from 'fs';
import { join, extname, relative } from 'path';
import { EventEmitter } from 'events';
import type { WorkspaceSnapshot } from './workspace-snapshot.js';
import type {
    ContextPackage,
    EvidenceFile,
    RepositorySummary,
    LanguageSummary,
    FrameworkSummary,
    InvestigationRecord,
} from './context-package.js';
import type { DependencyGraph } from './dependency-graph.js';
import { RepositoryScanner } from './repository-scanner.js';
import { LightweightDependencyGraph } from './dependency-graph.js';
import { WorkspaceCache } from './workspace-cache.js';
import { WorkspaceWatcher } from './workspace-watcher.js';
import { AIOSLogger } from '../logging/logger.js';

const MAX_FILES_IN_CONTEXT = 30;
const MAX_TOKEN_ESTIMATE = 8000;

interface RankedFile {
    readonly path: string;
    readonly score: number;
    readonly reason: string;
    readonly size: number;
}

export class ContextEngine extends EventEmitter {
    private readonly scanner = new RepositoryScanner();
    private readonly depGraph = new LightweightDependencyGraph();
    private readonly cache: WorkspaceCache;
    private readonly logger: AIOSLogger;
    private watcher: WorkspaceWatcher | null = null;
    private currentSnapshot: WorkspaceSnapshot | null = null;
    private currentDepGraph: DependencyGraph | null = null;
    private readonly investigationHistory: InvestigationRecord[] = [];

    constructor(logger: AIOSLogger, cacheDir?: string) {
        super();
        this.logger = logger;
        this.cache = new WorkspaceCache(cacheDir);
    }

    loadWorkspace(rootPath: string, workspaceId: string): WorkspaceSnapshot {
        const start = Date.now();
        this.logger.info('workspace.load', `Loading workspace: ${rootPath}`);

        const cached = this.cache.get(workspaceId);
        const gitHead = this.getGitHead(rootPath);

        if (cached && !this.cache.isStale(workspaceId, gitHead)) {
            this.logger.info('workspace.cache', 'Cache hit, reusing snapshot');
            this.currentSnapshot = cached;
            this.emit('workspace_loaded', { fromCache: true, duration: Date.now() - start });
            return cached;
        }

        if (cached) {
            this.logger.info('workspace.cache', 'Cache stale, rescanning');
        }

        const snapshot = this.scanner.scan(rootPath, workspaceId);
        this.cache.set(snapshot, gitHead);
        this.currentSnapshot = snapshot;

        // Build dependency graph
        this.currentDepGraph = this.depGraph.build(
            rootPath,
            snapshot.configFiles.map(c => c.name)
        );

        this.logger.info('workspace.scan', `Snapshot created in ${Date.now() - start}ms`);
        this.emit('workspace_loaded', { fromCache: false, duration: Date.now() - start });

        return snapshot;
    }

    refreshWorkspace(): WorkspaceSnapshot | null {
        if (!this.currentSnapshot) return null;
        return this.loadWorkspace(this.currentSnapshot.rootPath, this.currentSnapshot.workspaceId);
    }

    getSnapshot(): WorkspaceSnapshot | null {
        return this.currentSnapshot;
    }

    invalidateWorkspace(workspaceId: string): void {
        this.cache.invalidate(workspaceId);
        if (this.currentSnapshot?.workspaceId === workspaceId) {
            this.currentSnapshot = null;
            this.currentDepGraph = null;
        }
        this.logger.info('workspace.invalidate', `Invalidated workspace ${workspaceId}`);
    }

    startWatching(rootPath: string): void {
        if (this.watcher) this.stopWatching();
        this.watcher = new WorkspaceWatcher();
        this.watcher.on('files_changed', (events) => {
            this.logger.debug('workspace.watcher', `${events.length} file changes detected`);
            this.emit('files_changed', events);
        });
        this.watcher.start(rootPath);
    }

    stopWatching(): void {
        if (this.watcher) {
            this.watcher.stop();
            this.watcher = null;
        }
    }

    getContextPackage(query: string): ContextPackage | null {
        if (!this.currentSnapshot) return null;

        const start = Date.now();
        const rankedFiles = this.rankFilesForQuery(query);
        const evidence = this.buildEvidence(rankedFiles);
        const relevantFiles = rankedFiles.map(f => f.path);
        const repoSummary = this.buildRepositorySummary();
        const langSummary = this.buildLanguageSummary();
        const frameworkSummary = this.buildFrameworkSummary();
        const tokenEstimate = this.estimateTokens(evidence);
        const priorityMap = this.buildPriorityMap(rankedFiles);

        const pkg: ContextPackage = {
            snapshot: this.currentSnapshot,
            evidence,
            relevantFiles,
            repositorySummary: repoSummary,
            languageSummary: langSummary,
            frameworkSummary,
            investigationHistory: [...this.investigationHistory],
            tokenEstimate,
            priorityMap,
        };

        this.investigationHistory.push({
            query,
            timestamp: new Date().toISOString(),
            filesAccessed: relevantFiles,
            duration: Date.now() - start,
        });

        this.logger.info('context.package', `Context package assembled: ${evidence.length} files, ~${tokenEstimate} tokens`);

        return pkg;
    }

    // ============================================================================
    // File Ranking
    // ============================================================================

    private rankFilesForQuery(query: string): RankedFile[] {
        if (!this.currentSnapshot || !this.currentDepGraph) return [];

        const rootPath = this.currentSnapshot.rootPath;
        const queryLower = query.toLowerCase();
        const ranked: RankedFile[] = [];

        // Collect all source files
        const sourceFiles = this.collectSourceFiles(rootPath, 3);

        for (const filePath of sourceFiles) {
            const relPath = relative(rootPath, filePath);
            let score = 0;
            const reasons: string[] = [];

            // Config files get high base score
            if (this.currentSnapshot.configFiles.some(c => c.path === relPath)) {
                score += 30;
                reasons.push('config');
            }

            // Entry points get high score
            const node = this.currentDepGraph.nodes.get(relPath);
            if (node?.isEntry) {
                score += 40;
                reasons.push('entry');
            }

            // Git-modified files get score boost
            if (this.currentSnapshot.gitInfo.isDirty) {
                score += 10;
                reasons.push('dirty');
            }

            // Filename relevance to query
            const filename = extname(filePath) ? filePath.split('/').pop() || '' : '';
            if (queryLower.split(/\s+/).some(word => filename.toLowerCase().includes(word))) {
                score += 25;
                reasons.push('filename-match');
            }

            // Content relevance (shallow check)
            try {
                const content = readFileSync(filePath, 'utf-8').slice(0, 2000);
                const contentLower = content.toLowerCase();
                const queryWords = queryLower.split(/\s+/).filter(w => w.length > 3);
                const matchCount = queryWords.filter(w => contentLower.includes(w)).length;
                if (matchCount > 0) {
                    score += Math.min(matchCount * 10, 30);
                    reasons.push('content-match');
                }
            } catch { /* skip unreadable */ }

            // Framework convention bonus
            if (this.currentSnapshot.framework !== 'unknown') {
                if (relPath.startsWith('src/')) score += 5;
                if (relPath.includes('component')) score += 5;
                if (relPath.includes('service')) score += 5;
                if (relPath.includes('controller')) score += 5;
            }

            // Proximity to entry points via dependency graph
            if (node && node.imports.length > 0) {
                score += 3;
                reasons.push('has-imports');
            }

            if (score > 0) {
                try {
                    const stat = statSync(filePath);
                    ranked.push({ path: relPath, score, reason: reasons.join('+'), size: stat.size });
                } catch { /* ignore */ }
            }
        }

        // Sort by score descending
        ranked.sort((a, b) => b.score - a.score);

        return ranked.slice(0, MAX_FILES_IN_CONTEXT);
    }

    private collectSourceFiles(rootPath: string, maxDepth: number): string[] {
        const files: string[] = [];
        const sourceExts = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.go', '.java', '.cs', '.php']);
        const ignoreDirs = new Set(['node_modules', 'dist', 'build', '.git', 'coverage', 'vendor', 'target', 'tmp']);

        const walk = (dir: string, depth: number) => {
            if (depth > maxDepth) return;
            try {
                const entries = readdirSync(dir);
                for (const entry of entries) {
                    if (ignoreDirs.has(entry) || entry.startsWith('.')) continue;
                    const full = join(dir, entry);
                    try {
                        const stat = require('fs').statSync(full);
                        if (stat.isDirectory()) {
                            walk(full, depth + 1);
                        } else if (sourceExts.has(extname(entry))) {
                            files.push(full);
                        }
                    } catch { /* ignore */ }
                }
            } catch { /* ignore */ }
        };

        walk(rootPath, 0);
        return files;
    }

    private buildEvidence(ranked: RankedFile[]): EvidenceFile[] {
        return ranked.map(f => ({
            path: f.path,
            relevance: f.score,
            reason: f.reason,
            size: f.size,
            language: extname(f.path).slice(1) || 'unknown',
        }));
    }

    private buildRepositorySummary(): RepositorySummary {
        if (!this.currentSnapshot) {
            return { totalFiles: 0, totalDirectories: 0, estimatedLOC: 0, primaryLanguage: 'unknown', languages: [] };
        }

        const dirs = this.currentSnapshot.topLevelDirectories;
        const totalDirs = dirs.length;
        const totalFiles = dirs.reduce((sum, d) => sum + d.fileCount, 0);

        return {
            totalFiles,
            totalDirectories: totalDirs,
            estimatedLOC: 0,
            primaryLanguage: this.currentSnapshot.language,
            languages: [this.currentSnapshot.language],
        };
    }

    private buildLanguageSummary(): LanguageSummary[] {
        if (!this.currentSnapshot) return [];
        return [{
            language: this.currentSnapshot.language,
            fileCount: 1,
            percentage: 100,
        }];
    }

    private buildFrameworkSummary(): FrameworkSummary | null {
        if (!this.currentSnapshot || this.currentSnapshot.framework === 'unknown') return null;
        return {
            framework: this.currentSnapshot.framework,
            version: null,
            configFiles: this.currentSnapshot.configFiles.map(c => c.name),
        };
    }

    private estimateTokens(evidence: EvidenceFile[]): number {
        let estimate = 0;
        for (const file of evidence) {
            // Rough estimate: 1 token per 4 chars
            estimate += Math.ceil(file.size / 4);
        }
        return Math.min(estimate, MAX_TOKEN_ESTIMATE);
    }

    private buildPriorityMap(ranked: RankedFile[]): Readonly<Record<string, number>> {
        const map: Record<string, number> = {};
        for (const f of ranked) {
            map[f.path] = f.score;
        }
        return map;
    }

    private getGitHead(rootPath: string): string | null {
        try {
            const { execSync } = require('child_process');
            return execSync('git rev-parse HEAD', { cwd: rootPath, encoding: 'utf-8' }).trim();
        } catch {
            return null;
        }
    }
}
