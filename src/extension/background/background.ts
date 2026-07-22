/// <reference types="chrome" />

/**
 * @fileoverview Background service worker - relay between popup/content and Runtime
 * @version 2.0.0
 */

import type { RuntimeMessage } from '../../shared/types.js';

const RUNTIME_WS_URL = 'ws://localhost:9876';

let ws: WebSocket | null = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 10;
let isConnecting = false;
let wsReady = false;

// Track pending requests so we can relay responses back to the popup
const pendingRequests = new Map<string, (response: any) => void>();

function generateRequestId(): string {
    return `ext_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
}

// ============================================================================
// WebSocket Connection Management
// ============================================================================

function connectToRuntime(): void {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
    }
    if (isConnecting) return;
    isConnecting = true;

    try {
        ws = new WebSocket(RUNTIME_WS_URL);

        ws.onopen = () => {
            console.log('[AIOS] WebSocket connected to runtime');
            reconnectAttempts = 0;
            isConnecting = false;
            wsReady = true;
            updateExtensionStatus('connected');
        };

        ws.onmessage = (event: MessageEvent) => {
            try {
                const message = JSON.parse(event.data) as RuntimeMessage;
                handleRuntimeMessage(message);
            } catch (err) {
                console.error('[AIOS] Failed to parse message:', err);
            }
        };

        ws.onclose = () => {
            console.log('[AIOS] WebSocket disconnected');
            ws = null;
            wsReady = false;
            isConnecting = false;
            // Reject all pending requests
            for (const [, sendResponse] of pendingRequests) {
                sendResponse({ error: 'Connection lost' });
            }
            pendingRequests.clear();
            updateExtensionStatus('disconnected');
            attemptReconnect();
        };

        ws.onerror = (err) => {
            console.error('[AIOS] WebSocket error:', err);
            isConnecting = false;
        };
    } catch (err) {
        console.error('[AIOS] Failed to create WebSocket:', err);
        isConnecting = false;
        attemptReconnect();
    }
}

function attemptReconnect(): void {
    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
        console.warn('[AIOS] Max reconnect attempts reached');
        updateExtensionStatus('error');
        return;
    }

    reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, reconnectAttempts - 1), 15000);
    setTimeout(connectToRuntime, delay);
}

// ============================================================================
// Message Sending
// ============================================================================

function sendToRuntime(message: RuntimeMessage): boolean {
    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
        return true;
    }
    connectToRuntime();
    return false;
}

// ============================================================================
// Handle Messages FROM Runtime
// ============================================================================

function handleRuntimeMessage(message: RuntimeMessage): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const msgType: string = (message as any).type;

    // Handle connection acknowledgment
    if (msgType === 'connected') {
        console.log('[AIOS] Runtime acknowledged connection');
        return;
    }

    // Handle ping/pong keepalive
    if (message.type === 'ping') {
        sendToRuntime({ type: 'pong' as RuntimeMessage['type'], payload: {} } as RuntimeMessage);
        return;
    }

    // Handle responses to our requests - match by requestId
    if ((message.type === 'response' || message.type === 'error') && message.requestId) {
        const pending = pendingRequests.get(message.requestId);
        if (pending) {
            pending(message.type === 'error' ? { error: (message.payload as any)?.error } : message.payload);
            pendingRequests.delete(message.requestId);
            return;
        }
    }

    // Handle relay_to_adapter - forward to content script
    if (message.type === 'relay_to_adapter') {
        const payload = message.payload as { tabId?: number; instruction?: unknown };
        if (payload?.tabId !== undefined) {
            forwardToAdapter(payload as { tabId: number; instruction: unknown });
        }
        return;
    }

    // Handle adapter_result from content scripts
    if (message.type === 'adapter_result') {
        // Forward back to runtime
        sendToRuntime(message);
        return;
    }

    console.log('[AIOS] Unhandled message from runtime:', message.type);
}

function forwardToAdapter(payload: { tabId: number; instruction: any }): void {
    chrome.tabs.sendMessage(payload.tabId, {
        type: 'adapter_instruction',
        instruction: payload.instruction,
    }).catch((err) => {
        console.error('[AIOS] Failed to forward to content script:', err);
    });
}

// ============================================================================
// Handle Messages FROM Popup / Content Scripts (Chrome runtime messages)
// ============================================================================

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const msgType: string = (message as any).type;

    // Special case: popup asks for connection status directly (no runtime needed)
    if (msgType === 'get_status') {
        sendResponse({ connected: wsReady });
        return false;
    }

    // Special case: direct prompt send (bypasses runtime task engine)
    if (msgType === 'send_prompt_direct') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const payload = (message as any).payload as { tabId: number; text: string };
        console.log('[AIOS Background] send_prompt_direct to tab', payload?.tabId);
        if (!payload?.tabId || !payload?.text) {
            sendResponse({ error: 'Missing tabId or text' });
            return false;
        }

        const sendInstruction = () => {
            chrome.tabs.sendMessage(payload.tabId, {
                type: 'adapter_instruction',
                instruction: { action: 'send_prompt', text: payload.text },
            }).then(() => {
                console.log('[AIOS Background] Adapter instruction sent successfully');
                sendResponse({ success: true });
            }).catch((err) => {
                console.error('[AIOS Background] Failed to send to tab:', err.message);
                sendResponse({ error: err.message || 'Failed to send to tab' });
            });
        };

        // Try sending first; if it fails, inject content script then retry
        chrome.tabs.sendMessage(payload.tabId, { type: 'adapter_instruction', instruction: { action: '__ping' } })
            .then(() => sendInstruction())
            .catch(() => {
                // Verify tab exists before attempting injection
                chrome.tabs.get(payload.tabId).then(() => {
                    console.log('[AIOS Background] Content script not loaded, injecting...');
                    chrome.scripting.executeScript({
                        target: { tabId: payload.tabId },
                        files: ['content.js'],
                    }).then(() => {
                        // Small delay for script to initialize
                        setTimeout(sendInstruction, 200);
                    }).catch((injectErr) => {
                        console.error('[AIOS Background] Failed to inject content script:', injectErr.message);
                        sendResponse({ error: 'Content script injection failed: ' + injectErr.message });
                    });
                }).catch(() => {
                    sendResponse({ error: 'Tab not found: ' + payload.tabId });
                });
            });

        return true;
    }

    // Special case: read response from AI tab
    if (msgType === 'read_response_direct') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const payload = (message as any).payload as { tabId: number };
        console.log('[AIOS Background] read_response_direct from tab', payload?.tabId);
        if (!payload?.tabId) {
            sendResponse({ error: 'Missing tabId' });
            return false;
        }

        const readInstruction = () => {
            chrome.tabs.sendMessage(payload.tabId, {
                type: 'adapter_instruction',
                instruction: { action: 'read_response' },
            }).then((response) => {
                console.log('[AIOS Background] Read response:', response);
                sendResponse(response || { error: 'No response from content script' });
            }).catch((err) => {
                console.error('[AIOS Background] Failed to read from tab:', err.message);
                sendResponse({ error: err.message || 'Failed to read from tab' });
            });
        };

        chrome.tabs.sendMessage(payload.tabId, { type: 'adapter_instruction', instruction: { action: '__ping' } })
            .then(() => readInstruction())
            .catch(() => {
                chrome.tabs.get(payload.tabId).then(() => {
                    chrome.scripting.executeScript({
                        target: { tabId: payload.tabId },
                        files: ['content.js'],
                    }).then(() => setTimeout(readInstruction, 200))
                      .catch((injectErr) => sendResponse({ error: 'Content script injection failed: ' + injectErr.message }));
                }).catch(() => {
                    sendResponse({ error: 'Tab not found: ' + payload.tabId });
                });
            });

        return true;
    }

    // Special case: wait for AI to finish generating
    if (msgType === 'wait_finished_direct') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const payload = (message as any).payload as { tabId: number };
        if (!payload?.tabId) {
            sendResponse({ error: 'Missing tabId' });
            return false;
        }

        // Poll check_generating; when false, read the response
        let checks = 0;
        const maxChecks = 60; // 2 minutes at 2s intervals

        const check = () => {
            checks++;
            if (checks > maxChecks) {
                sendResponse({ error: 'Timeout: AI took too long', text: '' });
                return;
            }

            chrome.tabs.sendMessage(payload.tabId, {
                type: 'adapter_instruction',
                instruction: { action: 'check_generating' },
            }).then((resp: any) => {
                if (resp?.generating) {
                    setTimeout(check, 2000);
                } else {
                    // AI finished, read the response
                    chrome.tabs.sendMessage(payload.tabId, {
                        type: 'adapter_instruction',
                        instruction: { action: 'read_response' },
                    }).then((readResp: any) => {
                        sendResponse({ text: readResp?.text || '', response: readResp });
                    }).catch(() => {
                        sendResponse({ text: '', error: 'Failed to read response' });
                    });
                }
            }).catch(() => {
                setTimeout(check, 2000);
            });
        };

        setTimeout(check, 3000);
        return true;
    }

    // Ensure we're connected
    if (!wsReady) {
        connectToRuntime();
        sendResponse({ error: 'Not connected to runtime' });
        return false;
    }

    // Generate a requestId to match the response
    const requestId = generateRequestId();
    pendingRequests.set(requestId, sendResponse);

    // Forward to runtime with requestId
    const wsMessage: RuntimeMessage = {
        ...message,
        requestId: requestId as any,
    };
    sendToRuntime(wsMessage);

    // Timeout after 10s
    setTimeout(() => {
        if (pendingRequests.has(requestId)) {
            pendingRequests.delete(requestId);
            sendResponse({ error: 'Request timed out' });
        }
    }, 10000);

    return true; // Keep channel open for async response
});

// ============================================================================
// Tab Lifecycle Management
// ============================================================================

chrome.tabs.onRemoved.addListener((tabId) => {
    if (wsReady) {
        sendToRuntime({
            type: 'disconnect_tab' as any,
            payload: { tabId },
        } as RuntimeMessage);
    }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' && tab.url) {
        detectProvider(tabId, tab.url);
    }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
    try {
        const tab = await chrome.tabs.get(activeInfo.tabId);
        if (tab?.url) {
            detectProvider(activeInfo.tabId, tab.url);
        }
    } catch (err) {
        console.error('[AIOS] Failed to query tab:', err);
    }
});

function detectProvider(tabId: number, url: string): void {
    let providerId: string | null = null;

    if (url.includes('chat.openai.com') || url.includes('chatgpt.com')) {
        providerId = 'chatgpt';
    } else if (url.includes('claude.ai')) {
        providerId = 'claude';
    } else if (url.includes('gemini.google.com')) {
        providerId = 'gemini';
    }

    if (providerId) {
        chrome.runtime.sendMessage({
            type: 'provider_detected' as any,
            payload: { tabId, providerId },
        } as RuntimeMessage).catch(() => {});
    }
}

// ============================================================================
// Badge Status
// ============================================================================

function updateExtensionStatus(state: 'connected' | 'disconnected' | 'error'): void {
    const configs = {
        connected: { text: 'ON', color: '#00FF00' },
        disconnected: { text: 'OFF', color: '#808080' },
        error: { text: 'ERR', color: '#FF0000' },
    };
    const cfg = configs[state];
    chrome.action.setBadgeText({ text: cfg.text });
    chrome.action.setBadgeBackgroundColor({ color: cfg.color });
}

// ============================================================================
// Init — no auto-connect; runtime is optional (direct flows work without it)
// ============================================================================

chrome.runtime.onInstalled.addListener(() => {
    // Don't connect automatically — only when runtime messages are needed
});
