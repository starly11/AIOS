/**
 * @fileoverview Reasoning Engine Types - Core models for reasoning sessions
 */

export type ReasoningPhase =
    | 'start'
    | 'initial_analysis'
    | 'request_evidence'
    | 'waiting_for_runtime'
    | 'evidence_review'
    | 'follow_up'
    | 'patch_generation'
    | 'patch_review'
    | 'final_response'
    | 'completed'
    | 'failed';

export type EvidenceCategory =
    | 'source_code'
    | 'configuration'
    | 'logs'
    | 'git'
    | 'filesystem'
    | 'database'
    | 'environment'
    | 'terminal_output'
    | 'build_output'
    | 'testing_output'
    | 'documentation'
    | 'workspace_metadata';

export type EvidencePriority = 'critical' | 'high' | 'medium' | 'low';

export type CompletionState = 'in_progress' | 'evidence_complete' | 'solution_ready' | 'max_turns_reached' | 'failed';

export interface EvidenceRequest {
    readonly category: EvidenceCategory;
    readonly priority: EvidencePriority;
    readonly description: string;
    readonly specificPath?: string;
    readonly searchPattern?: string;
}

export interface AIRequest {
    readonly needEvidence: boolean;
    readonly reason: string;
    readonly requests: readonly EvidenceRequest[];
    readonly analysis?: string;
    readonly confidence?: number;
    readonly nextRecommendation?: string;
    readonly finalAnswer?: string;
}

export interface RuntimeAction {
    readonly type: string;
    readonly tool: string;
    readonly params: Record<string, unknown>;
    readonly result?: unknown;
    readonly success: boolean;
    readonly duration: number;
}

export interface ReasoningTurn {
    readonly turnId: string;
    readonly sessionId: string;
    readonly question: string;
    readonly response: string;
    readonly attachments: readonly string[];
    readonly evidenceUsed: readonly string[];
    readonly toolRequestsRequestedByAI: readonly EvidenceRequest[];
    readonly runtimeActionsExecuted: readonly RuntimeAction[];
    readonly duration: number;
    readonly tokensEstimated: number;
    readonly confidence: number;
    readonly timestamp: string;
    readonly phase: ReasoningPhase;
}

export interface ContextBudget {
    readonly maxTokens: number;
    readonly currentTokens: number;
    readonly evidenceCount: number;
    readonly attachmentCount: number;
    readonly conversationGrowth: number;
}

export interface ReasoningSession {
    readonly sessionId: string;
    readonly taskId: string;
    readonly provider: string;
    readonly conversationId: string | null;
    readonly status: 'active' | 'paused' | 'completed' | 'failed';
    readonly goal: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly turnCount: number;
    readonly currentPhase: ReasoningPhase;
    readonly contextBudget: ContextBudget;
    readonly tokenEstimate: number;
    readonly confidence: number;
    readonly completionState: CompletionState;
    readonly activeEvidence: readonly string[];
    readonly reasoningHistory: readonly ReasoningTurn[];
    readonly strategy: string | null;
    readonly workspaceId: string;
    readonly tabId: number;
}

export interface StructuredBrowserPrompt {
    readonly systemContext: string;
    readonly taskGoal: string;
    readonly currentPhase: ReasoningPhase;
    readonly evidenceSummary: string;
    readonly availableEvidence: readonly string[];
    readonly previousTurns: readonly ReasoningTurn[];
    readonly instructions: string;
}

export interface StructuredBrowserResponse {
    readonly analysis: string;
    readonly missingEvidence: readonly EvidenceRequest[];
    readonly confidence: number;
    readonly nextRecommendation: string;
    readonly finalAnswer: string | null;
    readonly rawResponse: string;
}

export interface ReasoningMetrics {
    readonly totalSessions: number;
    readonly averageTurns: number;
    readonly averageEvidenceRequests: number;
    readonly averageRuntimeActions: number;
    readonly completionRate: number;
    readonly recoverySuccessRate: number;
    readonly averageProviderLatency: number;
    readonly averageReasoningDuration: number;
    readonly contextGrowthRate: number;
}
