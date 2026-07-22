/**
 * @fileoverview Investigation Strategies Module
 * Public API for deterministic investigation strategy selection.
 */

export { StrategyEngine } from './strategy-engine.js';
export { StrategyRegistry } from './strategy-registry.js';

export type {
    InvestigationStrategy,
    StrategyCategory,
    StrategyDetectionResult,
    InvestigationPlan,
    InvestigationMetrics,
    ToolRequest,
    CompletionCriteria,
} from './strategy-types.js';

// Export individual strategies for external registration
export { AuthenticationStrategy } from './strategies/authentication.js';
export { AuthorizationStrategy } from './strategies/authorization.js';
export { ConfigurationStrategy } from './strategies/configuration.js';
export { BuildStrategy } from './strategies/build.js';
export { CompilationStrategy } from './strategies/compilation.js';
export { DependencyStrategy } from './strategies/dependency.js';
export { DatabaseStrategy } from './strategies/database.js';
export { ApiStrategy } from './strategies/api.js';
export { NetworkingStrategy } from './strategies/networking.js';
export { DockerStrategy } from './strategies/docker.js';
export { EnvironmentStrategy } from './strategies/environment.js';
export { FilesystemStrategy } from './strategies/filesystem.js';
export { GitStrategy } from './strategies/git.js';
export { TestingStrategy } from './strategies/testing.js';
export { PerformanceStrategy } from './strategies/performance.js';
export { MemoryStrategy } from './strategies/memory.js';
export { CrashStrategy } from './strategies/crash.js';
export { RuntimeStrategy } from './strategies/runtime.js';
export { FallbackStrategy } from './strategies/fallback.js';
