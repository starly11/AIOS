/// <reference types="chrome" />

interface PopupState {
    runtimeConnected: boolean;
    activeWorkspaceId: string | null;
    workspaceName: string;
    connectedTabs: Array<{ tabId: number; providerId: string; agentMode: string }>;
    currentTask: string | null;
    lastResponse: string | null;
}

let state: PopupState = {
    runtimeConnected: false,
    activeWorkspaceId: null,
    workspaceName: '',
    connectedTabs: [],
    currentTask: null,
    lastResponse: null,
};

let currentTabId: number | null = null;
let currentProviderId: string | null = null;

function $(selector: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(selector);
}

function detectProvider(url: string): string | null {
    if (!url) return null;
    if (url.includes('chatgpt.com') || url.includes('chat.openai.com')) return 'chatgpt';
    if (url.includes('claude.ai')) return 'claude';
    if (url.includes('gemini.google.com')) return 'gemini';
    return null;
}

function providerName(id: string): string {
    switch (id) {
        case 'chatgpt': return 'ChatGPT';
        case 'claude': return 'Claude';
        case 'gemini': return 'Gemini';
        default: return id;
    }
}

// ============================================================================
// Rendering
// ============================================================================

function render(): void {
    const statusBadge = $('#status-badge');
    const statusText = statusBadge?.querySelector('.status-text');
    const runtimeTag = $('#runtime-status-text');
    const workspaceEl = $('#workspace-name');
    const tabList = $('#tab-list');
    const tabSection = $('#tabs-section');
    const taskStatus = $('#task-status');
    const sendBtn = $('#send-prompt-btn') as HTMLButtonElement | null;
    const sendHint = $('#send-hint');

    if (statusText) {
        statusText.textContent = state.runtimeConnected ? 'Connected' : 'Disconnected';
    }
    if (statusBadge) {
        statusBadge.className = `status-badge status-${state.runtimeConnected ? 'connected' : 'disconnected'}`;
    }
    if (runtimeTag) {
        runtimeTag.textContent = state.runtimeConnected ? 'Online' : 'Offline';
        runtimeTag.className = `runtime-tag ${state.runtimeConnected ? 'tag-online' : 'tag-offline'}`;
    }
    if (workspaceEl) {
        workspaceEl.textContent = state.workspaceName || 'Not set';
    }

    const hasTab = state.connectedTabs.length > 0;
    if (sendBtn) sendBtn.disabled = !hasTab;
    if (sendHint) {
        sendHint.textContent = hasTab
            ? `Connected to ${state.connectedTabs.map(t => providerName(t.providerId)).join(', ')}`
            : 'Connect a tab first, then type your prompt.';
    }

    renderTabs(tabList, tabSection);
    renderTask(taskStatus);
}

function renderTabs(tabList: HTMLElement | null, tabSection: HTMLElement | null): void {
    if (!tabList) return;

    if (state.connectedTabs.length === 0) {
        tabList.innerHTML = '<li class="empty-state"><p>No tabs connected yet</p></li>';
    } else {
        tabList.innerHTML = state.connectedTabs.map(tab => `
            <li class="list-row-item">
                <div class="tab-meta">
                    <span class="bold-tag">${providerName(tab.providerId)}</span>
                    <span class="tab-mode-badge mode-${tab.agentMode}">${tab.agentMode}</span>
                </div>
                <button class="btn-icon-close disconnect-tab" data-tab-id="${tab.tabId}">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"></line>
                        <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                </button>
            </li>
        `).join('');

        tabList.querySelectorAll('.disconnect-tab').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const el = e.currentTarget as HTMLElement;
                const tabId = parseInt(el.dataset.tabId || '', 10);
                if (!isNaN(tabId)) disconnectTab(tabId);
            });
        });
    }

    if (!tabSection) return;
    const existingBtn = tabSection.querySelector('.connect-tab-btn');
    if (existingBtn) existingBtn.remove();

    if (currentTabId && currentProviderId && state.runtimeConnected) {
        const already = state.connectedTabs.some(t => t.tabId === currentTabId);
        if (!already) {
            const btn = document.createElement('button');
            btn.className = 'btn btn-action-accent connect-tab-btn';
            btn.textContent = `Connect ${providerName(currentProviderId)} Tab`;
            btn.addEventListener('click', connectCurrentTab);
            tabSection.querySelector('.card-header')?.after(btn);
        }
    }
}

function renderTask(el: HTMLElement | null): void {
    if (!el) return;
    if (state.currentTask) {
        el.innerHTML = `
            <div class="status-active">
                <span class="status-label processing">Processing</span>
                <p class="status-desc truncate-text">${state.currentTask}</p>
            </div>`;
    } else {
        el.innerHTML = `
            <div class="status-neutral">
                <span class="status-label">Idle</span>
                <p class="status-desc">No active tasks.</p>
            </div>`;
    }
}

// ============================================================================
// Runtime Communication
// ============================================================================

function requestState(): void {
    chrome.runtime.sendMessage({ type: 'get_state' }, (response) => {
        if (chrome.runtime.lastError || !response || response.error) {
            state.runtimeConnected = false;
            render();
            return;
        }

        state.runtimeConnected = true;

        if (response.workspaces?.length > 0) {
            const ws = response.workspaces[0];
            state.activeWorkspaceId = ws.id;
            state.workspaceName = ws.name || ws.projectPath?.split('/').pop() || '';
            state.connectedTabs = (ws.connectedTabs || []).map((t: any) => ({
                tabId: t.tabId,
                providerId: t.providerId,
                agentMode: t.agentMode || 'manual',
            }));
        } else {
            state.activeWorkspaceId = null;
            state.workspaceName = '';
            state.connectedTabs = [];
        }

        render();
    });
}

function connectCurrentTab(): void {
    if (!currentTabId || !currentProviderId) return;

    chrome.runtime.sendMessage({
        type: 'connect_tab',
        payload: { tabId: currentTabId, providerId: currentProviderId },
    }, (response) => {
        if (response?.error) {
            console.error('[AIOS Popup] Connect failed:', response.error);
        }
        requestState();
    });
}

function disconnectTab(tabId: number): void {
    chrome.runtime.sendMessage({
        type: 'disconnect_tab',
        payload: { tabId },
    }, () => {
        state.connectedTabs = state.connectedTabs.filter(t => t.tabId !== tabId);
        render();
    });
}

function selectWorkspace(): void {
    const path = prompt('Project directory path:', '/home/user/project');
    if (!path) return;
    const name = path.split('/').pop() || path;
    chrome.runtime.sendMessage({
        type: 'create_workspace',
        payload: { name, projectPath: path },
    }, (response) => {
        if (response?.workspaceId) {
            state.workspaceName = name;
            state.activeWorkspaceId = response.workspaceId;
            render();
        }
    });
}

// ============================================================================
// Send Prompt
// ============================================================================

function sendPrompt(): void {
    const input = $('#prompt-input') as HTMLTextAreaElement | null;
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;

    const tab = state.connectedTabs[0];
    if (!tab) {
        console.warn('[AIOS Popup] No connected tab to send to');
        return;
    }

    console.log('[AIOS Popup] Sending prompt to tab', tab.tabId, ':', text);
    input.value = '';
    state.currentTask = text;
    render();

    // Step 1: Send the prompt
    chrome.runtime.sendMessage({
        type: 'send_prompt_direct',
        payload: { tabId: tab.tabId, text },
    }, (sendResponse) => {
        if (chrome.runtime.lastError || sendResponse?.error) {
            console.error('[AIOS Popup] Send failed:', sendResponse?.error || chrome.runtime.lastError?.message);
            state.currentTask = null;
            render();
            return;
        }

        console.log('[AIOS Popup] Prompt sent, waiting for response...');
        state.currentTask = 'Waiting for AI response...';
        render();

        // Step 2: Wait for AI to finish, then read response
        pollForResponse(tab.tabId);
    });
}

function pollForResponse(tabId: number): void {
    chrome.runtime.sendMessage({
        type: 'wait_finished_direct',
        payload: { tabId },
    }, (waitResponse) => {
        if (chrome.runtime.lastError || waitResponse?.error) {
            console.error('[AIOS Popup] Wait failed:', waitResponse?.error);
            state.currentTask = null;
            render();
            return;
        }

        if (waitResponse?.text) {
            state.currentTask = null;
            state.lastResponse = waitResponse.text;
            render();
            showResponse(waitResponse.text);
        } else {
            state.currentTask = null;
            render();
        }
    });
}

function showResponse(text: string): void {
    const taskStatus = $('#task-status');
    if (!taskStatus) return;

    const truncated = text.length > 500 ? text.slice(0, 500) + '...' : text;
    taskStatus.innerHTML = `
        <div class="status-active">
            <span class="status-label" style="background: var(--green-bg); color: var(--green);">Response</span>
            <p class="status-desc" style="white-space: pre-wrap; max-height: 200px; overflow-y: auto;">${truncated}</p>
        </div>`;
}

// ============================================================================
// Tab Detection
// ============================================================================

function initTabDetection(): void {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0];
        if (!tab?.id || !tab.url) return;

        currentTabId = tab.id;
        currentProviderId = detectProvider(tab.url);

        const providerEl = $('#current-provider');
        if (providerEl && currentProviderId) {
            providerEl.textContent = providerName(currentProviderId);
            providerEl.className = 'provider-detected';
        } else if (providerEl) {
            providerEl.textContent = 'Not a supported AI page';
            providerEl.className = 'provider-none';
        }

        render();
    });
}

// ============================================================================
// Init
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
    requestState();
    initTabDetection();

    chrome.runtime.onMessage.addListener((message) => {
        if (message.type === 'state_update' && message.payload) {
            Object.assign(state, message.payload);
            render();
        }
    });

    $('#select-workspace')?.addEventListener('click', selectWorkspace);
    $('#refresh-btn')?.addEventListener('click', requestState);
    $('#send-prompt-btn')?.addEventListener('click', sendPrompt);
    $('#prompt-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendPrompt();
        }
    });
});
