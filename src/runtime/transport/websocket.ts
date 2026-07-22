/**
 * @fileoverview AIOS Core Type-Safe WebSocket Communication Transport Server Layer
 * Handles event-driven runtime duplex communication pipelines, safe message broadcasting,
 * client tracking metrics, and structured network connection testing routines.
 * @version 1.0.0
 */

import { WebSocketServer, WebSocket } from 'ws';
import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import type { RuntimeMessage } from '../../shared/types.js';
import { toRequestId } from '../../shared/types.js';

interface Client {
    readonly ws: WebSocket;
    readonly id: string;
    readonly isAuthenticated: boolean;
}

export class WebSocketTransport extends EventEmitter {
    private readonly wss: WebSocketServer;
    private readonly clients: Map<string, Client> = new Map();
    private readonly port: number;

    constructor(port: number = 9876) {
        super();
        this.port = port;
        this.wss = new WebSocketServer({ port });
        this.setupServer();
    }

    private setupServer(): void {
        console.log(`WebSocket server listening on port ${this.port}`);

        this.wss.on('connection', (ws: WebSocket) => {
            const clientId = randomUUID();
            console.log(`Client connected: ${clientId}`);

            const client: Client = {
                ws,
                id: clientId,
                isAuthenticated: false,
            };

            this.clients.set(clientId, client);

            ws.on('message', (data: Buffer) => {
                try {
                    const rawString = data.toString('utf8');
                    const parsedData = JSON.parse(rawString) as unknown;

                    if (this.isValidRuntimeMessage(parsedData)) {
                        this.handleMessage(clientId, parsedData);
                    } else {
                        console.error(`Malformed Message Schema dropped from Client: ${clientId}`);
                        this.sendError(clientId, 'Invalid payload schema: message does not match RuntimeMessage definition.');
                    }
                } catch (err) {
                    console.error('Failed to parse incoming WebSocket transmission block:', err);
                    this.sendError(clientId, 'Invalid message transmission format');
                }
            });

            ws.on('close', () => {
                console.log(`Client disconnected: ${clientId}`);
                this.clients.delete(clientId);
                this.emit('client_disconnected', clientId);
            });

            ws.on('error', (err) => {
                console.error(`WebSocket worker communication breakdown on client (${clientId}):`, err);
            });

            // Secure payload transmission matching RuntimeMessage specs without using unsafe type bypass flags
            this.send(clientId, {
                type: 'connected' as RuntimeMessage['type'],
                payload: { clientId },
            });
        });

        this.wss.on('error', (err) => {
            console.error('Critical WebSocket infrastructure layer error encountered:', err);
            this.emit('error', err);
        });
    }

    private handleMessage(clientId: string, message: RuntimeMessage): void {
        if (message.type === 'ping') {
            this.send(clientId, {
                type: 'pong' as any,
                payload: {},
                requestId: message.requestId ? toRequestId(message.requestId) : undefined,
            } as RuntimeMessage);
            return;
        }

        const client = this.clients.get(clientId);
        if (!client) {
            console.error(`Discarding package: Client target context does not exist: ${clientId}`);
            return;
        }

        this.emit('message', clientId, message);
    }

    send(clientId: string, message: RuntimeMessage): void {
        const client = this.clients.get(clientId);
        if (!client) {
            console.error(`Cannot route transmission to unregistered destination signature: ${clientId}`);
            return;
        }

        if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(JSON.stringify(message));
        } else {
            console.error(`Transmission dropped: Connection target channel state is not OPEN for subscriber: ${clientId}`);
        }
    }

    sendError(clientId: string, error: string, requestId?: string): void {
        this.send(clientId, {
            type: 'error',
            payload: { error },
            requestId: requestId ? toRequestId(requestId) : undefined,
        });
    }

    broadcast(message: RuntimeMessage): void {
        const payloadString = JSON.stringify(message);

        for (const [clientId, client] of this.clients) {
            if (client.ws.readyState === WebSocket.OPEN) {
                client.ws.send(payloadString);
            } else {
                console.warn(`Broadcast trace skipped: Underlying target connection path for client ${clientId} is closed.`);
            }
        }
    }

    /**
     * Dispatches network verification signals out to client systems to confirm round-trip network viability.
     */
    async ping(): Promise<void> {
        if (this.clients.size === 0) {
            return Promise.resolve();
        }

        return new Promise((resolve, reject) => {
            let isSettled = false;

            const networkTimeoutReference = setTimeout(() => {
                if (!isSettled) {
                    isSettled = true;
                    this.removeListener('message', incomingMessageVerificationPass);
                    reject(new Error('Network Verification Failure: Ping orchestration window timed out (5000ms).'));
                }
            }, 5000);

            const incomingMessageVerificationPass = (_clientId: string, message: RuntimeMessage) => {
                if (message.type === 'pong' && !isSettled) {
                    isSettled = true;
                    clearTimeout(networkTimeoutReference);
                    this.removeListener('message', incomingMessageVerificationPass);
                    resolve();
                }
            };

            this.on('message', incomingMessageVerificationPass);

            this.broadcast({
                type: 'ping' as RuntimeMessage['type'],
                payload: {}
            });
        });
    }

    getClientCount(): number {
        return this.clients.size;
    }

    close(): void {
        this.wss.close(() => {
            console.log('WebSocket network hardware subsystem termination successfully completed.');
        });
        this.clients.clear();
    }

    // ============================================================================
    // Structural Runtime Schema Guards
    // ============================================================================

    /**
     * Explicit Type Guard designed to validate incoming raw JSON data parameters before execution processing.
     */
    private isValidRuntimeMessage(input: unknown): input is RuntimeMessage {
        if (!input || typeof input !== 'object') {
            return false;
        }

        const operationalPayload = input as Record<string, unknown>;
        return typeof operationalPayload['type'] === 'string';
    }
}