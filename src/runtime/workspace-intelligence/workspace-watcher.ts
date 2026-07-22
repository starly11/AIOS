/**
 * @fileoverview Workspace Watcher - Optional file system watcher
 * Tracks created, deleted, modified, renamed files.
 * Updates WorkspaceSnapshot incrementally.
 */

import { watch, type FSWatcher } from 'fs';
import { EventEmitter } from 'events';

export type FileEventType = 'created' | 'deleted' | 'modified' | 'renamed';

export interface FileEvent {
    readonly type: FileEventType;
    readonly path: string;
    readonly timestamp: number;
}

const IGNORE_DIRS = new Set([
    '.git', 'node_modules', 'dist', 'build', '.cache', 'coverage',
    'vendor', 'target', 'out', 'tmp', '.next', '.nuxt', 'venv',
]);

export class WorkspaceWatcher extends EventEmitter {
    private watcher: FSWatcher | null = null;
    private isActive = false;
    private readonly pendingEvents: FileEvent[] = [];
    private flushTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly FLUSH_INTERVAL = 500;

    start(rootPath: string): void {
        if (this.isActive) this.stop();

        try {
            this.watcher = watch(rootPath, { recursive: true }, (eventType, filename) => {
                if (!filename) return;
                if (this.isIgnored(filename)) return;

                const event: FileEvent = {
                    type: eventType === 'rename' ? 'deleted' : 'modified',
                    path: filename,
                    timestamp: Date.now(),
                };

                this.pendingEvents.push(event);
                this.scheduleFlush();
            });
            this.isActive = true;
        } catch { /* watcher unavailable */ }
    }

    stop(): void {
        if (this.watcher) {
            this.watcher.close();
            this.watcher = null;
        }
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        this.isActive = false;
        this.pendingEvents.length = 0;
    }

    getPendingEvents(): readonly FileEvent[] {
        return this.pendingEvents;
    }

    clearEvents(): void {
        this.pendingEvents.length = 0;
    }

    get isWatching(): boolean {
        return this.isActive;
    }

    private scheduleFlush(): void {
        if (this.flushTimer) return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flush();
        }, this.FLUSH_INTERVAL);
    }

    private flush(): void {
        if (this.pendingEvents.length === 0) return;
        const events = [...this.pendingEvents];
        this.pendingEvents.length = 0;
        this.emit('files_changed', events);
    }

    private isIgnored(filename: string): boolean {
        const parts = filename.split('/');
        return parts.some(p => IGNORE_DIRS.has(p));
    }
}
