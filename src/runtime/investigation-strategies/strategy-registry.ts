/**
 * @fileoverview Strategy Registry - Self-registering strategy plugin system
 */

import type { InvestigationStrategy, StrategyCategory } from './strategy-types.js';

export class StrategyRegistry {
    private readonly strategies = new Map<StrategyCategory, InvestigationStrategy>();

    register(strategy: InvestigationStrategy): void {
        if (this.strategies.has(strategy.category)) {
            throw new Error(`Strategy already registered: ${strategy.category}`);
        }
        this.strategies.set(strategy.category, strategy);
    }

    get(category: StrategyCategory): InvestigationStrategy | undefined {
        return this.strategies.get(category);
    }

    getAll(): readonly InvestigationStrategy[] {
        return Array.from(this.strategies.values());
    }

    getCategories(): readonly StrategyCategory[] {
        return Array.from(this.strategies.keys());
    }

    has(category: StrategyCategory): boolean {
        return this.strategies.has(category);
    }
}
