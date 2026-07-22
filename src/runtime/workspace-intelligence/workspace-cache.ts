/**
 * @fileoverview Workspace Cache - Snapshot caching with invalidation
 * Avoids rescanning projects for every task.
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import type { WorkspaceSnapshot } from './workspace-snapshot.js';

export interface CacheEntry {
    readonly snapshot: WorkspaceSnapshot;
    readonly gitHead: string | null;
    readonly cachedAt: number;
}

export class WorkspaceCache {
    private readonly cache = new Map<string, CacheEntry>();
    private readonly cacheDir: string;

    constructor(cacheDir: string = '/tmp/aios-workspace-cache') {
        this.cacheDir = cacheDir;
        this.ensureCacheDir();
        this.loadPersistedCache();
    }

    get(workspaceId: string): WorkspaceSnapshot | null {
        const entry = this.cache.get(workspaceId);
        if (!entry) return null;
        return entry.snapshot;
    }

    set(snapshot: WorkspaceSnapshot, gitHead: string | null): void {
        const entry: CacheEntry = {
            snapshot,
            gitHead,
            cachedAt: Date.now(),
        };
        this.cache.set(snapshot.workspaceId, entry);
        this.persistCache(snapshot.workspaceId, entry);
    }

    invalidate(workspaceId: string): boolean {
        const existed = this.cache.delete(workspaceId);
        this.removePersisted(workspaceId);
        return existed;
    }

    invalidateAll(): void {
        this.cache.clear();
        this.clearPersisted();
    }

    isStale(workspaceId: string, currentGitHead: string | null): boolean {
        const entry = this.cache.get(workspaceId);
        if (!entry) return true;
        return entry.gitHead !== currentGitHead;
    }

    has(workspaceId: string): boolean {
        return this.cache.has(workspaceId);
    }

    private ensureCacheDir(): void {
        if (!existsSync(this.cacheDir)) {
            mkdirSync(this.cacheDir, { recursive: true });
        }
    }

    private persistCache(workspaceId: string, entry: CacheEntry): void {
        try {
            const filePath = join(this.cacheDir, `${workspaceId}.json`);
            writeFileSync(filePath, JSON.stringify(entry, null, 2));
        } catch { /* ignore write errors */ }
    }

    private removePersisted(workspaceId: string): void {
        try {
            const filePath = join(this.cacheDir, `${workspaceId}.json`);
            if (existsSync(filePath)) {
                require('fs').unlinkSync(filePath);
            }
        } catch { /* ignore */ }
    }

    private clearPersisted(): void {
        try {
            const { readdirSync, unlinkSync } = require('fs');
            const files = readdirSync(this.cacheDir);
            for (const file of files) {
                if (file.endsWith('.json')) {
                    unlinkSync(join(this.cacheDir, file));
                }
            }
        } catch { /* ignore */ }
    }

    private loadPersistedCache(): void {
        try {
            const { readdirSync } = require('fs');
            const files = readdirSync(this.cacheDir);
            for (const file of files) {
                if (file.endsWith('.json')) {
                    try {
                        const content = readFileSync(join(this.cacheDir, file), 'utf-8');
                        const entry: CacheEntry = JSON.parse(content);
                        if (entry.snapshot && entry.snapshot.workspaceId) {
                            this.cache.set(entry.snapshot.workspaceId, entry);
                        }
                    } catch { /* ignore corrupted files */ }
                }
            }
        } catch { /* ignore if dir doesn't exist */ }
    }
}
