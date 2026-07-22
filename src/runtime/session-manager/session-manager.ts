/**
 * @fileoverview AIOS System Session Management and Routing Engine
 * Orchestrates reasoning pool allocation matrices, checks execution node health,
 * and maintains continuous status records across available persistence storage drivers.
 * @version 1.0.0
 */

import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import type {
    ReasoningSession,
    SessionRequest,
    ProviderId,
    ProviderRegistration,
} from '../../shared/types.js';
import {
    toSessionId,
    toProviderId,
    toTabId,
    toWorkspaceId,
} from '../../shared/types.js';
import { SQLiteStorage } from '../storage/sqlite.js';
import { ProviderRegistry } from '../provider-registry/provider-registry.js';

export class SessionManager extends EventEmitter {
    private readonly storage: SQLiteStorage;
    private readonly providerRegistry: ProviderRegistry;
    private readonly sessions: Map<string, ReasoningSession> = new Map();
    private healthCheckInterval: NodeJS.Timeout | null = null;

    constructor(storage: SQLiteStorage, providerRegistry: ProviderRegistry) {
        super();
        this.storage = storage;
        this.providerRegistry = providerRegistry;
    }

    async initialize(): Promise<void> {
        await this.loadSessions();
        this.startHealthChecks();
    }

    private async loadSessions(): Promise<void> {
        try {
            const activeRecords = await this.storage.listSessions();
            for (const record of activeRecords) {
                this.sessions.set(record.id, record);
            }
            console.log(`[SessionManager] Successfully synced ${this.sessions.size} persistent reasoning sessions.`);
        } catch (err) {
            console.error('[SessionManager] Failed to populate running workspace cache configurations:', err);
        }
    }

    private startHealthChecks(): void {
        this.healthCheckInterval = setInterval(async () => {
            const activeEvaluationQueue: Promise<void>[] = [];

            for (const [id, session] of this.sessions) {
                if (session.status === 'idle' || session.status === 'busy') {
                    activeEvaluationQueue.push(this.checkSessionHealth(id));
                }
            }

            if (activeEvaluationQueue.length > 0) {
                await Promise.allSettled(activeEvaluationQueue);
            }
        }, 30000);
    }

    // ============================================================================
    // Session Allocation and Lifecycle Operations
    // ============================================================================

    public async requestSession(request: SessionRequest): Promise<ReasoningSession | null> {
        const identifiedProvider = await this.providerRegistry.selectProvider(
            request.role,
            request.workspaceId,
            request.preferredProviderId
        );

        if (!identifiedProvider) {
            this.emit('no_provider_available', { role: request.role, workspaceId: request.workspaceId });
            return null;
        }

        let targetingSession = this.findIdleSession(request.role, identifiedProvider.provider.id);

        if (!targetingSession) {
            targetingSession = await this.createSessionWithProvider(request, identifiedProvider);
        }

        if (targetingSession) {
            targetingSession.status = 'busy';
            targetingSession.lastActiveAt = new Date().toISOString();

            await this.storage.saveSession(targetingSession);
            this.sessions.set(targetingSession.id, targetingSession);

            this.providerRegistry.assignProvider(
                request.workspaceId,
                request.role,
                identifiedProvider.provider.id,
                'Assigned programmatically by active lifecycle scheduler routines.'
            );

            this.emit('session_acquired', targetingSession);
            return targetingSession;
        }

        return null;
    }

    private findIdleSession(role: 'planner' | 'worker', preferredProviderId?: ProviderId): ReasoningSession | null {
        const matchingIdleCandidates = Array.from(this.sessions.values())
            .filter(s => s.role === role && s.status === 'idle');

        if (preferredProviderId) {
            const designatedMatch = matchingIdleCandidates.find(s => s.providerId === preferredProviderId);
            if (designatedMatch) return designatedMatch;
        }

        return matchingIdleCandidates[0] || null;
    }

    private async createSessionWithProvider(
        request: SessionRequest,
        provider: ProviderRegistration
    ): Promise<ReasoningSession> {
        const workspaceContainer = await this.storage.getWorkspace(request.workspaceId);
        if (!workspaceContainer) {
            throw new ReferenceError(`Lifecycle Exception: Targeted workspace sequence identity "${request.workspaceId}" is missing.`);
        }

        const connectedTabRoute = workspaceContainer.connectedTabs.find(
            tab => tab.providerId === provider.provider.id
        );

        if (!connectedTabRoute) {
            throw new Error(`Route Blocked: No active tab automation pipeline routes open for selector target "${provider.provider.id}".`);
        }

        const newSessionRecord: ReasoningSession = {
            id: toSessionId(randomUUID()),
            role: request.role,
            tabId: toTabId(connectedTabRoute.tabId),
            providerId: toProviderId(provider.provider.id),
            status: 'idle',
            createdAt: new Date().toISOString(),
            lastActiveAt: new Date().toISOString(),
            metadata: {
                model: provider.provider.defaultModel,
            },
        };

        await this.storage.saveSession(newSessionRecord);
        this.sessions.set(newSessionRecord.id, newSessionRecord);

        this.emit('session_created', newSessionRecord);
        return newSessionRecord;
    }

    public async releaseSession(sessionId: string): Promise<void> {
        const activeSession = this.sessions.get(toSessionId(sessionId));
        if (!activeSession) {
            throw new ReferenceError(`Purge Failed: No session matches trace registry lookup handle "${sessionId}".`);
        }

        activeSession.status = 'idle';
        activeSession.lastActiveAt = new Date().toISOString();

        await this.storage.saveSession(activeSession);
        this.sessions.set(activeSession.id, activeSession);

        this.emit('session_released', activeSession);
    }

    public async destroySession(sessionId: string): Promise<void> {
        const trackedSession = this.sessions.get(toSessionId(sessionId));
        if (!trackedSession) return;

        await this.storage.deleteSession(toSessionId(sessionId));
        this.sessions.delete(toSessionId(sessionId));

        this.emit('session_destroyed', trackedSession);
    }

    public async switchProvider(
        sessionId: string,
        newProviderId: ProviderId
    ): Promise<ReasoningSession | null> {
        const underlyingSession = this.sessions.get(toSessionId(sessionId));
        if (!underlyingSession) {
            throw new ReferenceError(`Routing Error: Switching failed because targeting session "${sessionId}" does not exist.`);
        }

        const requestedProvider = this.providerRegistry.getProvider(toProviderId(newProviderId));
        if (!requestedProvider) {
            throw new ReferenceError(`Routing Error: Requested provider target registration profile "${newProviderId}" could not be located.`);
        }

        // Locate the parent workspace by matching the session's connected tab
        const workspaces = await this.storage.listWorkspaces();
        const structuralWorkspaceContext = workspaces.find(ws =>
            ws.connectedTabs.some(tab => tab.tabId === underlyingSession.tabId)
        );
        if (!structuralWorkspaceContext) {
            throw new ReferenceError(`Infrastructure Exception: Unable to resolve active environment mappings for workspace container context.`);
        }

        const responsiveTargetTab = structuralWorkspaceContext.connectedTabs.find(
            t => t.providerId === toProviderId(newProviderId)
        );

        if (!responsiveTargetTab) {
            throw new Error(`Pipeline Routing Failure: Target endpoint connection link lacks available tabs under ID "${newProviderId}".`);
        }

        const previousProviderIdTrace = underlyingSession.providerId;
        underlyingSession.providerId = toProviderId(newProviderId);
        underlyingSession.tabId = toTabId(responsiveTargetTab.tabId);
        underlyingSession.lastActiveAt = new Date().toISOString();
        underlyingSession.metadata = {
            ...underlyingSession.metadata,
            switchedFrom: previousProviderIdTrace,
            switchedAt: new Date().toISOString(),
        };

        await this.storage.saveSession(underlyingSession);
        this.sessions.set(underlyingSession.id, underlyingSession);

        this.emit('session_switched', { sessionId, oldProviderId: previousProviderIdTrace, newProviderId: toProviderId(newProviderId) });

        return underlyingSession;
    }

    // ============================================================================
    // Telemetry and Health Checks Subroutines
    // ============================================================================

    private async checkSessionHealth(sessionId: string): Promise<void> {
        const session = this.sessions.get(toSessionId(sessionId));
        if (!session) return;

        try {
            const workspaces = await this.storage.listWorkspaces();
            const parentWorkspace = workspaces.find(ws =>
                ws.connectedTabs.some(t => t.tabId === session.tabId)
            );
            const tabStillConnected = parentWorkspace?.connectedTabs.some(t => t.tabId === session.tabId);

            if (!tabStillConnected) {
                await this.markSessionDegraded(sessionId, 'Tab no longer connected');
            }
        } catch (err) {
            await this.markSessionDegraded(sessionId, err instanceof Error ? err.message : 'Health check failed');
        }
    }

    private async markSessionDegraded(sessionId: string, reason?: string): Promise<void> {
        const activeSessionRecord = this.sessions.get(toSessionId(sessionId));
        if (!activeSessionRecord) return;

        const previousStatusState = activeSessionRecord.status;
        activeSessionRecord.status = 'degraded';

        await this.storage.saveSession(activeSessionRecord);
        this.sessions.set(activeSessionRecord.id, activeSessionRecord);

        this.emit('session_degraded', { sessionId, reason });

        if (previousStatusState === 'busy') {
            this.emit('session_lost', { sessionId, reason });
        }
    }

    // ============================================================================
    // Session Query Metrics Engine Mappings
    // ============================================================================

    public async getSessionStatus(sessionId: string): Promise<ReasoningSession | null> {
        let localCacheRecord = this.sessions.get(toSessionId(sessionId));
        if (!localCacheRecord) {
            const storedRecord = await this.storage.getSession(toSessionId(sessionId));
            if (storedRecord) {
                this.sessions.set(storedRecord.id, storedRecord);
                localCacheRecord = storedRecord;
            }
        }
        return localCacheRecord || null;
    }

    public listSessions(role?: 'planner' | 'worker'): ReasoningSession[] {
        const completeCollection = Array.from(this.sessions.values());
        if (role) {
            return completeCollection.filter(s => s.role === role);
        }
        return completeCollection;
    }

    public getActiveSessions(): ReasoningSession[] {
        return Array.from(this.sessions.values()).filter(s => s.status === 'busy');
    }

    public listSessionsByProvider(providerId: ProviderId): ReasoningSession[] {
        return Array.from(this.sessions.values()).filter(s => s.providerId === providerId);
    }

    public async listSessionsByWorkspace(workspaceId: string): Promise<ReasoningSession[]> {
        const workspaceRepresentation = await this.storage.getWorkspace(toWorkspaceId(workspaceId));
        if (!workspaceRepresentation) return [];

        const activeTabIdentifierCollection = workspaceRepresentation.connectedTabs.map(t => t.tabId);
        return Array.from(this.sessions.values())
            .filter(session => activeTabIdentifierCollection.includes(session.tabId));
    }

    // ============================================================================
    // Extension Automation Tab Bridge Listeners
    // ============================================================================

    public async onTabDisconnected(tabId: number): Promise<void> {
        const compromisedTargetSessions = Array.from(this.sessions.values())
            .filter(session => session.tabId === tabId);

        for (const targetedSession of compromisedTargetSessions) {
            targetedSession.status = 'lost';
            await this.storage.saveSession(targetedSession);
            this.sessions.set(targetedSession.id, targetedSession);
            this.emit('session_lost', { sessionId: targetedSession.id, reason: 'Parent browser viewport channel or tab disconnected.' });
        }
    }

    // ============================================================================
    // System Resource Safe Cleanup Purges
    // ============================================================================

    public shutdown(): void {
        if (this.healthCheckInterval) {
            clearInterval(this.healthCheckInterval);
            this.healthCheckInterval = null;
        }
    }
}