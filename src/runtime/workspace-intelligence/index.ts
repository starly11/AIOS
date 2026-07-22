/**
 * @fileoverview Workspace Intelligence Module
 * Public API for workspace understanding and context generation.
 */

export { ContextEngine } from './context-engine.js';

export type {
    WorkspaceSnapshot,
    ProjectLanguage,
    Framework,
    BuildSystem,
} from './workspace-snapshot.js';

export type {
    ContextPackage,
    EvidenceFile,
} from './context-package.js';
