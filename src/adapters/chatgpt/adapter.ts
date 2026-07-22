/**
 * @fileoverview AIOS ChatGPT Automation Web Adapter Subclass
 * Implements fallback selection vectors, event-driven DOM interaction pipelines,
 * safe markdown content token formatting, and strict structural polling loops.
 * @version 1.0.0
 */

import { BaseAdapter } from '../base/adapter.js';
import type {
    ChatHandle,
    Response,
    ProviderId,
    TabId,
    ChatId
} from '../../shared/types.js';

export class ChatGPTAdapter extends BaseAdapter {
    constructor() {
        // Explicit typed literal assignment to guarantee compliance with shared schemas
        super('chatgpt' as ProviderId, '1.0.0');
        this.registerDomStrategies();
    }

    /**
     * Defines cascading execution pipelines tasked with fetching dynamic UI nodes safely.
     */
    private registerDomStrategies(): void {
        // 1. Message input — ChatGPT now uses a ProseMirror contenteditable div
        this.registerStrategies('messageInput', Object.freeze([
            {
                name: 'prosemirror',
                priority: 1,
                find: () => document.querySelector('#prompt-textarea'),
            },
            {
                name: 'contenteditable',
                priority: 2,
                find: () => document.querySelector('div[contenteditable="true"][id="prompt-textarea"]'),
            },
            {
                name: 'aria_label_ce',
                priority: 3,
                find: () => document.querySelector('div[contenteditable="true"][aria-label*="Message"]'),
            },
            {
                name: 'any_contenteditable',
                priority: 4,
                find: () => {
                    const els = document.querySelectorAll('div[contenteditable="true"]');
                    for (const el of Array.from(els)) {
                        if (el.getAttribute('role') === 'textbox' || el.closest('[data-testid="composer"]')) {
                            return el;
                        }
                    }
                    return null;
                },
            },
            {
                name: 'textarea_fallback',
                priority: 5,
                find: () => document.querySelector('textarea[placeholder*="Message"]'),
            },
        ]));

        // 2. Send button
        this.registerStrategies('sendButton', Object.freeze([
            {
                name: 'data_testid',
                priority: 1,
                find: () => document.querySelector('[data-testid="send-button"]'),
            },
            {
                name: 'form_submit',
                priority: 2,
                find: () => {
                    const form = document.querySelector('form');
                    if (form) {
                        return form.querySelector('button[type="submit"]') ||
                               form.querySelector('button:last-of-type');
                    }
                    return null;
                },
            },
            {
                name: 'aria_label_send',
                priority: 3,
                find: () => document.querySelector('button[aria-label*="Send"]'),
            },
        ]));

        // 3. Response tracking — last assistant message
        this.registerStrategies('responseContainer', Object.freeze([
            {
                name: 'data_author_role',
                priority: 1,
                find: () => {
                    const msgs = document.querySelectorAll('[data-message-author-role="assistant"]');
                    return msgs.length > 0 ? msgs[msgs.length - 1] : null;
                },
            },
            {
                name: 'data_testid_msg',
                priority: 2,
                find: () => document.querySelector('[data-testid*="assistant-turn"]:last-of-type'),
            },
            {
                name: 'article_last',
                priority: 3,
                find: () => document.querySelector('[role="article"]:last-child'),
            },
        ]));

        // 4. File upload
        this.registerStrategies('fileInput', Object.freeze([
            {
                name: 'type_file',
                priority: 1,
                find: () => document.querySelector('input[type="file"]'),
            },
            {
                name: 'aria_attach',
                priority: 2,
                find: () => document.querySelector('input[aria-label*="Attach"]') ||
                            document.querySelector('input[aria-label*="Upload"]'),
            },
        ]));

        // 5. New chat
        this.registerStrategies('newChatButton', Object.freeze([
            {
                name: 'aria_label_new',
                priority: 1,
                find: () => document.querySelector('a[aria-label*="New chat"]') ||
                            document.querySelector('button[aria-label*="New chat"]'),
            },
            {
                name: 'nav_new_chat',
                priority: 2,
                find: () => document.querySelector('nav a[href="/"]'),
            },
        ]));

        // 6. Stop generation
        this.registerStrategies('stopButton', Object.freeze([
            {
                name: 'data_testid_stop',
                priority: 1,
                find: () => document.querySelector('[data-testid="stop-button"]'),
            },
            {
                name: 'aria_label_stop',
                priority: 2,
                find: () => document.querySelector('button[aria-label*="Stop"]'),
            },
        ]));
    }

    /**
     * Asserts workspace target element presence criteria to deduce active provider validation status.
     */
    async detect(): Promise<{ readonly supported: boolean; readonly providerId: ProviderId; readonly version: string }> {
        try {
            const standardUrl = window.location.href;
            if (!standardUrl.includes('chatgpt.com') && !standardUrl.includes('openai.com')) {
                return { supported: false, providerId: this.providerId, version: this.version };
            }

            const hasGPLogo = document.querySelector('[alt*="ChatGPT"]') !== null ||
                document.querySelector('[aria-label*="ChatGPT"]') !== null;

            const hasMessageInput = await this.findElementWithStrategies('messageInput', 2000)
                .then(() => true)
                .catch(() => false);

            const hasSendButton = await this.findElementWithStrategies('sendButton', 2000)
                .then(() => true)
                .catch(() => false);

            const isOperational = !!(hasGPLogo && (hasMessageInput || hasSendButton));
            return { supported: isOperational, providerId: this.providerId, version: this.version };
        } catch {
            return { supported: false, providerId: this.providerId, version: this.version };
        }
    }

    /**
     * Simulates pointer triggers to reset execution environments into clear structural state sheets.
     */
    async newChat(): Promise<ChatHandle> {
        return this.retryWithBackoff(async () => {
            const newChatResult = await this.findElementWithStrategies('newChatButton');
            if (!(newChatResult.element instanceof HTMLElement)) {
                throw new TypeError('DOM Structural Mismatch: Target initialization node is missing valid element properties.');
            }

            newChatResult.element.click();
            await this.waitForChatReady();

            return {
                tabId: this.getTabId() as TabId,
                chatId: `chatgpt_chat_${Date.now()}` as ChatId,
                providerId: this.providerId,
            };
        });
    }

    /**
     * Inject prompts using granular event validation updates.
     */
    async sendPrompt(_chatHandle: ChatHandle, text: string): Promise<void> {
        await this.retryWithBackoff(async () => {
            const inputResult = await this.findElementWithStrategies('messageInput');
            const textNode = inputResult.element;

            if (!(textNode instanceof HTMLElement)) {
                throw new TypeError('DOM Type Conflict: Strategy selection failed to return a valid interactive HTMLElement pointer.');
            }

            textNode.focus();
            console.log('[ChatGPT Adapter] Found input:', textNode.tagName, textNode.id, textNode.getAttribute('contenteditable'));

            if (textNode.getAttribute('contenteditable') === 'true') {
                textNode.textContent = text;
                textNode.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                textNode.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
            } else if (textNode instanceof HTMLInputElement || textNode instanceof HTMLTextAreaElement) {
                const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
                    window.HTMLTextAreaElement.prototype, 'value'
                )?.set || Object.getOwnPropertyDescriptor(
                    window.HTMLInputElement.prototype, 'value'
                )?.set;
                if (nativeInputValueSetter) {
                    nativeInputValueSetter.call(textNode, text);
                } else {
                    textNode.value = text;
                }
                textNode.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                textNode.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
            } else {
                throw new ReferenceError('DOM Field Exception: Target node type cannot safely manage text payload updates.');
            }

            await this.sleep(100);

            const sendResult = await this.findElementWithStrategies('sendButton');
            if (!(sendResult.element instanceof HTMLElement)) {
                // Debug: log what buttons exist on the page
                const allButtons = Array.from(document.querySelectorAll('button')).map(b => ({
                    testid: b.getAttribute('data-testid'),
                    ariaLabel: b.getAttribute('aria-label'),
                    text: b.textContent?.trim().slice(0, 30),
                    classes: b.className?.slice(0, 50),
                }));
                console.error('[ChatGPT Adapter] Send button not found. All buttons:', JSON.stringify(allButtons, null, 2));
                throw new TypeError('DOM Structural Mismatch: Send button token is missing operational HTMLElement references.');
            }

            sendResult.element.click();
            await this.waitForMessageSent();
        });
    }

    /**
     * Appends virtual mock data blobs into active file storage components safely.
     */
    async attachFiles(_chatHandle: ChatHandle, files: readonly string[]): Promise<void> {
        await this.retryWithBackoff(async () => {
            const fileInputResult = await this.findElementWithStrategies('fileInput');
            const underlyingFileInput = fileInputResult.element;

            if (!(underlyingFileInput instanceof HTMLInputElement) || underlyingFileInput.type !== 'file') {
                throw new TypeError(`DOM Verification Error: Resolved strategy targeting element failed HTMLInputElement field schemas.`);
            }

            const generatedFiles: File[] = [];
            for (const trackPath of files) {
                const structuralDataText = await this.getFileContent(trackPath);
                const resolvedName = trackPath.split('/').pop() || 'transferred_file.txt';
                generatedFiles.push(new File([structuralDataText], resolvedName, { type: 'text/plain' }));
            }

            const transportDataBox = new DataTransfer();
            for (const entityFile of generatedFiles) {
                transportDataBox.items.add(entityFile);
            }

            underlyingFileInput.files = transportDataBox.files;
            underlyingFileInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

            await this.waitForFilesUploaded(generatedFiles.length);
        });
    }

    /**
     * Blocks thread execution loops dynamically till running generation loops terminate natively.
     */
    async waitUntilFinished(chatHandle: ChatHandle): Promise<Response> {
        return this.retryWithBackoff(async () => {
            const executionDeadlineTimeoutMs = 120000;
            const initialTriggerEpoch = Date.now();

            while (Date.now() - initialTriggerEpoch < executionDeadlineTimeoutMs) {
                const isGenerating = await this.findElementWithStrategies('stopButton', 1000)
                    .then(() => true)
                    .catch(() => false);

                if (!isGenerating) {
                    return await this.readResponse(chatHandle);
                }

                await this.sleep(500);
            }

            throw new Error(`Operation Timeout: Remote conversation generation tracking window crossed maximum limits (120s).`);
        });
    }

    /**
     * Scrapes explicit markdown text patterns out of terminal response components cleanly.
     */
    async readResponse(_chatHandle: ChatHandle): Promise<Response> {
        try {
            const responseResult = await this.findElementWithStrategies('responseContainer', 2000);
            const structuralNode = responseResult.element;

            if (!structuralNode) {
                return { text: '', attachments: Object.freeze([]), status: 'uncertain' };
            }

            const formattedStringText = this.extractResponseText(structuralNode);
            const operationalFinishedState = await this.findElementWithStrategies('stopButton', 1000)
                .then(() => false)
                .catch(() => true);

            return {
                text: formattedStringText,
                attachments: Object.freeze([]),
                status: operationalFinishedState ? 'complete' : 'uncertain',
            };
        } catch {
            return { text: '', attachments: Object.freeze([]), status: 'uncertain' };
        }
    }

    /**
     * Interrupts running inference passes by issuing immediate button trigger events.
     */
    async stopGeneration(_chatHandle: ChatHandle): Promise<void> {
        const stopResult = await this.findElementWithStrategies('stopButton', 2000)
            .catch(() => null);

        if (stopResult && stopResult.element instanceof HTMLElement) {
            stopResult.element.click();
        }
    }

    /**
     * Rotates adapter execution state lines onto clean sheets.
     */
    async rotate(_chatHandle: ChatHandle): Promise<ChatHandle> {
        return this.newChat();
    }

    // ============================================================================
    // Context Verification & Thread Polling Subroutines
    // ============================================================================

    /**
     * Safely formats internal nested blocks (pre, code, blockquotes) into clean, standard Markdown notation.
     */
    private extractResponseText(element: Element): string {
        const structuralMarkdownNodes = element.querySelectorAll('pre, code, blockquote');
        let dynamicScratchText = element.textContent || '';

        for (const nestedNode of Array.from(structuralMarkdownNodes)) {
            const originalSegment = nestedNode.textContent || '';
            if (!originalSegment) continue;

            const convertedMarkdownPayload = this.formatCodeToMarkdown(nestedNode);
            dynamicScratchText = dynamicScratchText.replace(originalSegment, convertedMarkdownPayload);
        }

        return dynamicScratchText.trim();
    }

    private formatCodeToMarkdown(element: Element): string {
        const targetHtmlTagName = element.tagName.toLowerCase();
        const coreTextContent = element.textContent || '';

        switch (targetHtmlTagName) {
            case 'pre':
                return `\n\`\`\`\n${coreTextContent}\n\`\`\`\n`;
            case 'code':
                return `\`${coreTextContent}\``;
            case 'blockquote':
                return `> ${coreTextContent}`;
            default:
                return coreTextContent;
        }
    }

    private async waitForMessageSent(): Promise<void> {
        return new Promise((resolveVerification) => {
            let absoluteCheckedCount = 0;
            const saturationCap = 20;

            const evaluateStreamState = () => {
                absoluteCheckedCount++;
                const activeUserMessages = document.querySelectorAll('[data-message-author-role="user"]');

                if (activeUserMessages.length > 0 || absoluteCheckedCount >= saturationCap) {
                    resolveVerification();
                } else {
                    setTimeout(evaluateStreamState, 500);
                }
            };

            setTimeout(evaluateStreamState, 500);
        });
    }

    private async waitForFilesUploaded(expectedCount: number): Promise<void> {
        return new Promise((resolveVerification) => {
            let internalCycleSteps = 0;
            const processingCeiling = 30;

            const evaluateUploadState = () => {
                internalCycleSteps++;
                const renderAttachments = document.querySelectorAll('[data-testid*="file-attachment"], .file-attachment');

                if (renderAttachments.length >= expectedCount || internalCycleSteps >= processingCeiling) {
                    resolveVerification();
                } else {
                    setTimeout(evaluateUploadState, 500);
                }
            };

            setTimeout(evaluateUploadState, 1000);
        });
    }

    private async waitForChatReady(): Promise<void> {
        return new Promise((resolveVerification) => {
            let pollingSteps = 0;
            const cutoffCap = 20;

            const evaluateInputReadiness = () => {
                pollingSteps++;
                const targetInputElement = document.querySelector('#prompt-textarea') ||
                    document.querySelector('div[contenteditable="true"][role="textbox"]');

                if (targetInputElement || pollingSteps >= cutoffCap) {
                    resolveVerification();
                } else {
                    setTimeout(evaluateInputReadiness, 200);
                }
            };

            setTimeout(evaluateInputReadiness, 500);
        });
    }

    private async getFileContent(filePath: string): Promise<string> {
        return `Content data string extracted dynamically from reference path: ${filePath}`;
    }

    private getTabId(): number {
        const identificationMatch = window.location.search.match(/tab=(\d+)/);
        return parseInt(identificationMatch?.[1] || '0', 10);
    }
}