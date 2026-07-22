/// <reference types="chrome" />

/**
 * @fileoverview AIOS Target Page Content Injection Sandbox Script
 * Proxies structural instruction matrices down into live vendor chat contexts.
 * @version 1.0.0
 */

import { ChatGPTAdapter } from '../../adapters/chatgpt/adapter.js';
import { ClaudeAdapter } from '../../adapters/claude/adapter.js';
import { GeminiAdapter } from '../../adapters/gemini/adapter.js';
import type { BrowserAdapter, ChatHandle, TabId, ChatId } from '../../shared/types.js';

let adapter: BrowserAdapter | null = null;
let currentChatHandle: ChatHandle | null = null;

function getAdapter(): BrowserAdapter | null {
    if (adapter) return adapter;

    const url = window.location.href;
    if (url.includes('chat.openai.com') || url.includes('chatgpt.com')) {
        adapter = new ChatGPTAdapter();
    } else if (url.includes('claude.ai')) {
        adapter = new ClaudeAdapter();
    } else if (url.includes('gemini.google.com')) {
        adapter = new GeminiAdapter();
    }

    return adapter;
}

// ============================================================================
// Message Routing Subroutines
// ============================================================================

chrome.runtime.onMessage.addListener((message: any, _sender, sendResponse) => {
    console.log('[AIOS Content] Received message:', message?.type, message?.instruction?.action);
    if (message.type === 'adapter_instruction' && message.instruction) {
        handleAdapterInstruction(message.instruction)
            .then((result) => sendResponse(result || { success: true }))
            .catch((err) => {
                console.error('[AIOS] Async handling extraction dropped:', err);
                sendResponse({ success: false, error: err.message });
            });
        return true; // Keep message channel open for async execution paths
    }
    return false;
});

async function handleAdapterInstruction(instruction: { action: string; text?: string; files?: string[] }): Promise<any> {
    const currentAdapter = getAdapter();
    if (!currentAdapter) {
        console.error('[AIOS] Targeting error: Mapping vector empty for this domain.');
        return { error: 'No adapter for this domain' };
    }

    try {
        switch (instruction.action) {
            case 'send_prompt': {
                const currentAdapter = getAdapter();
                if (!currentAdapter) {
                    console.error('[AIOS] No adapter for this domain');
                    return { error: 'No adapter' };
                }
                const manifest = currentAdapter.getManifest();
                const handle: ChatHandle = currentChatHandle || {
                    tabId: 0 as TabId,
                    chatId: `chat_${Date.now()}` as ChatId,
                    providerId: manifest.providerId,
                };
                if (instruction.text) {
                    await currentAdapter.sendPrompt(handle, instruction.text);
                }
                return { success: true };
            }

            case 'attach_files':
            case 'attach_files_semantic': {
                const chatHandle = await getOrCreateChatHandle(currentAdapter);
                const activeFiles = instruction.files || [];
                await currentAdapter.attachFiles(chatHandle, activeFiles);
                return { success: true, files: activeFiles, count: activeFiles.length };
            }

            case 'read_response': {
                const chatHandle = await getOrCreateChatHandle(currentAdapter);
                const response = await currentAdapter.readResponse(chatHandle);
                return { text: response?.text || '', response };
            }

            case 'wait_until_finished': {
                const chatHandle = await getOrCreateChatHandle(currentAdapter);
                const response = await currentAdapter.waitUntilFinished(chatHandle);
                return { text: response?.text || '', response };
            }

            case 'deliver_answer': {
                const chatHandle = await getOrCreateChatHandle(currentAdapter);
                if (instruction.text) {
                    await currentAdapter.sendPrompt(chatHandle, instruction.text);
                }
                return { success: true };
            }

            case 'stop_generation': {
                const chatHandle = await getOrCreateChatHandle(currentAdapter);
                await currentAdapter.stopGeneration(chatHandle);
                return { success: true };
            }

            case 'health_check': {
                const result = await currentAdapter.healthCheck();
                return { result };
            }

            case 'check_generating': {
                try {
                    // Use adapter's stopButton strategy cascade (provider-aware)
                    const adapter = getAdapter();
                    if (!adapter) return { generating: false };
                    const stopResult = await (adapter as any).findElementWithStrategies?.('stopButton', 1000)
                        .then(() => true)
                        .catch(() => false);
                    return { generating: !!stopResult };
                } catch {
                    return { generating: false };
                }
            }

            case '__ping':
                return { ok: true };

            default:
                console.error('[AIOS] Unsupported operation vector:', instruction.action);
                return { error: 'Unknown action: ' + instruction.action };
        }
    } catch (err: any) {
        console.error(`[AIOS] Target exception thrown under action "${instruction.action}":`, err);
        return { error: err.message || 'Unknown error' };
    }
}

// ============================================================================
// Interactive Chat Sandbox Handles Management
// ============================================================================

async function getOrCreateChatHandle(activeAdapter: BrowserAdapter): Promise<ChatHandle> {
    if (currentChatHandle) return currentChatHandle;

    // Verify manifest identifiers cleanly
    const manifest = activeAdapter.getManifest();

    try {
        // Generate clean interactive instance contexts
        currentChatHandle = await activeAdapter.newChat();
    } catch (err) {
        console.warn('[AIOS] Default container generation dropped, falling back to viewport extraction:', err);
        currentChatHandle = {
            tabId: 0 as TabId,
            chatId: `fallback_${Date.now()}` as ChatId,
            providerId: manifest.providerId,
        };
    }

    return currentChatHandle;
}

// Communication Proxies

// ============================================================================
// Scaffolding Initialization Hooks
// ============================================================================

console.log('[AIOS] Sandboxed page adapter runtime active.');

// Run diagnostic integration analysis checks
setTimeout(() => {
    const currentAdapter = getAdapter();
    if (currentAdapter) {
        currentAdapter.healthCheck()
            .then((res) => {
                if (res.ok) console.log('[AIOS] Element validation checks passed.');
                else console.warn('[AIOS] Element tree structure modified by host vendor:', res.reason);
            })
            .catch((err) => console.error('[AIOS] Diagnostic check failed:', err));
    }
}, 2000);

// Watch for navigation to different domains only (not SPA route changes)
let lastOrigin = location.origin;
const routeObserver = new MutationObserver(() => {
    const currentOrigin = location.origin;
    if (currentOrigin !== lastOrigin) {
        lastOrigin = currentOrigin;
        adapter = null;
        currentChatHandle = null;
        console.log('[AIOS] Domain shift caught. Adapter reset.');
    }
});

routeObserver.observe(document.documentElement, { subtree: true, childList: true });