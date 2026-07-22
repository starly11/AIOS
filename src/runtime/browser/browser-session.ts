import { EventEmitter } from 'events';

export interface BrowserSessionConfig {
    readonly wsUrl: string;
    readonly reconnectIntervalMs?: number;
    readonly requestTimeoutMs?: number;
}

export interface ConnectedTab {
    readonly tabId: number;
    readonly url: string;
    readonly title: string;
    readonly provider: string;
    readonly connectedAt: string;
}

interface PendingRequest {
    readonly resolve: (value: any) => void;
    readonly reject: (reason: any) => void;
    readonly timer: ReturnType<typeof setTimeout>;
}

export class BrowserSession extends EventEmitter {
    private ws: import('ws').WebSocket | null = null;
    private readonly config: Required<BrowserSessionConfig>;
    private connectedTabs: Map<number, ConnectedTab> = new Map();
    private pendingRequests: Map<string, PendingRequest> = new Map();
    private requestIdCounter = 0;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private _connected = false;

    constructor(config: BrowserSessionConfig) {
        super();
        this.config = {
            wsUrl: config.wsUrl,
            reconnectIntervalMs: config.reconnectIntervalMs ?? 3000,
            requestTimeoutMs: config.requestTimeoutMs ?? 30000,
        };
    }

    get connected(): boolean {
        return this._connected;
    }

    get tabs(): readonly ConnectedTab[] {
        return [...this.connectedTabs.values()];
    }

    async connect(): Promise<void> {
        const WebSocket = (await import('ws')).default;
        return new Promise((resolve, reject) => {
            try {
                this.ws = new WebSocket(this.config.wsUrl);
                this.ws.on('open', () => {
                    this._connected = true;
                    this.emit('connected');
                });
                this.ws.on('message', (data: Buffer) => {
                    this.handleMessage(data.toString());
                });
                this.ws.on('close', () => {
                    this._connected = false;
                    this.emit('disconnected');
                    this.rejectAllPending('Connection closed');
                    this.scheduleReconnect();
                });
                this.ws.on('error', (err: Error) => {
                    if (!this._connected) reject(err);
                    this.emit('error', err);
                });

                const timeout = setTimeout(() => {
                    reject(new Error('Connection timeout'));
                }, 5000);

                this.once('connected', () => {
                    clearTimeout(timeout);
                    resolve();
                });
            } catch (err) {
                reject(err);
            }
        });
    }

    disconnect(): void {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.rejectAllPending('Disconnected by caller');
        this.ws?.close();
        this._connected = false;
    }

    private scheduleReconnect(): void {
        if (this.reconnectTimer) return;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect().catch(() => {});
        }, this.config.reconnectIntervalMs);
    }

    private rejectAllPending(reason: string): void {
        for (const [id, pending] of this.pendingRequests) {
            clearTimeout(pending.timer);
            pending.reject(new Error(reason));
            this.pendingRequests.delete(id);
        }
    }

    private generateRequestId(): string {
        return `req-${++this.requestIdCounter}-${Date.now()}`;
    }

    private handleMessage(raw: string): void {
        let msg: any;
        try {
            msg = JSON.parse(raw);
        } catch {
            return;
        }

        if (msg.type === 'connected' && msg.payload?.clientId) {
            return;
        }

        if (msg.type === 'tab_connected' && msg.payload) {
            const tab: ConnectedTab = {
                tabId: msg.payload.tabId,
                url: msg.payload.url || '',
                title: msg.payload.title || '',
                provider: msg.payload.provider || 'unknown',
                connectedAt: new Date().toISOString(),
            };
            this.connectedTabs.set(tab.tabId, tab);
            this.emit('tab_connected', tab);
            return;
        }

        if (msg.type === 'tab_disconnected' && msg.payload?.tabId) {
            this.connectedTabs.delete(msg.payload.tabId);
            this.emit('tab_disconnected', msg.payload.tabId);
            return;
        }

        if (msg.type === 'tool_result' && msg.requestId) {
            const pending = this.pendingRequests.get(msg.requestId);
            if (pending) {
                clearTimeout(pending.timer);
                this.pendingRequests.delete(msg.requestId);
                if (msg.error) {
                    pending.reject(new Error(msg.error));
                } else {
                    pending.resolve(msg.result);
                }
            }
            return;
        }

        if (msg.type === 'adapter_result' && msg.requestId) {
            const pending = this.pendingRequests.get(msg.requestId);
            if (pending) {
                clearTimeout(pending.timer);
                this.pendingRequests.delete(msg.requestId);
                if (msg.error) {
                    pending.reject(new Error(msg.error));
                } else {
                    pending.resolve(msg.result);
                }
            }
            return;
        }

        this.emit('message', msg);
    }

    async sendRequest(action: string, params: Record<string, unknown> = {}, targetTabId?: number): Promise<any> {
        if (!this._connected || !this.ws) {
            throw new Error('Browser session not connected');
        }

        const requestId = this.generateRequestId();
        const tabToUse = targetTabId ?? this.tabs[0]?.tabId;
        if (!tabToUse) {
            throw new Error('No connected tabs');
        }

        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pendingRequests.delete(requestId);
                reject(new Error(`Request timeout: ${action}`));
            }, this.config.requestTimeoutMs);

            this.pendingRequests.set(requestId, { resolve, reject, timer });

            this.ws!.send(JSON.stringify({
                type: 'adapter_instruction',
                requestId,
                tabId: tabToUse,
                action,
                params,
            }));
        });
    }

    async sendPrompt(tabId: number, text: string): Promise<void> {
        await this.sendRequest('send_prompt', { text }, tabId);
    }

    async readResponse(tabId: number): Promise<string> {
        const result = await this.sendRequest('read_response', {}, tabId);
        return result?.text || '';
    }

    async checkGenerating(tabId: number): Promise<boolean> {
        const result = await this.sendRequest('check_generating', {}, tabId);
        return result?.generating || false;
    }

    async stopGeneration(tabId: number): Promise<void> {
        await this.sendRequest('stop_generation', {}, tabId);
    }
}
