/**
 * @fileoverview AIOS Streaming Git Blame and Metadata Extraction Engine
 * Secures runtime repository access via safe process spawning.
 * Employs optimized line-by-line structural porcelain parsing, memory footprint mitigation,
 * and structural isolation guards.
 * @version 1.0.0
 */

import { spawn } from 'child_process';
import { createInterface } from 'readline';
import { existsSync } from 'fs';
import { resolve, normalize } from 'path';

// ============================================================================
// Immutable Specific Output Contracts
// ============================================================================

export interface BlameInfo {
    readonly file: string;
    readonly line: number;
    readonly author: string;
    readonly email: string;
    readonly timestamp: string;
    readonly commit: string;
    readonly summary: string;
    readonly previousCommit?: string;
}

export interface FileBlameResult {
    readonly file: string;
    readonly totalLines: number;
    readonly blames: readonly BlameInfo[];
    readonly authorship: Readonly<Record<string, number>>;
    readonly lastModified: string;
    readonly lastAuthor: string;
}

/**
 * Validates file path parameters and returns a normalized secure absolute path string.
 */
function checkAndNormalizePath(filePath: string): string {
    const absolutePath = resolve(normalize(filePath));
    if (!existsSync(absolutePath)) {
        throw new Error(`Target resource entity could not be found at path: ${absolutePath}`);
    }
    return absolutePath.replace(/\\/g, '/');
}

/**
 * Requests line-by-line code ownership annotations from an underlying Git repository.
 * Utilizes streaming lines to minimize peak memory utilization for large target files.
 */
export async function getFileBlame(filePath: string, repoPath?: string): Promise<FileBlameResult> {
    const safeFilePath = checkAndNormalizePath(filePath);
    const executionDirectory = repoPath ? resolve(normalize(repoPath)) : process.cwd();

    // Parameterize options securely inside an argument array rather than unsafe string evaluation
    const processArguments = ['blame', '--porcelain', '--line-porcelain', '--', safeFilePath];

    return new Promise<FileBlameResult>((finalResolve, finalReject) => {
        const gitProcess = spawn('git', processArguments, { cwd: executionDirectory });

        const calculatedBlames: BlameInfo[] = [];
        const internalAuthorshipMap: Record<string, number> = {};
        let isTerminated = false;

        // Buffer to hold parameters for the commit currently being tracked by porcelain
        let activeCommit = '';
        let activeLineNumber = 0;
        let activeAuthor = 'Unknown';
        let activeEmail = '';
        let activeTimestamp = '';
        let activeSummary = '';

        const cleanUpAndExit = () => {
            isTerminated = true;
            if (!gitProcess.killed) {
                gitProcess.kill('SIGTERM');
            }
        };

        const stdoutLineReader = createInterface({
            input: gitProcess.stdout,
            terminal: false,
        });

        stdoutLineReader.on('line', (currentLine: string) => {
            if (isTerminated) return;

            // Git porcelain starts blocks with a hash header metadata entry: commit-hash orig-line final-line [num-lines]
            const layoutHeaderMatch = currentLine.match(/^([a-f0-9]{40}) (\d+) (\d+)/);

            if (layoutHeaderMatch) {
                // Commit boundaries reached; write the previous fully parsed line block
                if (activeCommit && activeLineNumber > 0) {
                    calculatedBlames.push({
                        file: safeFilePath,
                        line: activeLineNumber,
                        author: activeAuthor,
                        email: activeEmail,
                        timestamp: activeTimestamp,
                        commit: activeCommit,
                        summary: activeSummary,
                    });

                    internalAuthorshipMap[activeAuthor] = (internalAuthorshipMap[activeAuthor] || 0) + 1;
                }

                activeCommit = layoutHeaderMatch[1];
                activeLineNumber = parseInt(layoutHeaderMatch[3], 10); // Use final-line number position
                return;
            }

            if (currentLine.startsWith('author ')) {
                activeAuthor = currentLine.substring(7).trim();
            } else if (currentLine.startsWith('author-mail ')) {
                // Strip out enclosing angle brackets (<email@domain.com>) if present
                activeEmail = currentLine.substring(12).replace(/[<>]/g, '').trim();
            } else if (currentLine.startsWith('author-time ')) {
                const unixEpochSeconds = parseInt(currentLine.substring(12).trim(), 10);
                activeTimestamp = new Date(unixEpochSeconds * 1000).toISOString();
            } else if (currentLine.startsWith('summary ')) {
                activeSummary = currentLine.substring(8).trim();
            }
        });

        gitProcess.on('error', (spawnError: Error) => {
            cleanUpAndExit();
            finalReject(new Error(`Failed to invoke shell execution target git binary: ${spawnError.message}`));
        });

        gitProcess.on('close', (terminationCode: number | null) => {
            if (isTerminated) return;
            cleanUpAndExit();

            if (terminationCode === 128) {
                return finalReject(new Error(`Security isolated operation fault: Directory context [${executionDirectory}] is not explicitly a git repository.`));
            }

            if (terminationCode !== 0) {
                return finalReject(new Error(`Git blame execution failed with unexpected operational crash status: ${terminationCode}`));
            }

            // Flush final tracking item remaining in buffer
            if (activeCommit && activeLineNumber > 0) {
                calculatedBlames.push({
                    file: safeFilePath,
                    line: activeLineNumber,
                    author: activeAuthor,
                    email: activeEmail,
                    timestamp: activeTimestamp,
                    commit: activeCommit,
                    summary: activeSummary,
                });
                internalAuthorshipMap[activeAuthor] = (internalAuthorshipMap[activeAuthor] || 0) + 1;
            }

            let baselineLastModified = '';
            let baselineLastAuthor = 'Unknown';

            if (calculatedBlames.length > 0) {
                // Compute chronological latest modification directly from captured lines instead of index inference
                const sortedTimestamps = [...calculatedBlames].sort((a, b) =>
                    new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
                );
                baselineLastModified = sortedTimestamps[0].timestamp;
                baselineLastAuthor = sortedTimestamps[0].author;
            }

            finalResolve({
                file: safeFilePath,
                totalLines: calculatedBlames.length,
                blames: Object.freeze(calculatedBlames),
                authorship: Object.freeze(internalAuthorshipMap),
                lastModified: baselineLastModified,
                lastAuthor: baselineLastAuthor,
            });
        });
    });
}

/**
 * Collects a structured change history for a target file over an isolated timeline window.
 */
export async function getRecentChanges(
    filePath: string,
    since: string = '1 week ago',
    repoPath?: string
): Promise<readonly BlameInfo[]> {
    const safeFilePath = checkAndNormalizePath(filePath);
    const executionDirectory = repoPath ? resolve(normalize(repoPath)) : process.cwd();

    // Structured array formatting prevents user context parameters from introducing argument injection attacks
    const logArguments = ['log', `--since=${since}`, '--format=%H|%an|%ae|%ad|%s', '--date=iso', '--', safeFilePath];

    return new Promise<readonly BlameInfo[]>((finalResolve) => {
        const gitLogProcess = spawn('git', logArguments, { cwd: executionDirectory });
        const accumulatedCommits: BlameInfo[] = [];

        const stdoutReader = createInterface({
            input: gitLogProcess.stdout,
            terminal: false,
        });

        stdoutReader.on('line', (line: string) => {
            const trimmedLine = line.trim();
            if (!trimmedLine) return;

            const structuredTokens = trimmedLine.split('|');
            if (structuredTokens.length >= 5) {
                const [commitHash, authorName, authorEmail, authorDate, ...summaryFragments] = structuredTokens;
                accumulatedCommits.push({
                    file: safeFilePath,
                    line: 0,
                    author: authorName.trim(),
                    email: authorEmail.replace(/[<>]/g, '').trim(),
                    timestamp: new Date(authorDate.trim()).toISOString(),
                    commit: commitHash.trim(),
                    summary: summaryFragments.join('|').trim(),
                });
            }
        });

        gitLogProcess.on('error', () => {
            finalResolve(Object.freeze([]));
        });

        gitLogProcess.on('close', (exitCode: number | null) => {
            if (exitCode !== 0) {
                finalResolve(Object.freeze([]));
            } else {
                finalResolve(Object.freeze(accumulatedCommits));
            }
        });
    });
}

export default {
    getFileBlame,
    getRecentChanges,
};