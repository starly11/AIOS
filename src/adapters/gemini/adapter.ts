import { BaseAdapter } from '../base/adapter.js';
import type {
    ChatHandle,
    Response,
    ProviderId,
    TabId,
    ChatId
} from '../../shared/types.js';

export class GeminiAdapter extends BaseAdapter {
    constructor() {
        super('gemini' as ProviderId, '1.0.0');
        this.registerDomStrategies();
    }

    private registerDomStrategies(): void {
        this.registerStrategies('messageInput', Object.freeze([
            {
                name: 'ql_editor',
                priority: 1,
                find: () => document.querySelector('.ql-editor[contenteditable="true"]') ||
                            document.querySelector('.ql-editor'),
            },
            {
                name: 'rich_textarea',
                priority: 2,
                find: () => document.querySelector('rich-textarea .ql-editor') ||
                            document.querySelector('rich-textarea [contenteditable="true"]'),
            },
            {
                name: 'prompt_area',
                priority: 3,
                find: () => document.querySelector('.text-input-field [contenteditable="true"]') ||
                            document.querySelector('[class*="input"] [contenteditable="true"]'),
            },
            {
                name: 'any_editable',
                priority: 4,
                find: () => {
                    const els = document.querySelectorAll('[contenteditable="true"]');
                    for (const el of Array.from(els)) {
                        if (el.getAttribute('role') === 'textbox' || el.closest('[class*="input"]')) {
                            return el;
                        }
                    }
                    return null;
                },
            },
            {
                name: 'textarea_fallback',
                priority: 5,
                find: () => document.querySelector('textarea'),
            },
        ]));

        this.registerStrategies('sendButton', Object.freeze([
            {
                name: 'aria_send',
                priority: 1,
                find: () => document.querySelector('button[aria-label="Send message"]') ||
                            document.querySelector('button[aria-label*="Send message"]') ||
                            document.querySelector('button[aria-label*="Send"]'),
            },
            {
                name: 'send_button_class',
                priority: 2,
                find: () => document.querySelector('.send-button') ||
                            document.querySelector('button.send-button'),
            },
            {
                name: 'mat_icon',
                priority: 3,
                find: () => {
                    const btns = document.querySelectorAll('button');
                    for (const btn of Array.from(btns)) {
                        const icon = btn.querySelector('mat-icon, .send-icon, [class*="send"]');
                        if (icon && btn.closest('input-area, [class*="input"]')) return btn;
                    }
                    return null;
                },
            },
            {
                name: 'submit_button',
                priority: 4,
                find: () => {
                    const form = document.querySelector('form');
                    if (form) return form.querySelector('button[type="submit"]');
                    return null;
                },
            },
        ]));

        this.registerStrategies('responseContainer', Object.freeze([
            {
                name: 'model_response_web_component',
                priority: 1,
                find: () => {
                    // Custom web components are more stable than class-based selectors
                    const msgs = document.querySelectorAll('model-response');
                    if (msgs.length === 0) return null;
                    const last = msgs[msgs.length - 1];
                    // Try to get the text content element within
                    return last.querySelector('.model-response-text') || last;
                },
            },
            {
                name: 'response_content',
                priority: 2,
                find: () => {
                    const msgs = document.querySelectorAll('.response-content, [class*="response-content"]');
                    return msgs.length > 0 ? msgs[msgs.length - 1] : null;
                },
            },
            {
                name: 'message_content',
                priority: 3,
                find: () => {
                    const msgs = document.querySelectorAll('.message-content, [class*="response-container"]');
                    return msgs.length > 0 ? msgs[msgs.length - 1] : null;
                },
            },
            {
                name: 'model_response_text',
                priority: 4,
                find: () => {
                    const msgs = document.querySelectorAll('.model-response-text');
                    return msgs.length > 0 ? msgs[msgs.length - 1] : null;
                },
            },
            {
                name: 'markdown_panel',
                priority: 5,
                find: () => {
                    // Last-resort: grab the last visible markdown block
                    const panels = document.querySelectorAll('.markdown-main-panel, .markdown.markdownMainContent');
                    return panels.length > 0 ? panels[panels.length - 1] : null;
                },
            },
        ]));

        this.registerStrategies('fileInput', Object.freeze([
            {
                name: 'type_file',
                priority: 1,
                find: () => document.querySelector('input[type="file"]'),
            },
        ]));

        this.registerStrategies('newChatButton', Object.freeze([
            {
                name: 'new_chat',
                priority: 1,
                find: () => document.querySelector('button[aria-label*="New chat"]') ||
                            document.querySelector('a[aria-label*="New chat"]'),
            },
            {
                name: 'sidebar_new',
                priority: 2,
                find: () => {
                    const items = document.querySelectorAll('button, a');
                    for (const item of Array.from(items)) {
                        if (item.textContent?.toLowerCase().includes('new chat')) {
                            return item;
                        }
                    }
                    return null;
                },
            },
        ]));

        this.registerStrategies('stopButton', Object.freeze([
            {
                name: 'stop_generating',
                priority: 1,
                find: () => document.querySelector('button[aria-label*="Stop"]') ||
                            document.querySelector('button[aria-label*="Stop response"]'),
            },
            {
                name: 'stop_button',
                priority: 2,
                find: () => {
                    const btns = document.querySelectorAll('button');
                    for (const btn of Array.from(btns)) {
                        if (btn.textContent?.toLowerCase().includes('stop')) return btn;
                    }
                    return null;
                },
            },
        ]));
    }

    async detect(): Promise<{ readonly supported: boolean; readonly providerId: ProviderId; readonly version: string }> {
        try {
            const url = window.location.href;
            if (!url.includes('gemini.google.com')) {
                return { supported: false, providerId: this.providerId, version: this.version };
            }

            const hasInput = await this.findElementWithStrategies('messageInput', 2000)
                .then(() => true)
                .catch(() => false);

            return { supported: hasInput, providerId: this.providerId, version: this.version };
        } catch {
            return { supported: false, providerId: this.providerId, version: this.version };
        }
    }

    async newChat(): Promise<ChatHandle> {
        return this.retryWithBackoff(async () => {
            const result = await this.findElementWithStrategies('newChatButton');
            if (result.element instanceof HTMLElement) {
                result.element.click();
                await this.waitForChatReady();
            }

            return {
                tabId: this.getTabId() as TabId,
                chatId: `gemini_chat_${Date.now()}` as ChatId,
                providerId: this.providerId,
            };
        });
    }

    async sendPrompt(_chatHandle: ChatHandle, text: string): Promise<void> {
        await this.retryWithBackoff(async () => {
            const inputResult = await this.findElementWithStrategies('messageInput');
            const textNode = inputResult.element;

            if (!(textNode instanceof HTMLElement)) {
                throw new TypeError('No valid input element found.');
            }

            textNode.focus();

            if (textNode.getAttribute('contenteditable') === 'true') {
                textNode.textContent = text;
                textNode.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                textNode.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
            } else if (textNode instanceof HTMLTextAreaElement || textNode instanceof HTMLInputElement) {
                const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
                    || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                if (nativeSetter) {
                    nativeSetter.call(textNode, text);
                } else {
                    textNode.value = text;
                }
                textNode.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
                textNode.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
            } else {
                throw new ReferenceError('Cannot set text on this element type.');
            }

            await this.sleep(200);

            const sendResult = await this.findElementWithStrategies('sendButton');
            if (sendResult.element instanceof HTMLElement) {
                sendResult.element.click();
            }

            await this.waitForMessageSent();
        });
    }

    async attachFiles(_chatHandle: ChatHandle, files: readonly string[]): Promise<void> {
        await this.retryWithBackoff(async () => {
            const fileInputResult = await this.findElementWithStrategies('fileInput');
            const fileInput = fileInputResult.element;

            if (!(fileInput instanceof HTMLInputElement) || fileInput.type !== 'file') {
                throw new TypeError('No file input found.');
            }

            const generatedFiles: File[] = [];
            for (const trackPath of files) {
                const content = await this.getFileContent(trackPath);
                const name = trackPath.split('/').pop() || 'file.txt';
                generatedFiles.push(new File([content], name, { type: 'text/plain' }));
            }

            const dt = new DataTransfer();
            for (const f of generatedFiles) dt.items.add(f);

            fileInput.files = dt.files;
            fileInput.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        });
    }

    async waitUntilFinished(chatHandle: ChatHandle): Promise<Response> {
        return this.retryWithBackoff(async () => {
            const deadline = 120000;
            const start = Date.now();

            while (Date.now() - start < deadline) {
                const isGenerating = await this.findElementWithStrategies('stopButton', 1000)
                    .then(() => true)
                    .catch(() => false);

                if (!isGenerating) {
                    return await this.readResponse(chatHandle);
                }

                await this.sleep(500);
            }

            throw new Error('Timeout waiting for Gemini response.');
        });
    }

    async readResponse(_chatHandle: ChatHandle): Promise<Response> {
        try {
            const result = await this.findElementWithStrategies('responseContainer', 2000);
            const node = result.element;

            if (!node) {
                return { text: '', attachments: [], status: 'uncertain' };
            }

            const text = this.extractResponseText(node);
            const stillGenerating = await this.findElementWithStrategies('stopButton', 1000)
                .then(() => false)
                .catch(() => true);

            return {
                text,
                attachments: [],
                status: stillGenerating ? 'complete' : 'uncertain',
            };
        } catch {
            return { text: '', attachments: [], status: 'uncertain' };
        }
    }

    async stopGeneration(_chatHandle: ChatHandle): Promise<void> {
        const result = await this.findElementWithStrategies('stopButton', 2000).catch(() => null);
        if (result?.element instanceof HTMLElement) {
            result.element.click();
        }
    }

    async rotate(_chatHandle: ChatHandle): Promise<ChatHandle> {
        return this.newChat();
    }

    private extractResponseText(element: Element): string {
        return (element.textContent || '').trim();
    }

    private async waitForMessageSent(): Promise<void> {
        return new Promise((resolve) => {
            let checks = 0;
            const max = 20;
            const poll = () => {
                checks++;
                // Gemini: check for user message bubble or input cleared
                const input = document.querySelector('.ql-editor[contenteditable="true"]');
                const inputEmpty = input && (input.textContent || '').trim().length === 0;
                if (inputEmpty || checks >= max) {
                    resolve();
                } else {
                    setTimeout(poll, 500);
                }
            };
            setTimeout(poll, 500);
        });
    }

    private async waitForChatReady(): Promise<void> {
        return new Promise((resolve) => {
            let checks = 0;
            const max = 20;
            const poll = () => {
                checks++;
                const input = document.querySelector('[contenteditable="true"], textarea');
                if (input || checks >= max) {
                    resolve();
                } else {
                    setTimeout(poll, 200);
                }
            };
            setTimeout(poll, 500);
        });
    }

    private async getFileContent(filePath: string): Promise<string> {
        return `Content from: ${filePath}`;
    }

    private getTabId(): number {
        const match = window.location.search.match(/tab=(\d+)/);
        return parseInt(match?.[1] || '0', 10);
    }
}
