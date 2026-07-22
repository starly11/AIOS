/**
 * @fileoverview AIOS Core Base Browser Automation Adapter
 * Implements resilient element DOM discovery strategies, automated exponential backoff loops, 
 * adaptive degradation mechanisms, and a robust event routing layer.
 * @version 1.0.0
 */

import type {
    BrowserAdapter,
    ChatHandle,
    Response,
    AdapterManifest,
    ElementStrategy,
    ElementStrategyResult,
    AdapterHealth,
    ProviderId,
} from '../../shared/types.js';

// Specific Generic Event Emitter Typed Signatures
export type AdapterEventMap = {
    readonly degraded: { readonly providerId: ProviderId; readonly health: Readonly<AdapterHealth> };
    readonly healthy: { readonly providerId: ProviderId };
    readonly [key: string]: unknown;
};

export type AdapterEventListener<T = any> = (data: T) => void | Promise<void>;

export abstract class BaseAdapter implements BrowserAdapter {
    protected readonly providerId: ProviderId;
    protected readonly version: string;
    protected readonly elementStrategies: Map<string, readonly ElementStrategy[]> = new Map();
    protected health: AdapterHealth;
    private readonly listeners: Map<string, AdapterEventListener[]> = new Map();

    constructor(providerId: ProviderId, version: string) {
        this.providerId = providerId;
        this.version = version;
        this.health = {
            status: 'healthy',
            providerId,
            version,
            lastCheck: new Date().toISOString(),
            elements: {
                messageInput: false,
                sendButton: false,
                responseContainer: false,
                fileInput: false,
            },
            issues: [],
            strategies: {},
        };
    }

    // ============================================================================
    // Strategy Discovery & Cascade Evaluation Layer
    // ============================================================================

    /**
     * Registers a cascading fallback pool of selector strategies sorted by numerical priority.
     */
    protected registerStrategies(elementName: string, strategies: readonly ElementStrategy[]): void {
        const sortedStrategies = [...strategies].sort((a, b) => a.priority - b.priority);
        this.elementStrategies.set(elementName, Object.freeze(sortedStrategies));
    }

    /**
     * Iterates through registered element selector strategies until a match is confirmed.
     * Throws a TypeError if all execution routes run into a failure state.
     */
    protected async findElementWithStrategies(
        elementName: string,
        timeoutMs: number = 5000
    ): Promise<ElementStrategyResult> {
        const strategies = this.elementStrategies.get(elementName);
        if (!strategies || strategies.length === 0) {
            throw new Error(`Execution Exception: No fallback strategies registered for element: ${elementName}`);
        }

        const startTimeEpoch = Date.now();
        let internalLastError: Error | null = null;

        // Mutate localized clone of internal strategies health matrix safely
        const activeStrategiesHealth = { ...this.health.strategies };

        for (const strategy of strategies) {
            try {
                const element = await this.tryStrategy(strategy, timeoutMs);
                if (element) {
                    if (!activeStrategiesHealth[elementName]) {
                        activeStrategiesHealth[elementName] = { tried: [], successful: null };
                    }
                    activeStrategiesHealth[elementName] = {
                        tried: activeStrategiesHealth[elementName].tried,
                        successful: strategy.name,
                    };

                    this.health = { ...this.health, strategies: activeStrategiesHealth };

                    return {
                        element,
                        strategyUsed: strategy.name,
                        found: true,
                        time: Date.now() - startTimeEpoch,
                    };
                }
            } catch (strategyException: any) {
                internalLastError = strategyException instanceof Error ? strategyException : new Error(String(strategyException));

                if (!activeStrategiesHealth[elementName]) {
                    activeStrategiesHealth[elementName] = { tried: [], successful: null };
                }
                if (!activeStrategiesHealth[elementName].tried.includes(strategy.name)) {
                    activeStrategiesHealth[elementName] = {
                        ...activeStrategiesHealth[elementName],
                        tried: [...activeStrategiesHealth[elementName].tried, strategy.name],
                    };
                }
                this.health = { ...this.health, strategies: activeStrategiesHealth };
            }
        }

        const closureIssues = [...this.health.issues, `Failed to find ${elementName}: all strategies failed`];
        this.health = { ...this.health, issues: Object.freeze(closureIssues) };

        throw new Error(
            `Adapter Strategy Exception: Failed to discover ${elementName} after executing ${strategies.length} vectors. Last context: ${internalLastError?.message || 'Unknown DOM fault'}`
        );
    }

    /**
     * Safely monitors an isolated element selection block bounded by a rigid timeout threshold.
     */
    private async tryStrategy(
        strategy: ElementStrategy,
        timeoutMs: number
    ): Promise<Element | null> {
        return new Promise((resolvePromise) => {
            const boundaryTimer = setTimeout(() => {
                resolvePromise(null);
            }, timeoutMs);

            try {
                const structuralElement = strategy.find();
                clearTimeout(boundaryTimer);
                resolvePromise(structuralElement || null);
            } catch {
                clearTimeout(boundaryTimer);
                resolvePromise(null);
            }
        });
    }

    // ============================================================================
    // Health Tracking & Degradation State Gates
    // ============================================================================

    /**
     * Runs functional assertions across primary interaction zones to audit DOM accessibility.
     */
    async healthCheck(): Promise<{ readonly ok: boolean; readonly reason?: string }> {
        try {
            const coreElements = ['messageInput', 'sendButton', 'responseContainer'];
            let isMutablyHealthy = true;
            const collectedIssues: string[] = [];
            const calculatedElementStates = { ...this.health.elements };

            for (const elementName of coreElements) {
                try {
                    await this.findElementWithStrategies(elementName, 2000);
                    calculatedElementStates[elementName as keyof typeof this.health.elements] = true;
                } catch {
                    calculatedElementStates[elementName as keyof typeof this.health.elements] = false;
                    isMutablyHealthy = false;
                    collectedIssues.push(`Failed to discover active DOM node for property: ${elementName}`);
                }
            }

            this.health = {
                status: isMutablyHealthy ? 'healthy' : 'degraded',
                providerId: this.providerId,
                version: this.version,
                lastCheck: new Date().toISOString(),
                elements: Object.freeze(calculatedElementStates) as typeof this.health.elements,
                issues: Object.freeze(collectedIssues),
                strategies: this.health.strategies,
            };

            if (isMutablyHealthy) {
                return { ok: true };
            } else {
                return { ok: false, reason: collectedIssues.join('; ') };
            }
        } catch (criticalAuditException: any) {
            const catastrophicMessage = criticalAuditException?.message || 'Catastrophic health checking system loop failure';

            this.health = {
                ...this.health,
                status: 'unhealthy',
                lastCheck: new Date().toISOString(),
                issues: Object.freeze([...this.health.issues, catastrophicMessage]),
            };
            return { ok: false, reason: catastrophicMessage };
        }
    }

    /**
     * Retrieves an immutable read-only clone copy of current structural system health metrics.
     */
    getHealth(): Readonly<AdapterHealth> {
        return Object.freeze({ ...this.health });
    }

    /**
     * Guard condition exposing whether underlying execution environments are currently operational.
     */
    protected isDegraded(): boolean {
        return this.health.status === 'degraded' || this.health.status === 'unhealthy';
    }

    /**
     * Gracefully updates interface bounds into degraded performance modes.
     */
    protected async degradeGracefully(): Promise<void> {
        this.health = { ...this.health, status: 'degraded' };
        this.emit('degraded', { providerId: this.providerId, health: Object.freeze({ ...this.health }) });
    }

    // ============================================================================
    // Resilient Execution Utilities (Backoff Loops)
    // ============================================================================

    /**
     * Executes standard closures inside an exponential backoff circuit-breaker loop.
     */
    protected async retryWithBackoff<T>(
        operationClosure: () => Promise<T>,
        maxRetries: number = 3,
        initialDelayMs: number = 1000
    ): Promise<T> {
        let internalTrackedError: Error | null = null;
        let computedDelay = initialDelayMs;

        for (let currentAttempt = 0; currentAttempt < maxRetries; currentAttempt++) {
            try {
                return await operationClosure();
            } catch (retryException: any) {
                internalTrackedError = retryException instanceof Error ? retryException : new Error(String(retryException));

                if (currentAttempt < maxRetries - 1) {
                    await this.sleep(computedDelay);
                    computedDelay *= 2;
                }
            }
        }

        throw internalTrackedError || new Error(`Circuit Exception: All scheduled operations (${maxRetries}) failed to terminate cleanly.`);
    }

    /**
     * Binds execution threads cleanly using an isolated event loop timer resolution promise.
     */
    protected sleep(ms: number): Promise<void> {
        return new Promise(resolveTimer => setTimeout(resolveTimer, ms));
    }

    // ============================================================================
    // Core Automation Specifications (Abstract Platform Interfaces)
    // ============================================================================

    abstract detect(): Promise<{ readonly supported: boolean; readonly providerId: ProviderId; readonly version: string }>;
    abstract newChat(): Promise<ChatHandle>;
    abstract sendPrompt(chatHandle: ChatHandle, text: string): Promise<void>;
    abstract attachFiles(chatHandle: ChatHandle, files: readonly string[]): Promise<void>;
    abstract waitUntilFinished(chatHandle: ChatHandle): Promise<Response>;
    abstract readResponse(chatHandle: ChatHandle): Promise<Response>;
    abstract stopGeneration(chatHandle: ChatHandle): Promise<void>;
    abstract rotate(chatHandle: ChatHandle): Promise<ChatHandle>;

    /**
     * Returns capabilities supported by the provider interface.
     */
    getManifest(): Readonly<AdapterManifest> {
        return Object.freeze({
            providerId: this.providerId,
            version: this.version,
            supportedCapabilities: Object.freeze(['sendPrompt', 'attachFiles', 'readResponse', 'stopGeneration', 'rotate']),
            unsupportedCapabilities: Object.freeze([]),
        });
    }

    // ============================================================================
    // Production Decoupled Event Routing Layer
    // ============================================================================

    /**
     * Appends an event router listener closure onto an isolated routing topic channel.
     */
    on<K extends keyof AdapterEventMap>(event: K, listener: AdapterEventListener<AdapterEventMap[K]>): void {
        const stringEventKey = String(event);
        let registrationPool = this.listeners.get(stringEventKey);
        if (!registrationPool) {
            registrationPool = [];
            this.listeners.set(stringEventKey, registrationPool);
        }
        registrationPool.push(listener);
    }

    /**
     * Broadcasts structured data metrics payload changes out to registered observers.
     */
    emit<K extends keyof AdapterEventMap>(event: K, data: AdapterEventMap[K]): void {
        const stringEventKey = String(event);
        const activeListeners = this.listeners.get(stringEventKey);
        if (activeListeners) {
            // Loop execution over a snapshot instance to protect against modification traps during invocation passes
            for (const listener of [...activeListeners]) {
                try {
                    const result = listener(data);
                    if (result instanceof Promise) {
                        result.catch(asyncException =>
                            console.error(`[Adapter Event Routing Exception] Async observer crashed on path [${stringEventKey}]:`, asyncException)
                        );
                    }
                } catch (syncException) {
                    console.error(`[Adapter Event Routing Exception] Synchronous listener crashed on path [${stringEventKey}]:`, syncException);
                }
            }
        }
    }
}