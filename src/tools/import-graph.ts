/**
 * @fileoverview AIOS Import Graph & Deep Dependency Analyzer Engine
 * High-performance AST-style scanner optimizing cross-module link building.
 * Implements strict cyclic graph loop detection, incremental memoization, and safe path traversal resolution.
 * @version 1.0.0
 */

import { readFileSync, existsSync, statSync } from 'fs';
import { join, extname, dirname, resolve, normalize } from 'path';
import { glob } from 'glob';

// ============================================================================
// Immutable Explicit Subsystem Typing Specifications
// ============================================================================

export type SupportedLanguageExtension = 'js' | 'ts' | 'jsx' | 'tsx' | 'vue' | 'py' | 'go';

export interface ImportEdge {
    readonly source: string;
    readonly target: string;
    readonly targetPath: string;
    readonly type: 'default' | 'named' | 'wildcard' | 'relative' | 'absolute';
    readonly specifiers: readonly string[];
}

export interface ImportNode {
    readonly file: string;
    readonly imports: readonly ImportEdge[];
    readonly exported: readonly string[];
    readonly type: SupportedLanguageExtension;
    readonly lastModifiedMs: number;
}

export interface ImportGraph {
    readonly nodes: ReadonlyMap<string, ImportNode>;
    readonly edges: readonly ImportEdge[];
    readonly entryPoint?: string;
}

export interface DependencyMetrics {
    readonly totalModules: number;
    readonly totalLinks: number;
    readonly cyclicPaths: readonly (readonly string[])[];
    readonly deepIsolationClusters: readonly string[];
}

// Internal Incremental State Compilation Cache
const graphNodeCompilationCache = new Map<string, ImportNode>();

/**
 * Maps standard platform suffixes cleanly to system-tracked runtime language domains.
 */
export function detectFileType(filePath: string): SupportedLanguageExtension {
    const ext = extname(filePath).toLowerCase();
    const mapping: Record<string, SupportedLanguageExtension> = {
        '.js': 'js',
        '.jsx': 'jsx',
        '.ts': 'ts',
        '.tsx': 'tsx',
        '.vue': 'vue',
        '.py': 'py',
        '.go': 'go',
    };
    return mapping[ext] || 'js';
}

/**
 * Safely normalizes cross-platform paths to prevent double separator leaks or escape variants.
 */
function normalizeSystemPath(targetPath: string): string {
    return resolve(normalize(targetPath)).replace(/\\/g, '/');
}

/**
 * Resolves implicit relative paths or module configurations cleanly inside file buffers.
 */
function createImportEdge(importPath: string, sourceFile: string): ImportEdge {
    const isRelative = importPath.startsWith('.') || importPath.startsWith('..');
    const sourceNormalized = normalizeSystemPath(sourceFile);
    let resolvedTargetPath = importPath;

    if (isRelative) {
        const parentDirectory = dirname(sourceNormalized);
        resolvedTargetPath = normalizeSystemPath(join(parentDirectory, importPath));

        if (existsSync(resolvedTargetPath)) {
            try {
                const pathStat = statSync(resolvedTargetPath);
                if (pathStat.isDirectory()) {
                    const indexFallbacks = ['index.ts', 'index.js', 'index.tsx', 'index.jsx'];
                    for (const fallback of indexFallbacks) {
                        const checkPath = normalizeSystemPath(join(resolvedTargetPath, fallback));
                        if (existsSync(checkPath)) {
                            resolvedTargetPath = checkPath;
                            break;
                        }
                    }
                }
            } catch {
                // Fallback gracefully to basic path assignment if stat layer throws
            }
        } else {
            // Check common implicit extensions if exact string match is missing
            const extensionFallbacks = ['.ts', '.js', '.tsx', '.jsx', '.vue'];
            for (const ext of extensionFallbacks) {
                const testPath = `${resolvedTargetPath}${ext}`;
                if (existsSync(testPath)) {
                    resolvedTargetPath = testPath;
                    break;
                }
            }
        }
    }

    return {
        source: sourceNormalized,
        target: importPath,
        targetPath: resolvedTargetPath,
        type: isRelative ? 'relative' : 'absolute',
        specifiers: Object.freeze([]),
    };
}

/**
 * High-performance string parser separating references without full heavy runtime parsing trees.
 */
function parseImports(content: string, filePath: string): readonly ImportEdge[] {
    const type = detectFileType(filePath);
    const detectedEdges: ImportEdge[] = [];

    if (['js', 'jsx', 'ts', 'tsx', 'vue'].includes(type)) {
        const importRegex = /import\s+(?:(?:{[^}]*}|\*\s+as\s+\w+|\w+)\s+from\s+)?['"]([^'"]+)['"]/g;
        const requireRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
        const dynamicImportRegex = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

        let match: RegExpExecArray | null;
        while ((match = importRegex.exec(content)) !== null) {
            if (match[1]) detectedEdges.push(createImportEdge(match[1], filePath));
        }
        while ((match = requireRegex.exec(content)) !== null) {
            if (match[1]) detectedEdges.push(createImportEdge(match[1], filePath));
        }
        while ((match = dynamicImportRegex.exec(content)) !== null) {
            if (match[1]) detectedEdges.push(createImportEdge(match[1], filePath));
        }
    } else if (type === 'py') {
        const pyImportRegex = /(?:from\s+([^\s]+)\s+import\s+([^\n]+)|import\s+([^\s]+))/g;
        let match: RegExpExecArray | null;
        while ((match = pyImportRegex.exec(content)) !== null) {
            if (match[1]) {
                const tokens = match[2] ? match[2].split(',').map(s => s.trim()) : [];
                detectedEdges.push({
                    source: normalizeSystemPath(filePath),
                    target: match[1],
                    targetPath: match[1],
                    type: 'named',
                    specifiers: Object.freeze(tokens),
                });
            } else if (match[3]) {
                detectedEdges.push({
                    source: normalizeSystemPath(filePath),
                    target: match[3],
                    targetPath: match[3],
                    type: 'default',
                    specifiers: Object.freeze([]),
                });
            }
        }
    } else if (type === 'go') {
        const goBlockRegex = /import\s*\(([^)]+)\)/gs;
        const goSingleRegex = /import\s+['"]([^'"]+)['"]/g;

        let match: RegExpExecArray | null = goBlockRegex.exec(content);
        if (match) {
            const lines = match[1].split('\n');
            for (const line of lines) {
                const cleanLine = line.trim();
                if (cleanLine && !cleanLine.startsWith('//')) {
                    const innerPath = cleanLine.match(/['"]([^'"]+)['"]/);
                    if (innerPath?.[1]) {
                        detectedEdges.push({
                            source: normalizeSystemPath(filePath),
                            target: innerPath[1],
                            targetPath: innerPath[1],
                            type: 'absolute',
                            specifiers: Object.freeze([]),
                        });
                    }
                }
            }
        }

        // Reset loop regex position to perform direct single line matches cleanly
        goSingleRegex.lastIndex = 0;
        while ((match = goSingleRegex.exec(content)) !== null) {
            if (match[1]) {
                detectedEdges.push({
                    source: normalizeSystemPath(filePath),
                    target: match[1],
                    targetPath: match[1],
                    type: 'absolute',
                    specifiers: Object.freeze([]),
                });
            }
        }
    }

    return Object.freeze(detectedEdges);
}

/**
 * Processes, builds, and maintains a highly complete architectural mapping matrix across project file structures.
 * Implements strict incremental invalidation layers via modification epoch timestamps.
 */
export async function buildImportGraph(rootDir: string, entryPoint?: string): Promise<ImportGraph> {
    const mutableNodes = new Map<string, ImportNode>();
    const aggregatedEdges: ImportEdge[] = [];
    const normalizedRoot = normalizeSystemPath(rootDir);

    const scanPattern = '**/*.{js,jsx,ts,tsx,vue,py,go}';
    const matchingFiles = await glob(scanPattern, {
        cwd: normalizedRoot,
        ignore: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/coverage/**'],
        absolute: true,
    });

    for (const file of matchingFiles) {
        const safeFile = normalizeSystemPath(file);
        if (!existsSync(safeFile)) continue;

        try {
            const systemStat = statSync(safeFile);
            const modificationTime = systemStat.mtimeMs;

            const cachedRecord = graphNodeCompilationCache.get(safeFile);
            if (cachedRecord && cachedRecord.lastModifiedMs === modificationTime) {
                mutableNodes.set(safeFile, cachedRecord);
                cachedRecord.imports.forEach(edge => aggregatedEdges.push(edge));
                continue;
            }

            const fileContents = readFileSync(safeFile, 'utf-8');
            const compiledImports = parseImports(fileContents, safeFile);
            const languageExtension = detectFileType(safeFile);

            const exportedTokens: string[] = [];
            const jsExportRegex = /export\s+(?:default\s+)?(?:class|function|const|let|var|type|interface)\s+(\w+)/g;

            let exportMatch: RegExpExecArray | null;
            while ((exportMatch = jsExportRegex.exec(fileContents)) !== null) {
                if (exportMatch[1]) exportedTokens.push(exportMatch[1]);
            }

            const freshlyCompiledNode: ImportNode = {
                file: safeFile,
                imports: compiledImports,
                exported: Object.freeze(exportedTokens),
                type: languageExtension,
                lastModifiedMs: modificationTime,
            };

            graphNodeCompilationCache.set(safeFile, freshlyCompiledNode);
            mutableNodes.set(safeFile, freshlyCompiledNode);
            compiledImports.forEach(edge => aggregatedEdges.push(edge));

        } catch (parseError) {
            console.warn(`[Graph Parsing Isolation Alert] Extraction crash on target [${safeFile}]:`, parseError);
        }
    }

    return {
        nodes: Object.freeze(mutableNodes),
        edges: Object.freeze(aggregatedEdges),
        entryPoint: entryPoint ? normalizeSystemPath(entryPoint) : undefined,
    };
}

/**
 * Searches and evaluates downstream dependants referencing a designated operational module file target.
 */
export function findDependents(graph: ImportGraph, targetFile: string): readonly string[] {
    const aggregatedDependents = new Set<string>();
    const verifiedTarget = normalizeSystemPath(targetFile);

    for (const edge of graph.edges) {
        if (edge.targetPath === verifiedTarget || edge.target === verifiedTarget) {
            aggregatedDependents.add(edge.source);
        }
    }

    return Object.freeze(Array.from(aggregatedDependents));
}

/**
 * Recursively analyzes full up-stream dependencies using a bounded BFS execution queue pattern.
 */
export function findDependencies(graph: ImportGraph, sourceFile: string, maxDepth: number = 3): readonly string[] {
    const visitedNodes = new Set<string>();
    const collectedDependencies: string[] = [];
    const normalizedSource = normalizeSystemPath(sourceFile);

    const executionQueue: { readonly file: string; readonly depth: number }[] = [{ file: normalizedSource, depth: 0 }];

    while (executionQueue.length > 0) {
        const currentFrame = executionQueue.shift();
        if (!currentFrame) continue;

        const { file, depth } = currentFrame;
        if (depth > maxDepth || visitedNodes.has(file)) continue;

        visitedNodes.add(file);
        const nodeDefinition = graph.nodes.get(file);
        if (!nodeDefinition) continue;

        for (const edge of nodeDefinition.imports) {
            const destinationFile = edge.targetPath;
            if (!visitedNodes.has(destinationFile) && !collectedDependencies.includes(destinationFile)) {
                collectedDependencies.push(destinationFile);
                if (depth + 1 < maxDepth) {
                    executionQueue.push({ file: destinationFile, depth: depth + 1 });
                }
            }
        }
    }

    return Object.freeze(collectedDependencies);
}

/**
 * Performs topological tracing to expose cross-module recursive cycle dependencies.
 * Critical loop-breaker baseline mechanism ensuring task scheduling safety.
 */
export function detectGraphCycles(graph: ImportGraph): readonly (readonly string[])[] {
    const discoveredCycles: string[][] = [];
    const visitedNodes = new Set<string>();
    const trackingStack = new Set<string>();

    function traverseDfs(currentFile: string, localPath: string[]) {
        visitedNodes.add(currentFile);
        trackingStack.add(currentFile);
        localPath.push(currentFile);

        const matchNode = graph.nodes.get(currentFile);
        if (matchNode) {
            for (const edge of matchNode.imports) {
                const nextNodeTarget = edge.targetPath;
                if (trackingStack.has(nextNodeTarget)) {
                    const conflictStartIndex = localPath.indexOf(nextNodeTarget);
                    if (conflictStartIndex !== -1) {
                        discoveredCycles.push(localPath.slice(conflictStartIndex));
                    }
                } else if (!visitedNodes.has(nextNodeTarget)) {
                    traverseDfs(nextNodeTarget, [...localPath]);
                }
            }
        }

        trackingStack.delete(currentFile);
    }

    for (const fileKey of graph.nodes.keys()) {
        if (!visitedNodes.has(fileKey)) {
            traverseDfs(fileKey, []);
        }
    }

    return Object.freeze(discoveredCycles.map(c => Object.freeze(c)));
}

export default {
    buildImportGraph,
    findDependents,
    findDependencies,
    detectGraphCycles,
    detectFileType,
};