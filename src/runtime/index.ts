#!/usr/bin/env node

/**
 * @fileoverview AIOS Daemon Executable Entry Point
 * Parses environment configurations, scaffolds local storage dependencies, 
 * registers process lifecycle traps, and initializes the orchestration kernel.
 * @version 1.0.0
 */

import { Runtime } from './runtime.js';
import { resolve, dirname } from 'path';
import { existsSync, mkdirSync } from 'fs';

async function main(): Promise<void> {
    const dbPath = process.env.AIOS_DB_PATH || resolve(process.cwd(), 'data/aios.db');
    const wsPort = parseInt(process.env.AIOS_WS_PORT || '9876', 10);

    // Scaffold data directory context boundaries safely
    const dataDir = dirname(dbPath);
    if (!existsSync(dataDir)) {
        mkdirSync(dataDir, { recursive: true });
    }

    const runtime = new Runtime(dbPath, wsPort);
    let isShuttingDown = false;

    const initiateGracefulShutdown = async (signal: string): Promise<void> => {
        if (isShuttingDown) return;
        isShuttingDown = true;

        console.log(`\n[Process] Received ${signal}. Initiating clean subsystem teardown...`);
        try {
            // Set a hard timeout barrier for cleanup loops
            const shutdownTimeout = setTimeout(() => {
                console.error('[Process] Forced shutdown executed: Teardown exceeded deadline.');
                process.exit(1);
            }, 10000);

            await runtime.stop();
            clearTimeout(shutdownTimeout);

            console.log('[Process] Engine terminated successfully.');
            process.exit(0);
        } catch (err) {
            console.error('[Process] Critical failure during runtime cleanup sequence:', err);
            process.exit(1);
        }
    };

    // Register termination listener vectors
    process.on('SIGINT', () => { initiateGracefulShutdown('SIGINT'); });
    process.on('SIGTERM', () => { initiateGracefulShutdown('SIGTERM'); });

    // Trap unhandled exceptions to prevent background resource leaks
    process.on('unhandledRejection', (reason) => {
        console.error('[Fatal] Unhandled Promise Rejection at Top-Level:', reason);
        initiateGracefulShutdown('UNHANDLED_REJECTION');
    });

    process.on('uncaughtException', (error) => {
        console.error('[Fatal] Uncaught Exception thrown in Main Thread:', error);
        initiateGracefulShutdown('UNCAUGHT_EXCEPTION');
    });

    // Ignite the AIOS operational kernel
    await runtime.start();
    console.log('Press Ctrl+C to safely stop the process.');
}

main().catch((err) => {
    console.error('[Fatal] Boot sequence interrupted by runtime exception:', err);
    process.exit(1);
});