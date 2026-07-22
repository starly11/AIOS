/**
 * @fileoverview Context Package - Output of ContextEngine for Solution Agent
 * Contains workspace intelligence assembled for a specific investigation.
 */

import type { WorkspaceSnapshot } from './workspace-snapshot.js';

export interface EvidenceFile {
    readonly path: string;
    readonly relevance: number;
    readonly reason: string;
    readonly size: number;
    readonly language: string;
}

export interface RepositorySummary {
    readonly totalFiles: number;
    readonly totalDirectories: number;
    readonly estimatedLOC: number;
    readonly primaryLanguage: string;
    readonly languages: readonly string[];
}

export interface LanguageSummary {
    readonly language: string;
    readonly fileCount: number;
    readonly percentage: number;
}

export interface FrameworkSummary {
    readonly framework: string;
    readonly version: string | null;
    readonly configFiles: readonly string[];
}

export interface InvestigationRecord {
    readonly query: string;
    readonly timestamp: string;
    readonly filesAccessed: readonly string[];
    readonly duration: number;
}

export interface ContextPackage {
    readonly snapshot: WorkspaceSnapshot;
    readonly evidence: readonly EvidenceFile[];
    readonly relevantFiles: readonly string[];
    readonly repositorySummary: RepositorySummary;
    readonly languageSummary: readonly LanguageSummary[];
    readonly frameworkSummary: FrameworkSummary | null;
    readonly investigationHistory: readonly InvestigationRecord[];
    readonly tokenEstimate: number;
    readonly priorityMap: Readonly<Record<string, number>>;
}
