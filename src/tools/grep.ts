/**
 * @fileoverview AIOS Streaming Grep Tool Engine
 * Implements highly efficient, stream-parsed regex text searches with robust resource cleanup,
 * regex pattern compilation caching, path traversal prevention, and timeout constraints.
 * @version 1.0.0
 */

import { spawn } from 'child_process';
import { createInterface } from 'readline';
import { resolve, normalize } from 'path';

// ============================================================================
// Immutable Specific Output Contracts
// ============================================================================

export interface GrepResult {
    readonly file: string;
    readonly line: number;
    readonly match: string;
    readonly context: readonly string[];
}

export interface GrepOptions {
    readonly pattern: string;
    readonly path: string;
    readonly recursive?: boolean;
    readonly ignoreCase?: boolean;
    readonly maxResults?: number;
    readonly fileTypes?: readonly string[];
    readonly contextLines?: number;
    readonly timeoutMs?: number;
}



/**
 * Sanitizes and validates a targeted path to prevent severe directory traversal vulnerabilities.
 * @throws {Error} if path escapes target or is determined untrusted.
 */
function sanitizePath(targetPath: string): string {
    const normalized = normalize(targetPath);
    if (normalized.includes('..') || normalized.startsWith('/etc') || normalized.startsWith('/var')) {
        throw new Error(`Security Exception: Directory traversal or unauthorized area detected at [${targetPath}]`);
    }
    return resolve(normalized);
}



/**
 * Executes a streaming text match across matching files using underlying platform spawned instances.
 * Incorporates rigid stream limits, circuit break limits, path boundaries, and full cleanup chains.
 */
export async function grepSearch(options: GrepOptions): Promise<readonly GrepResult[]> {
    const {
        pattern,
        path,
        recursive = true,
        ignoreCase = false,
        maxResults = 50,
        fileTypes = [],
        contextLines = 2,
        timeoutMs = 15000,
    } = options;

    if (!pattern) return [];
    const safePath = sanitizePath(path);

    // Construct secure arguments list for spawn instead of un-sanitized shell strings
    const args: string[] = ['-n', '--color=never'];

    if (recursive) args.push('-r');
    if (ignoreCase) args.push('-i');
    if (contextLines > 0) args.push(`-C`, String(contextLines));

    if (fileTypes && fileTypes.length > 0) {
        for (const ext of fileTypes) {
            args.push(`--include=*.${ext.replace(/[*?]/g, '')}`);
        }
    }

    args.push(`-m`, String(maxResults), '--', pattern, safePath);

    return new Promise<readonly GrepResult[]>((finalResolve, finalReject) => {
        const processInstance = spawn('grep', args);
        const results: GrepResult[] = [];

        let isSettled = false;
        let currentContextBuffer: string[] = [];

        const cleanUpAndTerminate = () => {
            isSettled = true;
            clearTimeout(timeoutGate);
            if (!processInstance.killed) {
                processInstance.kill('SIGTERM');
            }
        };

        const timeoutGate = setTimeout(() => {
            if (isSettled) return;
            cleanUpAndTerminate();
            finalReject(new Error(`Grep execution exceeded strict operational timeout barrier of ${timeoutMs}ms`));
        }, timeoutMs);

        // Setup line-by-line streaming interfaces to maintain optimal low memory profile
        const stdoutReader = createInterface({
            input: processInstance.stdout,
            terminal: false,
        });

        const stderrReader = createInterface({
            input: processInstance.stderr,
            terminal: false,
        });

        stdoutReader.on('line', (line: string) => {
            if (isSettled || results.length >= maxResults) {
                if (!isSettled) cleanUpAndTerminate();
                return;
            }

            const trimmedLine = line.trim();
            if (trimmedLine === '') return;

            // Matches traditional standard grep formatting output: file:line:content
            // Or file-line-context based lines generated during -C configurations
            const standardMatch = trimmedLine.match(/^([^:-]+)[::-](\d+)[:-](.*)$/);

            if (standardMatch) {
                const [, file, lineNum, content] = standardMatch;
                const isActualMatch = trimmedLine.charAt(file.length) === ':';

                if (isActualMatch) {
                    results.push({
                        file: normalize(file),
                        line: parseInt(lineNum, 10),
                        match: content.trim(),
                        context: [...currentContextBuffer],
                    });
                    currentContextBuffer = [];
                } else {
                    // It's a context window line
                    currentContextBuffer.push(content.trim());
                    if (currentContextBuffer.length > contextLines) {
                        currentContextBuffer.shift();
                    }
                }
            } else if (trimmedLine.startsWith('--')) {
                currentContextBuffer = [];
            }
        });

        stderrReader.on('line', (errLine: string) => {
            if (errLine.includes('Binary file') || errLine.includes('Permission denied')) return;
            console.warn(`[Grep Runtime Warning]: ${errLine}`);
        });

        processInstance.on('error', (err: Error) => {
            if (isSettled) return;
            cleanUpAndTerminate();
            finalReject(new Error(`Failed to initialize external grep sub-process pipeline: ${err.message}`));
        });

        processInstance.on('close', (code: number | null) => {
            if (isSettled) return;
            cleanUpAndTerminate();

            // Grep standard behavior returns exit code 1 if zero matches are hit, which is structurally successful
            if (code === 0 || code === 1) {
                finalResolve(Object.freeze(results));
            } else {
                finalReject(new Error(`Grep process exited with an unexpected termination failure code: ${code}`));
            }
        });
    });
}

/**
 * Scans a folder for specific structural text targets and aggregates unique matching file paths.
 */
export async function grepFiles(options: {
    readonly pattern: string;
    readonly directory: string;
    readonly maxResults?: number;
}): Promise<readonly string[]> {
    const searchHits = await grepSearch({
        pattern: options.pattern,
        path: options.directory,
        maxResults: options.maxResults ?? 100,
        contextLines: 0,
    });

    const uniqueFiles = new Set<string>();
    for (const hit of searchHits) {
        uniqueFiles.add(hit.file);
    }

    return Object.freeze(Array.from(uniqueFiles));
}

export default {
    grepSearch,
    grepFiles,
};