/**
 * @fileoverview Reasoning Engine - Coordinates reasoning sessions with browser AI
 * The browser AI is an advisor. The Runtime is the authority.
 */

import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import type {
    ReasoningSession,
    ReasoningTurn,
    ReasoningPhase,
    EvidenceRequest,
    RuntimeAction,
    StructuredBrowserPrompt,
    StructuredBrowserResponse,
    ReasoningMetrics,
} from './reasoning-types.js';
import type { ContextPackage } from '../workspace-intelligence/context-package.js';
import type { InvestigationPlan } from '../investigation-strategies/strategy-types.js';
import { AIOSLogger } from '../logging/logger.js';

const MAX_TURNS = 15;
const MAX_TOKENS = 8000;
const CONFIDENCE_THRESHOLD = 0.85;
const EVIDENCE_CONFIDENCE_THRESHOLD = 0.7;

interface SessionRecord {
    session: ReasoningSession;
    turns: ReasoningTurn[];
}

export class ReasoningEngine extends EventEmitter {
    private readonly sessions = new Map<string, SessionRecord>();
    private readonly logger: AIOSLogger;
    private readonly metrics: {
        sessions: number;
        totalTurns: number;
        totalEvidenceRequests: number;
        totalRuntimeActions: number;
        completions: number;
        recoveries: number;
        providerLatencies: number[];
        reasoningDurations: number[];
    };

    constructor(logger: AIOSLogger) {
        super();
        this.logger = logger;
        this.metrics = {
            sessions: 0,
            totalTurns: 0,
            totalEvidenceRequests: 0,
            totalRuntimeActions: 0,
            completions: 0,
            recoveries: 0,
            providerLatencies: [],
            reasoningDurations: [],
        };
    }

    // ============================================================================
    // Session Lifecycle
    // ============================================================================

    createSession(
        taskId: string,
        provider: string,
        goal: string,
        workspaceId: string,
        tabId: number,
        strategy: string | null = null
    ): ReasoningSession {
        const sessionId = randomUUID();
        const now = new Date().toISOString();

        const session: ReasoningSession = {
            sessionId,
            taskId,
            provider,
            conversationId: null,
            status: 'active',
            goal,
            createdAt: now,
            updatedAt: now,
            turnCount: 0,
            currentPhase: 'start',
            contextBudget: {
                maxTokens: MAX_TOKENS,
                currentTokens: 0,
                evidenceCount: 0,
                attachmentCount: 0,
                conversationGrowth: 0,
            },
            tokenEstimate: 0,
            confidence: 0,
            completionState: 'in_progress',
            activeEvidence: [],
            reasoningHistory: [],
            strategy,
            workspaceId,
            tabId,
        };

        this.sessions.set(sessionId, { session, turns: [] });
        this.metrics.sessions++;

        this.logger.info('reasoning.session', `Session created: ${sessionId.slice(0, 8)} for task ${taskId.slice(0, 8)}`);
        this.emit('session_created', session);

        return session;
    }

    getSession(sessionId: string): ReasoningSession | null {
        return this.sessions.get(sessionId)?.session || null;
    }

    pauseSession(sessionId: string): void {
        const record = this.sessions.get(sessionId);
        if (!record) return;

        record.session = { ...record.session, status: 'paused', updatedAt: new Date().toISOString() };
        this.logger.info('reasoning.session', `Session paused: ${sessionId.slice(0, 8)}`);
        this.emit('session_paused', record.session);
    }

    resumeSession(sessionId: string): void {
        const record = this.sessions.get(sessionId);
        if (!record) return;

        record.session = { ...record.session, status: 'active', updatedAt: new Date().toISOString() };
        this.logger.info('reasoning.session', `Session resumed: ${sessionId.slice(0, 8)}`);
        this.emit('session_resumed', record.session);
    }

    completeSession(sessionId: string, finalAnswer: string): void {
        const record = this.sessions.get(sessionId);
        if (!record) return;

        record.session = {
            ...record.session,
            status: 'completed',
            completionState: 'solution_ready',
            currentPhase: 'completed',
            updatedAt: new Date().toISOString(),
        };
        this.metrics.completions++;

        this.logger.info('reasoning.session', `Session completed: ${sessionId.slice(0, 8)} with ${record.turns.length} turns`);
        this.emit('session_completed', { session: record.session, finalAnswer });
    }

    failSession(sessionId: string, reason: string): void {
        const record = this.sessions.get(sessionId);
        if (!record) return;

        record.session = {
            ...record.session,
            status: 'failed',
            completionState: 'failed',
            currentPhase: 'failed',
            updatedAt: new Date().toISOString(),
        };

        this.logger.error('reasoning.session', `Session failed: ${sessionId.slice(0, 8)} - ${reason}`);
        this.emit('session_failed', { session: record.session, reason });
    }

    // ============================================================================
    // Reasoning Loop
    // ============================================================================

    async executeReasoningLoop(
        sessionId: string,
        contextPackage: ContextPackage,
        investigationPlan: InvestigationPlan,
        browserAdapter: {
            sendPrompt: (tabId: number, text: string) => Promise<void>;
            readResponse: (tabId: number) => Promise<string>;
            waitUntilFinished: (tabId: number) => Promise<string>;
        },
        evidenceCollector: (requests: readonly EvidenceRequest[]) => Promise<RuntimeAction[]>
    ): Promise<{ success: boolean; finalAnswer: string; turns: number }> {
        const record = this.sessions.get(sessionId);
        if (!record) throw new Error(`Session ${sessionId} not found`);

        const { session } = record;
        let currentPhase: ReasoningPhase = 'initial_analysis';
        let turnCount = 0;
        let finalAnswer = '';

        this.updatePhase(sessionId, currentPhase);

        while (turnCount < MAX_TURNS && record.session.status === 'active') {
            turnCount++;

            // Build structured prompt
            const prompt = this.buildStructuredPrompt(session, contextPackage, investigationPlan, record.turns);

            // Send to browser AI
            const startTime = Date.now();
            this.updatePhase(sessionId, 'waiting_for_runtime');

            let aiResponse: string;
            try {
                await browserAdapter.sendPrompt(session.tabId, prompt.systemContext + '\n\n' + prompt.instructions);
                aiResponse = await browserAdapter.waitUntilFinished(session.tabId);
            } catch (err) {
                this.logger.error('reasoning.turn', `Browser communication failed: ${err}`);
                this.updatePhase(sessionId, 'failed');
                this.failSession(sessionId, `Browser communication failed: ${err}`);
                return { success: false, finalAnswer: '', turns: turnCount };
            }

            const providerLatency = Date.now() - startTime;
            this.metrics.providerLatencies.push(providerLatency);

            // Parse AI response
            this.updatePhase(sessionId, 'evidence_review');
            const parsed = this.parseAIResponse(aiResponse);

            // Create turn record
            const turn = this.createTurn(sessionId, prompt.systemContext, aiResponse, record.turns, currentPhase, providerLatency);
            record.turns.push(turn);
            this.metrics.totalTurns++;
            this.metrics.totalEvidenceRequests += parsed.missingEvidence.length;

            // Update session
            record.session = {
                ...record.session,
                turnCount,
                confidence: parsed.confidence,
                updatedAt: new Date().toISOString(),
                tokenEstimate: this.estimateTokens(record.turns),
            };

            // Check completion
            if (parsed.finalAnswer) {
                finalAnswer = parsed.finalAnswer;
                this.completeSession(sessionId, finalAnswer);
                return { success: true, finalAnswer, turns: turnCount };
            }

            // Handle evidence requests
            if (parsed.missingEvidence.length > 0 && parsed.confidence < CONFIDENCE_THRESHOLD) {
                this.updatePhase(sessionId, 'request_evidence');

                // Collect evidence from runtime
                const actions = await evidenceCollector(parsed.missingEvidence);
                this.metrics.totalRuntimeActions += actions.length;

                this.updatePhase(sessionId, 'follow_up');
                continue;
            }

            // Check if confidence is high enough
            if (parsed.confidence >= CONFIDENCE_THRESHOLD && parsed.nextRecommendation) {
                this.updatePhase(sessionId, 'final_response');
                finalAnswer = parsed.analysis + '\n\n' + parsed.nextRecommendation;
                this.completeSession(sessionId, finalAnswer);
                return { success: true, finalAnswer, turns: turnCount };
            }

            // Low confidence, no evidence requests - might be stuck
            if (parsed.confidence < EVIDENCE_CONFIDENCE_THRESHOLD && parsed.missingEvidence.length === 0) {
                this.updatePhase(sessionId, 'follow_up');
                continue;
            }

            // Default: continue reasoning
            this.updatePhase(sessionId, 'follow_up');
        }

        // Max turns reached
        if (turnCount >= MAX_TURNS) {
            record.session = {
                ...record.session,
                completionState: 'max_turns_reached',
            };
        }

        finalAnswer = this.generateFinalSummary(record.turns);
        this.completeSession(sessionId, finalAnswer);
        return { success: true, finalAnswer, turns: turnCount };
    }

    // ============================================================================
    // Structured Browser Protocol
    // ============================================================================

    private buildStructuredPrompt(
        session: ReasoningSession,
        contextPackage: ContextPackage,
        plan: InvestigationPlan,
        previousTurns: readonly ReasoningTurn[]
    ): StructuredBrowserPrompt {
        const systemContext = this.buildSystemContext(session, contextPackage, plan);
        const instructions = this.buildInstructions(session, previousTurns);

        return {
            systemContext,
            taskGoal: session.goal,
            currentPhase: session.currentPhase,
            evidenceSummary: this.summarizeEvidence(session.activeEvidence),
            availableEvidence: session.activeEvidence,
            previousTurns: previousTurns.slice(-5), // Last 5 turns for context
            instructions,
        };
    }

    private buildSystemContext(
        session: ReasoningSession,
        contextPackage: ContextPackage,
        plan: InvestigationPlan
    ): string {
        let ctx = `You are an AI reasoning assistant working within the AIOS runtime system.

CRITICAL RULES:
- You are an ADVISOR only. You NEVER execute tools, commands, or actions.
- You analyze evidence provided by the Runtime.
- You request ADDITIONAL evidence when needed using structured JSON.
- You NEVER output shell commands, file operations, or system commands.
- The Runtime decides what to execute based on your requests.

TASK GOAL: ${session.goal}

INVESTIGATION STRATEGY: ${plan.strategy}
REASONING: ${plan.reasoning}

WORKSPACE CONTEXT:
- Language: ${contextPackage.snapshot.language}
- Framework: ${contextPackage.snapshot.framework}
- Build System: ${contextPackage.snapshot.buildSystem}
- Root Path: ${contextPackage.snapshot.rootPath}

EVIDENCE ALREADY COLLECTED:
${session.activeEvidence.length > 0 ? session.activeEvidence.join(', ') : 'None yet'}

FILES IN CONTEXT:
${contextPackage.evidence.slice(0, 10).map(e => `- ${e.path} (relevance: ${e.relevance})`).join('\n')}
`;

        return ctx;
    }

    private buildInstructions(_session: ReasoningSession, previousTurns: readonly ReasoningTurn[]): string {
        if (previousTurns.length === 0) {
            return `Analyze the task goal and workspace context.
Determine what information is needed to solve the problem.
If you need more evidence, request it using the structured JSON format below.

RESPOND WITH A JSON OBJECT:
{
  "analysis": "Your analysis of the current situation",
  "missingEvidence": [
    {
      "category": "source_code|configuration|logs|git|filesystem|database|environment|terminal_output|build_output|testing_output|documentation|workspace_metadata",
      "priority": "critical|high|medium|low",
      "description": "What you need",
      "specificPath": "optional path if known"
    }
  ],
  "confidence": 0.0-1.0,
  "nextRecommendation": "What should happen next",
  "finalAnswer": null
}

If you have enough information to provide a final answer, set finalAnswer instead.`;
        }

        return `Continue your analysis based on the evidence collected.
Review what you've learned so far.
If you need more evidence, request it.
If you're ready to provide a solution, set finalAnswer.

RESPOND WITH A JSON OBJECT:
{
  "analysis": "Updated analysis based on new evidence",
  "missingEvidence": [...],
  "confidence": 0.0-1.0,
  "nextRecommendation": "Next step",
  "finalAnswer": null or "Your complete solution"
}`;
    }

    // ============================================================================
    // Response Parsing
    // ============================================================================

    private parseAIResponse(response: string): StructuredBrowserResponse {
        const rawResponse = response;

        // Try JSON parsing
        try {
            const jsonMatch = response.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]);
                return {
                    analysis: parsed.analysis || '',
                    missingEvidence: Array.isArray(parsed.missingEvidence)
                        ? parsed.missingEvidence.map((e: any) => ({
                            category: e.category || 'source_code',
                            priority: e.priority || 'medium',
                            description: e.description || '',
                            specificPath: e.specificPath,
                            searchPattern: e.searchPattern,
                        }))
                        : [],
                    confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.5,
                    nextRecommendation: parsed.nextRecommendation || '',
                    finalAnswer: parsed.finalAnswer || null,
                    rawResponse,
                };
            }
        } catch {
            // JSON parse failed, use heuristics
        }

        // Heuristic fallback
        return this.parseWithHeuristics(response, rawResponse);
    }

    private parseWithHeuristics(text: string, rawResponse: string): StructuredBrowserResponse {
        const lower = text.toLowerCase();

        // Check for final answer indicators
        if (lower.includes('final answer') || lower.includes('solution') || lower.includes('here is the fix')) {
            return {
                analysis: text,
                missingEvidence: [],
                confidence: 0.8,
                nextRecommendation: '',
                finalAnswer: text,
                rawResponse,
            };
        }

        // Check for evidence requests
        const needsEvidence = lower.includes('need more') || lower.includes('missing') || lower.includes('require');
        if (needsEvidence) {
            const evidenceRequests: EvidenceRequest[] = [];

            if (lower.includes('file') || lower.includes('source')) {
                evidenceRequests.push({ category: 'source_code', priority: 'high', description: 'Source code files' });
            }
            if (lower.includes('config')) {
                evidenceRequests.push({ category: 'configuration', priority: 'medium', description: 'Configuration files' });
            }
            if (lower.includes('log')) {
                evidenceRequests.push({ category: 'logs', priority: 'medium', description: 'Log files' });
            }
            if (lower.includes('error')) {
                evidenceRequests.push({ category: 'build_output', priority: 'high', description: 'Error output' });
            }

            return {
                analysis: text,
                missingEvidence: evidenceRequests,
                confidence: 0.4,
                nextRecommendation: 'Collect requested evidence',
                finalAnswer: null,
                rawResponse,
            };
        }

        // Default: moderate confidence, analysis provided
        return {
            analysis: text,
            missingEvidence: [],
            confidence: 0.5,
            nextRecommendation: 'Continue analysis',
            finalAnswer: null,
            rawResponse,
        };
    }

    // ============================================================================
    // Turn Management
    // ============================================================================

    private createTurn(
        sessionId: string,
        question: string,
        response: string,
        previousTurns: readonly ReasoningTurn[],
        phase: ReasoningPhase,
        duration: number
    ): ReasoningTurn {
        const turn: ReasoningTurn = {
            turnId: randomUUID(),
            sessionId,
            question,
            response,
            attachments: [],
            evidenceUsed: previousTurns.length > 0
                ? previousTurns[previousTurns.length - 1].evidenceUsed
                : [],
            toolRequestsRequestedByAI: [],
            runtimeActionsExecuted: [],
            duration,
            tokensEstimated: this.estimateTokenCount(response),
            confidence: 0,
            timestamp: new Date().toISOString(),
            phase,
        };

        return turn;
    }

    // ============================================================================
    // Phase Management
    // ============================================================================

    private updatePhase(sessionId: string, phase: ReasoningPhase): void {
        const record = this.sessions.get(sessionId);
        if (!record) return;

        record.session = {
            ...record.session,
            currentPhase: phase,
            updatedAt: new Date().toISOString(),
        };

        this.emit('phase_changed', { sessionId, phase });
    }

    // ============================================================================
    // Context Budget
    // ============================================================================

    private estimateTokens(turns: readonly ReasoningTurn[]): number {
        let total = 0;
        for (const turn of turns) {
            total += turn.tokensEstimated;
        }
        return total;
    }

    private estimateTokenCount(text: string): number {
        // Rough estimate: 1 token per 4 characters
        return Math.ceil(text.length / 4);
    }

    private summarizeEvidence(evidence: readonly string[]): string {
        if (evidence.length === 0) return 'No evidence collected yet';
        return `${evidence.length} evidence items collected: ${evidence.slice(0, 5).join(', ')}${evidence.length > 5 ? '...' : ''}`;
    }

    // ============================================================================
    // Final Summary
    // ============================================================================

    private generateFinalSummary(turns: readonly ReasoningTurn[]): string {
        if (turns.length === 0) return 'No reasoning turns completed';

        const lastTurn = turns[turns.length - 1];
        return `Reasoning completed after ${turns.length} turns.\n\nFinal analysis:\n${lastTurn.response}`;
    }

    // ============================================================================
    // Recovery
    // ============================================================================

    recoverSession(sessionId: string): ReasoningSession | null {
        const record = this.sessions.get(sessionId);
        if (!record) return null;

        this.metrics.recoveries++;
        this.logger.info('reasoning.recovery', `Session recovered: ${sessionId.slice(0, 8)}`);

        return record.session;
    }

    // ============================================================================
    // Metrics
    // ============================================================================

    getMetrics(): ReasoningMetrics {
        const totalSessions = this.metrics.sessions;
        if (totalSessions === 0) {
            return {
                totalSessions: 0,
                averageTurns: 0,
                averageEvidenceRequests: 0,
                averageRuntimeActions: 0,
                completionRate: 0,
                recoverySuccessRate: 0,
                averageProviderLatency: 0,
                averageReasoningDuration: 0,
                contextGrowthRate: 0,
            };
        }

        const avgTurns = this.metrics.totalTurns / totalSessions;
        const avgEvidence = this.metrics.totalEvidenceRequests / totalSessions;
        const avgActions = this.metrics.totalRuntimeActions / totalSessions;
        const completionRate = this.metrics.completions / totalSessions;
        const recoveryRate = this.metrics.recoveries / totalSessions;

        const avgLatency = this.metrics.providerLatencies.length > 0
            ? this.metrics.providerLatencies.reduce((a, b) => a + b, 0) / this.metrics.providerLatencies.length
            : 0;

        return {
            totalSessions,
            averageTurns: Math.round(avgTurns * 10) / 10,
            averageEvidenceRequests: Math.round(avgEvidence * 10) / 10,
            averageRuntimeActions: Math.round(avgActions * 10) / 10,
            completionRate: Math.round(completionRate * 100) / 100,
            recoverySuccessRate: Math.round(recoveryRate * 100) / 100,
            averageProviderLatency: Math.round(avgLatency),
            averageReasoningDuration: 0,
            contextGrowthRate: 0,
        };
    }

    // ============================================================================
    // Session List
    // ============================================================================

    listSessions(): readonly ReasoningSession[] {
        return Array.from(this.sessions.values()).map(r => r.session);
    }

    getActiveSessions(): readonly ReasoningSession[] {
        return this.listSessions().filter(s => s.status === 'active');
    }
}
