/**
 * @fileoverview AIOS System Provider Registry Engine
 * Centralizes provider adapter lifecycle tracking, auto-discovery triggers, 
 * performance analytics comparison models, and workspace role assignments.
 * @version 1.0.0
 */

import { EventEmitter } from 'events';
import type {
    ProviderDefinition,
    ProviderRegistration,
    ProviderPreferences,
    ProviderHealth,
    ProviderAssignment,
    BrowserAdapter,
    ProviderId,
} from '../../shared/types.js';
import { toTaskId } from '../../shared/types.js';
import { ChatGPTAdapter } from '../../adapters/chatgpt/adapter.js';
import { ClaudeAdapter } from '../../adapters/claude/adapter.js';
import { GeminiAdapter } from '../../adapters/gemini/adapter.js';

export class ProviderRegistry extends EventEmitter {
    private readonly providers: Map<ProviderId, ProviderRegistration> = new Map();
    private readonly preferences: Map<string, ProviderPreferences> = new Map();
    private readonly health: Map<ProviderId, ProviderHealth> = new Map();
    private readonly assignments: Map<string, ProviderAssignment> = new Map();

    constructor() {
        super();
        this.registerDefaultProviders();
    }

    /**
     * Provisions core supported standard browser platform automation endpoints natively.
     */
    private registerDefaultProviders(): void {
        // 1. Core ChatGPT Infrastructure Profile Registration
        this.registerProvider({
            id: 'chatgpt' as ProviderId,
            name: 'ChatGPT',
            displayName: 'ChatGPT',
            version: '1.0.0',
            capabilities: {
                chat: true,
                fileAttachment: true,
                stopGeneration: true,
                rotate: true,
                streamResponse: true,
                contextWindow: 128000,
                maxTokens: 4096,
                supportsSystemPrompt: true,
                supportsTemperature: true,
                supportsTopP: true,
                supportedFileTypes: ['txt', 'md', 'json', 'js', 'ts', 'py', 'go', 'rs', 'cpp', 'h'],
                maxFileSize: 10 * 1024 * 1024,
                maxFilesPerRequest: 10,
                semanticSearch: true,
                importAnalysis: true,
                gitIntegration: true,
                codeHighlighting: true,
                markdownSupport: true,
            },
            supportedDomains: ['chat.openai.com', 'chatgpt.com'],
            defaultModel: 'gpt-4',
            description: "OpenAI's ChatGPT assistant",
            color: '#10a37f',
        }, new ChatGPTAdapter());

        // 2. Core Anthropic Claude Infrastructure Profile Registration
        this.registerProvider({
            id: 'claude' as ProviderId,
            name: 'Claude',
            displayName: 'Claude',
            version: '1.0.0',
            capabilities: {
                chat: true,
                fileAttachment: true,
                stopGeneration: true,
                rotate: true,
                streamResponse: true,
                contextWindow: 200000,
                maxTokens: 4096,
                supportsSystemPrompt: true,
                supportsTemperature: true,
                supportsTopP: true,
                supportedFileTypes: ['txt', 'md', 'json', 'js', 'ts', 'py', 'go', 'rs', 'cpp', 'h', 'pdf'],
                maxFileSize: 30 * 1024 * 1024,
                maxFilesPerRequest: 5,
                semanticSearch: true,
                importAnalysis: true,
                gitIntegration: true,
                codeHighlighting: true,
                markdownSupport: true,
            },
            supportedDomains: ['claude.ai', 'claude.com'],
            defaultModel: 'claude-3.5-sonnet',
            description: "Anthropic's Claude assistant",
            color: '#d97757',
        }, new ClaudeAdapter());

        // 3. Core Google Gemini Infrastructure Profile Registration
        this.registerProvider({
            id: 'gemini' as ProviderId,
            name: 'Gemini',
            displayName: 'Gemini',
            version: '1.0.0',
            capabilities: {
                chat: true,
                fileAttachment: true,
                stopGeneration: true,
                rotate: true,
                streamResponse: true,
                contextWindow: 1000000,
                maxTokens: 8192,
                supportsSystemPrompt: true,
                supportsTemperature: true,
                supportsTopP: true,
                supportedFileTypes: ['txt', 'md', 'json', 'js', 'ts', 'py', 'go', 'rs', 'cpp', 'h', 'pdf', 'png', 'jpg'],
                maxFileSize: 20 * 1024 * 1024,
                maxFilesPerRequest: 10,
                semanticSearch: true,
                importAnalysis: true,
                gitIntegration: true,
                codeHighlighting: true,
                markdownSupport: true,
            },
            supportedDomains: ['gemini.google.com'],
            defaultModel: 'gemini-2.0-flash',
            description: "Google's Gemini assistant",
            color: '#4285f4',
        }, new GeminiAdapter());
    }

    // ============================================================================
    // Lifecycle Management and Provider Tracking Operations
    // ============================================================================

    registerProvider(definition: ProviderDefinition, adapter: BrowserAdapter): void {
        const registration: ProviderRegistration = {
            provider: definition,
            adapter,
            status: 'registered',
            registeredAt: new Date().toISOString(),
            lastUsed: new Date().toISOString(),
        };

        this.providers.set(definition.id, registration);
        this.emit('provider_registered', { providerId: definition.id, definition });
    }

    getProvider(providerId: ProviderId): ProviderRegistration | null {
        return this.providers.get(providerId) || null;
    }

    listProviders(): ProviderRegistration[] {
        return Array.from(this.providers.values());
    }

    listActiveProviders(): ProviderRegistration[] {
        return Array.from(this.providers.values())
            .filter(p => p.status === 'active' || p.status === 'registered');
    }

    setProviderStatus(providerId: ProviderId, status: ProviderRegistration['status']): void {
        const providerRecord = this.providers.get(providerId);
        if (providerRecord) {
            const updatedRecord: ProviderRegistration = {
                ...providerRecord,
                status,
                lastUsed: new Date().toISOString()
            };
            this.providers.set(providerId, updatedRecord);
            this.emit('provider_status_changed', { providerId, status });
        }
    }

    // ============================================================================
    // Runtime URL Discovery Subroutines
    // ============================================================================

    async detectProvider(url: string, _tabId: number): Promise<ProviderId | null> {
        for (const [id, registration] of this.providers) {
            for (const domain of registration.provider.supportedDomains) {
                if (url.includes(domain)) {
                    try {
                        const systemCheckResult = await registration.adapter.detect();
                        if (systemCheckResult.supported) {
                            return id;
                        }
                    } catch (err) {
                        console.warn(`[ProviderRegistry] Failed discovery analysis pass on context ${id}:`, err);
                    }
                }
            }
        }
        return null;
    }

    async getAdapterForProvider(providerId: ProviderId): Promise<BrowserAdapter | null> {
        const registration = this.providers.get(providerId);
        return registration ? registration.adapter : null;
    }

    // ============================================================================
    // Dynamic Role Selection Engine Channels
    // ============================================================================

    async selectProvider(
        role: 'planner' | 'worker',
        workspaceId: string,
        preferredProviderId?: ProviderId
    ): Promise<ProviderRegistration | null> {
        const preferences = await this.getPreferences(workspaceId);
        const candidates = this.listActiveProviders();

        if (candidates.length === 0) {
            return null;
        }

        if (preferences) {
            const explicitRoleProviderId = role === 'planner' ? preferences.plannerProvider : preferences.workerProvider;
            if (explicitRoleProviderId) {
                const preferredCandidate = candidates.find(p => p.provider.id === explicitRoleProviderId);
                if (preferredCandidate) return preferredCandidate;
            }
        }

        if (preferredProviderId) {
            const fallbackRequestCandidate = candidates.find(p => p.provider.id === preferredProviderId);
            if (fallbackRequestCandidate) return fallbackRequestCandidate;
        }

        if (preferences?.defaultProvider) {
            const defaultGlobalCandidate = candidates.find(p => p.provider.id === preferences.defaultProvider);
            if (defaultGlobalCandidate) return defaultGlobalCandidate;
        }

        return candidates[0];
    }

    // ============================================================================
    // Dynamic Token Workspace Core Assignments
    // ============================================================================

    assignProvider(taskId: string, role: 'planner' | 'worker', providerId: ProviderId, reason: string): void {
        const assignment: ProviderAssignment = {
            taskId: toTaskId(taskId),
            role,
            providerId,
            assignedAt: new Date().toISOString(),
            reason,
        };

        this.assignments.set(`${taskId}:${role}`, assignment);
        this.emit('provider_assigned', assignment);
    }

    getAssignment(taskId: string, role: 'planner' | 'worker'): ProviderAssignment | null {
        return this.assignments.get(`${taskId}:${role}`) || null;
    }

    getTaskAssignments(taskId: string): ProviderAssignment[] {
        const combinedWorkspaceAssignments: ProviderAssignment[] = [];
        for (const assignment of this.assignments.values()) {
            if (assignment.taskId === taskId) {
                combinedWorkspaceAssignments.push(assignment);
            }
        }
        return combinedWorkspaceAssignments;
    }

    // ============================================================================
    // Workspace Preference Local Storage Matrices
    // ============================================================================

    async getPreferences(workspaceId: string): Promise<ProviderPreferences | null> {
        const record = this.preferences.get(workspaceId);
        if (!record) return null;

        // Prevent leaky external object mutation loops
        return JSON.parse(JSON.stringify(record)) as ProviderPreferences;
    }

    async setPreferences(workspaceId: string, preferences: ProviderPreferences): Promise<void> {
        const localizedDeepClone = JSON.parse(JSON.stringify(preferences)) as ProviderPreferences;
        this.preferences.set(workspaceId, localizedDeepClone);
        this.emit('preferences_updated', { workspaceId, preferences: localizedDeepClone });
    }

    async updateDefaultProvider(workspaceId: string, providerId: ProviderId): Promise<void> {
        const existingPreferences = await this.getPreferences(workspaceId);

        const configurationStructure: ProviderPreferences = existingPreferences
            ? { ...existingPreferences, defaultProvider: providerId }
            : {
                defaultProvider: providerId,
                fallbackProviders: [],
                autoDetectProvider: true,
                preferredModels: {},
            };

        await this.setPreferences(workspaceId, configurationStructure);
    }

    // ============================================================================
    // Provider Infrastructure Telemetry Metrics
    // ============================================================================

    async checkProviderHealth(providerId: ProviderId): Promise<ProviderHealth> {
        const registration = this.providers.get(providerId);
        if (!registration) {
            throw new Error(`Execution Blocked: Targeting provider registry id "${providerId}" matches zero configurations.`);
        }

        const evaluationEpochStart = Date.now();
        let computedHealthStatus: ProviderHealth['status'] = 'healthy';
        const runtimeIssuesTrackingLog: string[] = [];

        try {
            const diagnosticStatusResult = await registration.adapter.healthCheck();
            const cumulativeResponseDurationMs = Date.now() - evaluationEpochStart;

            if (!diagnosticStatusResult.ok) {
                computedHealthStatus = 'degraded';
                if (diagnosticStatusResult.reason) {
                    runtimeIssuesTrackingLog.push(diagnosticStatusResult.reason);
                }
            }

            const activeHealthMetrics: ProviderHealth = {
                providerId,
                status: computedHealthStatus,
                lastCheck: new Date().toISOString(),
                responseTime: cumulativeResponseDurationMs,
                errorRate: computedHealthStatus === 'healthy' ? 0 : 50,
                uptime: computedHealthStatus === 'healthy' ? 99.9 : 85.0,
                issues: runtimeIssuesTrackingLog,
            };

            this.health.set(providerId, activeHealthMetrics);
            this.emit('health_check_complete', activeHealthMetrics);

            return activeHealthMetrics;
        } catch (err) {
            const errorPayloadContext = err instanceof Error ? err.message : 'Unknown communication failure context exception.';
            const diagnosticFailureDurationMs = Date.now() - evaluationEpochStart;

            const degradedHealthMetrics: ProviderHealth = {
                providerId,
                status: 'unhealthy',
                lastCheck: new Date().toISOString(),
                responseTime: diagnosticFailureDurationMs,
                errorRate: 100,
                uptime: 0,
                issues: [errorPayloadContext],
            };

            this.health.set(providerId, degradedHealthMetrics);
            this.emit('health_check_failed', degradedHealthMetrics);

            return degradedHealthMetrics;
        }
    }

    getProviderHealth(providerId: ProviderId): ProviderHealth | null {
        return this.health.get(providerId) || null;
    }

    // ============================================================================
    // Statistical Core Analytical Matrix Engine Blocks
    // ============================================================================

    compareProviders(providerIds: ProviderId[]): {
        readonly bestFor: {
            readonly planning: ProviderId;
            readonly working: ProviderId;
            readonly fileAttachment: ProviderId;
            readonly codeGeneration: ProviderId;
        };
    } {
        if (providerIds.length === 0 || !providerIds[0]) {
            throw new ReferenceError('Analytical Error: Comparison operations require an array containing at least one valid provider token.');
        }

        const basicDefaultPointer = providerIds[0];
        const scoringEvaluationSheet = {
            bestFor: {
                planning: basicDefaultPointer,
                working: basicDefaultPointer,
                fileAttachment: basicDefaultPointer,
                codeGeneration: basicDefaultPointer,
            },
        };

        let highestTrackedPlanningValue = -1;
        let highestTrackedWorkingValue = -1;
        let highestTrackedFileValue = -1;
        let highestTrackedCodeValue = -1;

        for (const trackingToken of providerIds) {
            const contextRegistration = this.providers.get(trackingToken);
            if (!contextRegistration) continue;

            const capacitySpecs = contextRegistration.provider.capabilities;

            const currentPlanningCalculatedScore = capacitySpecs.contextWindow / 1000 + (capacitySpecs.supportsSystemPrompt ? 10 : 0);
            const currentWorkingCalculatedScore = capacitySpecs.maxTokens / 100 + (capacitySpecs.supportsTemperature ? 5 : 0);
            const currentFileCalculatedScore = capacitySpecs.supportedFileTypes.length * 2 + (capacitySpecs.maxFileSize > 10 * 1024 * 1024 ? 10 : 0);
            const currentCodeCalculatedScore = (capacitySpecs.codeHighlighting ? 10 : 0) + (capacitySpecs.markdownSupport ? 5 : 0);

            if (currentPlanningCalculatedScore > highestTrackedPlanningValue) {
                highestTrackedPlanningValue = currentPlanningCalculatedScore;
                scoringEvaluationSheet.bestFor.planning = trackingToken;
            }

            if (currentWorkingCalculatedScore > highestTrackedWorkingValue) {
                highestTrackedWorkingValue = currentWorkingCalculatedScore;
                scoringEvaluationSheet.bestFor.working = trackingToken;
            }

            if (currentFileCalculatedScore > highestTrackedFileValue) {
                highestTrackedFileValue = currentFileCalculatedScore;
                scoringEvaluationSheet.bestFor.fileAttachment = trackingToken;
            }

            if (currentCodeCalculatedScore > highestTrackedCodeValue) {
                highestTrackedCodeValue = currentCodeCalculatedScore;
                scoringEvaluationSheet.bestFor.codeGeneration = trackingToken;
            }
        }

        return scoringEvaluationSheet;
    }
}