/**
 * @fileoverview Dependency Graph - Lightweight import/export tracking
 * Simple parsing for entry points and configuration relationships.
 * Not a full language server.
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import { join, extname, relative } from 'path';

export interface DependencyNode {
    readonly path: string;
    readonly imports: readonly string[];
    readonly exports: readonly string[];
    readonly isEntry: boolean;
}

export interface DependencyGraph {
    readonly nodes: ReadonlyMap<string, DependencyNode>;
    readonly entryPoints: readonly string[];
    readonly roots: readonly string[];
}

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.go', '.java']);

export class LightweightDependencyGraph {
    build(rootPath: string, configFiles: readonly string[]): DependencyGraph {
        const nodes = new Map<string, DependencyNode>();
        const entryPoints: string[] = [];
        const roots: string[] = [];

        // Find entry points from config
        entryPoints.push(...this.findEntryPoints(rootPath));
        roots.push(...entryPoints);

        // Scan top-level source files for imports/exports
        const sourceFiles = this.findSourceFiles(rootPath, 2); // max depth 2
        for (const filePath of sourceFiles) {
            const node = this.parseFile(rootPath, filePath);
            if (node) {
                nodes.set(relative(rootPath, filePath), node);
                if (node.isEntry) entryPoints.push(relative(rootPath, filePath));
            }
        }

        // Mark config relationships
        for (const configFile of configFiles) {
            const node = this.parseConfigRelationships(rootPath, configFile);
            if (node) nodes.set(configFile, node);
        }

        return { nodes, entryPoints, roots };
    }

    private findEntryPoints(rootPath: string): string[] {
        const entries: string[] = [];

        const pkgPath = join(rootPath, 'package.json');
        if (existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
                if (pkg.main) entries.push(pkg.main);
                if (pkg.module) entries.push(pkg.module);
                if (pkg.bin && typeof pkg.bin === 'string') entries.push(pkg.bin);
            } catch { /* ignore */ }
        }

        if (existsSync(join(rootPath, 'src/main.rs'))) entries.push('src/main.rs');
        if (existsSync(join(rootPath, 'src/lib.rs'))) entries.push('src/lib.rs');
        if (existsSync(join(rootPath, 'main.go'))) entries.push('main.go');
        if (existsSync(join(rootPath, 'app/main.py'))) entries.push('app/main.py');
        if (existsSync(join(rootPath, 'manage.py'))) entries.push('manage.py');

        return entries;
    }

    private findSourceFiles(rootPath: string, maxDepth: number): string[] {
        const files: string[] = [];
        this.walkDir(rootPath, rootPath, 0, maxDepth, files);
        return files;
    }

    private walkDir(basePath: string, currentPath: string, depth: number, maxDepth: number, files: string[]): void {
        if (depth > maxDepth) return;
        try {
            const entries = readdirSync(currentPath);
            for (const entry of entries) {
                if (entry.startsWith('.') || entry === 'node_modules' || entry === 'dist' || entry === 'build') continue;
                const fullPath = join(currentPath, entry);
                try {
                    const stat = statSync(fullPath);
                    if (stat.isDirectory()) {
                        this.walkDir(basePath, fullPath, depth + 1, maxDepth, files);
                    } else if (SOURCE_EXTENSIONS.has(extname(entry))) {
                        files.push(fullPath);
                    }
                } catch { /* ignore */ }
            }
        } catch { /* ignore */ }
    }

    private parseFile(rootPath: string, filePath: string): DependencyNode | null {
        try {
            const content = readFileSync(filePath, 'utf-8');
            const imports = this.extractImports(content, extname(filePath));
            const exports = this.extractExports(content, extname(filePath));
            const relPath = relative(rootPath, filePath);
            const isEntry = relPath === 'src/main.ts' || relPath === 'src/main.tsx' ||
                           relPath === 'src/index.ts' || relPath === 'src/index.tsx' ||
                           relPath === 'main.go' || relPath === 'src/main.rs' ||
                           relPath === 'manage.py' || relPath === 'app/main.py';

            return { path: relPath, imports, exports, isEntry };
        } catch {
            return null;
        }
    }

    private extractImports(content: string, ext: string): string[] {
        const imports: string[] = [];
        const importRegexes: RegExp[] = [];

        if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs') {
            importRegexes.push(
                /import\s+.*?\s+from\s+['"]([^'"]+)['"]/g,
                /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
                /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g
            );
        } else if (ext === '.py') {
            importRegexes.push(
                /from\s+(\S+)\s+import/g,
                /import\s+(\S+)/g
            );
        } else if (ext === '.rs') {
            importRegexes.push(/use\s+([^;]+);/g);
        } else if (ext === '.go') {
            importRegexes.push(/import\s+"([^"]+)"/g, /import\s+\(\s*([\s\S]*?)\)/g);
        }

        for (const regex of importRegexes) {
            let match;
            while ((match = regex.exec(content)) !== null) {
                if (match[1] && !match[1].startsWith('.') && !match[1].startsWith('/')) {
                    imports.push(match[1].trim());
                }
            }
        }

        return imports;
    }

    private extractExports(content: string, ext: string): string[] {
        const exports: string[] = [];
        if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx') {
            const exportRegex = /export\s+(?:default\s+)?(?:function|class|const|let|var|interface|type)\s+(\w+)/g;
            let match;
            while ((match = exportRegex.exec(content)) !== null) {
                exports.push(match[1]);
            }
        }
        return exports;
    }

    private parseConfigRelationships(rootPath: string, configFile: string): DependencyNode | null {
        const imports: string[] = [];
        const filePath = join(rootPath, configFile);

        try {
            if (configFile === 'tsconfig.json') {
                const content = readFileSync(filePath, 'utf-8');
                const tsconfig = JSON.parse(content);
                if (tsconfig.extends) imports.push(tsconfig.extends);
                if (tsconfig.references) {
                    for (const ref of tsconfig.references) {
                        if (ref.path) imports.push(ref.path);
                    }
                }
            } else if (configFile === 'package.json') {
                // package.json references other configs
                if (existsSync(join(rootPath, 'tsconfig.json'))) imports.push('tsconfig.json');
                if (existsSync(join(rootPath, '.eslintrc.js'))) imports.push('.eslintrc.js');
                if (existsSync(join(rootPath, 'vitest.config.ts'))) imports.push('vitest.config.ts');
            }
        } catch { /* ignore */ }

        return {
            path: configFile,
            imports,
            exports: [],
            isEntry: false,
        };
    }
}
