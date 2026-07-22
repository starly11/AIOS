import { defineConfig, defineWorkspace } from 'vitest/config';

// Base Configuration Shared Profile
const sharedTestConfig = {
    globals: true,
    coverage: {
        provider: 'v8' as const,
        reporter: ['text' as const, 'json' as const, 'html' as const],
        reportsDirectory: './coverage',
    },
};

export default defineConfig({
    test: {
        // Fallback orchestrator points
        include: ['tools/**/*.test.ts'],
        ...sharedTestConfig,
    },
});

// Workspace definition to isolate execution environments cleanly
export const workspace = defineWorkspace([
    {
        extends: './vitest.config.ts',
        test: {
            name: 'runtime',
            environment: 'node',
            include: ['src/runtime/**/*.test.ts'],
            ...sharedTestConfig,
        },
    },
    {
        extends: './vitest.config.ts',
        test: {
            name: 'extension',
            environment: 'jsdom', // Provides browser environment simulation
            include: ['src/extension/**/*.test.ts'],
            ...sharedTestConfig,
            // Setup file to safely mock the 'chrome' extension namespace API
            setupFiles: ['./src/extension/test/setup.ts'],
        },
    },
]);