/**
 * @fileoverview AIOS Core Task Planning and Context Orchestration Engine
 * Coordinates LLM reasoning workflows, enforces contextual validation rules,
 * translates plain-text prompts to structured JSON tokens, and manages task iterations.
 * @version 1.0.0
 */

import { EventEmitter } from 'events';
import { randomUUID } from 'crypto';
import type {
    PlannerRequest,
    PlannerDecision,
    PlannerSession,
    MutablePlannerSession,
    ToolRequest,
    ContextBundle,
    ToolResult,
    ReasoningSession,
    ChatHandle,
} from '../../shared/types.js';
import { toSessionId } from '../../shared/types.js';

export interface PlannerDependencies {
    readonly session: ReasoningSession;
    readonly chatHandle: ChatHandle;
    readonly sendPrompt: (chatHandle: ChatHandle, text: string) => Promise<void>;
    readonly readResponse: (chatHandle: ChatHandle) => Promise<{ text: string; status: string }>;
    readonly waitUntilFinished: (chatHandle: ChatHandle) => Promise<{ text: string; status: string }>;
    readonly attachFiles: (chatHandle: ChatHandle, files: string[]) => Promise<void>;
}

export class Planner extends EventEmitter {
    private readonly sessions: Map<string, MutablePlannerSession> = new Map();
    private readonly dependencies: PlannerDependencies;

    constructor(dependencies: PlannerDependencies) {
        super();
        this.dependencies = dependencies;
    }

    /**
     * Executes a loop iteration pass to build, dispatch, and evaluate planning tokens.
     */
    public async plan(request: PlannerRequest): Promise<PlannerDecision> {
        const historicalSession = this.sessions.get(request.taskId);
        const sessionId = historicalSession?.sessionId || toSessionId(randomUUID());
        const iteration = request.iteration || 0;

        if (iteration >= request.maxIterations) {
            return {
                status: 'stalled',
                reasoning: `Max planning threshold reached: execution halting safely on guard bounds (${request.maxIterations} iterations).`,
                confidence: 0.0,
            };
        }

        const compiledPlanningPrompt = this.buildPlanningPrompt(request, iteration);
        await this.dependencies.sendPrompt(this.dependencies.chatHandle, compiledPlanningPrompt);

        const executionResponse = await this.dependencies.waitUntilFinished(this.dependencies.chatHandle);
        const processedDecision = this.parsePlannerResponse(executionResponse.text, request);

        const activePlannerSession: MutablePlannerSession = historicalSession || {
            sessionId,
            taskId: request.taskId,
            decisions: [],
            currentIteration: iteration,
            status: 'planning',
        };

        activePlannerSession.decisions.push(processedDecision);
        activePlannerSession.currentIteration = iteration + 1;
        activePlannerSession.status = processedDecision.status === 'ready_for_worker' ? 'ready' : 'planning';

        this.sessions.set(request.taskId, activePlannerSession);
        this.emit('decision_made', { taskId: request.taskId, decision: processedDecision });

        return processedDecision;
    }

    private buildPlanningPrompt(request: PlannerRequest, iteration: number): string {
        const { userPrompt, context } = request;

        let baselinePromptBuffer = `You are the Planner - an AI responsible for figuring out what information and tools are needed to answer a user's request.

USER REQUEST:
"${userPrompt}"

`;

        if (iteration === 0) {
            baselinePromptBuffer += `This is your first planning iteration. You need to determine what information is needed to answer this request.

Available tools:
1. semantic.search(query, maxFiles) - Find relevant files based on semantic meaning
2. grep.search(pattern, directory) - Search for text patterns in files
3. filesystem.read(path) - Read the contents of a file
4. git.blame(file) - Get authorship information for a file
5. import.analyze(file) - Analyze imports/dependencies of a file

Your task:
1. Decide if you have enough context to hand off to the Worker
2. If not, request specific tools to gather needed context
3. Never fabricate information - only use what tools can provide

`;
        } else {
            if (context) {
                baselinePromptBuffer += `PREVIOUS CONTEXT GATHERED:
${this.formatContextBundle(context)}
`;

                if (context.toolOutputs && context.toolOutputs.length > 0) {
                    baselinePromptBuffer += `TOOL RESULTS:
${this.formatToolResults(context.toolOutputs)}
`;
                }
            }

            baselinePromptBuffer += `
This is iteration ${iteration + 1}. Based on the context already gathered:

1. Do you have enough information to hand off to the Worker?
2. If not, what specific information is still missing?
3. Which tool would provide that information?

Be specific about what you need and why.
`;
        }

        baselinePromptBuffer += `
RESPOND WITH A JSON OBJECT IN THIS EXACT FORMAT:
{
  "status": "ready_for_worker" | "needs_tools" | "blocked" | "stalled" | "complete",
  "reasoning": "Your reasoning about the current state",
  "toolRequests": [ // Only if status is "needs_tools"
    { "tool": "tool.name", "params": { ... } }
  ],
  "confidence": 0.0-1.0,
  "nextAction": "What you need next"
}

Make your decision based on real needs - don't request tools you don't need.
`;

        return baselinePromptBuffer;
    }

    private parsePlannerResponse(responseText: string, request: PlannerRequest): PlannerDecision {
        try {
            const extractedJsonSegment = this.extractCleanestJsonEnvelope(responseText);
            if (extractedJsonSegment) {
                const structuralPayload = JSON.parse(extractedJsonSegment);

                // Ensure tool requests injected out from the raw JSON payload map consistent schema parameters safely
                const verifiedToolRequests: ToolRequest[] = Array.isArray(structuralPayload.toolRequests)
                    ? structuralPayload.toolRequests.map((rawRequest: Record<string, any>) => ({
                        id: String(rawRequest['id'] || randomUUID()),
                        tool: String(rawRequest['tool'] || 'unknown'),
                        params: rawRequest['params'] || {},
                        taskId: request.taskId,
                        workspaceId: request.workspaceId,
                        timestamp: new Date().toISOString(),
                    }))
                    : [];

                return {
                    status: structuralPayload.status || 'blocked',
                    reasoning: structuralPayload.reasoning || 'No reasoning analysis contextual data provided by agent node.',
                    toolRequests: verifiedToolRequests,
                    contextBundle: structuralPayload.contextBundle,
                    confidence: typeof structuralPayload.confidence === 'number' ? structuralPayload.confidence : 0.5,
                    nextAction: structuralPayload.nextAction,
                };
            }
        } catch (err) {
            console.warn('[Planner] Failed structured parser pass on raw token content block. Executing heuristics fallback checks:', err);
        }

        // Heuristics Fallback Strategy
        const normalizedInputTokenString = responseText.toLowerCase();

        if (
            normalizedInputTokenString.includes('ready') ||
            normalizedInputTokenString.includes('enough') ||
            normalizedInputTokenString.includes('can answer')
        ) {
            return {
                status: 'ready_for_worker',
                reasoning: 'Heuristic Match: Agent text stream indicates structural context validation limits are fully reached.',
                confidence: 0.65,
            };
        }

        if (
            normalizedInputTokenString.includes('need more') ||
            normalizedInputTokenString.includes('missing') ||
            normalizedInputTokenString.includes('search')
        ) {
            const algorithmicInferredRequests: ToolRequest[] = [];
            if (
                normalizedInputTokenString.includes('search') ||
                normalizedInputTokenString.includes('grep') ||
                normalizedInputTokenString.includes('find')
            ) {
                algorithmicInferredRequests.push({
                    id: randomUUID(),
                    tool: 'semantic.search',
                    params: { query: request.userPrompt, maxFiles: 10 },
                    taskId: request.taskId,
                    workspaceId: request.workspaceId,
                    timestamp: new Date().toISOString(),
                });
            }

            return {
                status: 'needs_tools',
                reasoning: 'Heuristic Match: Missing information points intercepted in the response block string paths.',
                toolRequests: algorithmicInferredRequests,
                confidence: 0.5,
            };
        }

        return {
            status: 'blocked',
            reasoning: 'Parser Boundary Block: Unable to accurately capture or interpret unstructured agent output: ' + responseText.slice(0, 120),
            confidence: 0.1,
        };
    }

    /**
     * Discovers and extracts valid JSON structural blocks safely using block balance indexes.
     */
    private extractCleanestJsonEnvelope(textBlock: string): string | null {
        const openingBraceIndex = textBlock.indexOf('{');
        if (openingBraceIndex === -1) return null;

        let bracketMatchCounter = 0;
        for (let scanPointer = openingBraceIndex; scanPointer < textBlock.length; scanPointer++) {
            const tokenCharacter = textBlock[scanPointer];
            if (tokenCharacter === '{') bracketMatchCounter++;
            if (tokenCharacter === '}') {
                bracketMatchCounter--;
                if (bracketMatchCounter === 0) {
                    return textBlock.slice(openingBraceIndex, scanPointer + 1);
                }
            }
        }
        return null;
    }

    private formatContextBundle(context: ContextBundle): string {
        let compositionPayloadTrace = `- Files: ${context.files?.length || 0} files found\n`;
        if (context.files && context.files.length > 0) {
            compositionPayloadTrace += context.files.slice(0, 5).map(f => `  - ${f.path} (score: ${f.score})`).join('\n');
            if (context.files.length > 5) {
                compositionPayloadTrace += `\n  ... and ${context.files.length - 5} additional indexes.`;
            }
        }
        return compositionPayloadTrace;
    }

    private formatToolResults(results: readonly ToolResult[]): string {
        return results.map(r => {
            if (r.status === 'success') {
                return `- [${r.requestId}]: SUCCESS\n  ${JSON.stringify(r.data, null, 2).slice(0, 250)}`;
            } else {
                return `- [${r.requestId}]: ${r.status.toUpperCase()} - ${r.error || 'Unknown infrastructure error processing tool execution trace.'}`;
            }
        }).join('\n');
    }

    public getPlannerSession(taskId: string): PlannerSession | null {
        return this.sessions.get(taskId) || null;
    }

    public clearPlannerSession(taskId: string): void {
        this.sessions.delete(taskId);
    }
}