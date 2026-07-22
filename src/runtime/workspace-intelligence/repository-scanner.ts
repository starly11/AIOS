/**
 * @fileoverview Repository Scanner - Fast workspace filesystem scanner
 * Collects configuration files and top-level structure. Never recursively reads source.
 */

import { readdirSync, statSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type {
    WorkspaceSnapshot,
    DirectoryInfo,
    ConfigFile,
    GitInfo,
    EntryPoints,
} from './workspace-snapshot.js';
import { ProjectDetector } from './project-detector.js';

const CONFIG_FILE_NAMES = [
    'package.json', 'Cargo.toml', 'go.mod', 'requirements.txt', 'setup.py',
    'pyproject.toml', 'composer.json', 'pom.xml', 'build.gradle', 'build.gradle.kts',
    'tsconfig.json', 'tsconfig.*.json',
    'vite.config.*', 'next.config.*', 'webpack.config.*',
    'docker-compose.*', 'Dockerfile', '.dockerignore',
    'README*', 'readme*',
    '.env.example', '.env.local',
    '.eslintrc*', 'eslint.config.*',
    '.prettierrc*', 'prettier.config.*',
    'jest.config.*', 'vitest.config.*', 'pytest.ini', 'conftest.py',
    'Makefile', 'CMakeLists.txt',
    '.gitignore', '.npmignore',
    'knip.json', 'biome.json',
];

const IGNORE_DIRS = new Set([
    '.git', 'node_modules', 'dist', 'build', '.cache', 'coverage',
    'vendor', 'target', 'out', 'tmp', '.next', '.nuxt', 'venv',
    '__pycache__', '.pytest_cache', '.tox', 'dist',
]);

export class RepositoryScanner {
    private readonly detector = new ProjectDetector();

    scan(rootPath: string, workspaceId: string): WorkspaceSnapshot {
        const topLevelDirectories = this.scanTopLevelDirectories(rootPath);
        const configFiles = this.scanConfigFiles(rootPath);
        const gitInfo = this.scanGitInfo(rootPath);
        const { lockFiles, environmentFiles, dockerFiles } = this.scanSpecialFiles(rootPath);
        const readme = this.findReadme(rootPath);
        const entryPoints = this.findEntryPoints(rootPath);
        const detection = this.detector.detect(rootPath);

        const now = new Date().toISOString();

        return {
            workspaceId,
            rootPath,
            topLevelDirectories,
            configFiles,
            language: detection.language,
            framework: detection.framework,
            buildSystem: detection.buildSystem,
            packageManager: detection.packageManager,
            gitInfo,
            lockFiles,
            environmentFiles,
            dockerFiles,
            readme,
            entryPoints,
            tsconfigExists: existsSync(join(rootPath, 'tsconfig.json')),
            eslintExists: this.hasFileMatching(rootPath, ['.eslintrc', 'eslint.config.']),
            prettierExists: this.hasFileMatching(rootPath, ['.prettierrc', 'prettier.config.']),
            createdAt: now,
            lastIndexed: now,
        };
    }

    private scanTopLevelDirectories(rootPath: string): DirectoryInfo[] {
        try {
            const entries = readdirSync(rootPath, { withFileTypes: true });
            return entries
                .filter(e => e.isDirectory() && !IGNORE_DIRS.has(e.name) && !e.name.startsWith('.'))
                .map(e => {
                    const dirPath = join(rootPath, e.name);
                    const fileCount = this.countFilesShallow(dirPath);
                    return { name: e.name, path: e.name, fileCount };
                });
        } catch {
            return [];
        }
    }

    private scanConfigFiles(rootPath: string): ConfigFile[] {
        const results: ConfigFile[] = [];
        for (const pattern of CONFIG_FILE_NAMES) {
            if (pattern.includes('*')) {
                this.findMatchingFiles(rootPath, pattern, results);
            } else {
                const filePath = join(rootPath, pattern);
                if (existsSync(filePath)) {
                    try {
                        const stat = statSync(filePath);
                        results.push({ name: pattern, path: pattern, size: stat.size });
                    } catch { /* ignore */ }
                }
            }
        }
        return results;
    }

    private findMatchingFiles(dir: string, pattern: string, results: ConfigFile[]): void {
        try {
            const prefix = pattern.split('*')[0];
            const suffix = pattern.split('*').pop() || '';
            const entries = readdirSync(dir);
            for (const entry of entries) {
                if (entry.startsWith(prefix) && entry.endsWith(suffix) && !IGNORE_DIRS.has(entry)) {
                    const filePath = join(dir, entry);
                    try {
                        const stat = statSync(filePath);
                        if (stat.isFile()) {
                            results.push({ name: entry, path: entry, size: stat.size });
                        }
                    } catch { /* ignore */ }
                }
            }
        } catch { /* ignore */ }
    }

    private scanGitInfo(rootPath: string): GitInfo {
        const defaultInfo: GitInfo = {
            HEAD: null,
            branch: null,
            isDirty: false,
            lastCommit: null,
            lastCommitDate: null,
        };

        if (!existsSync(join(rootPath, '.git'))) return defaultInfo;

        try {
            const { execSync } = require('child_process');
            const head = execSync('git rev-parse --short HEAD', { cwd: rootPath, encoding: 'utf-8' }).trim();
            const branch = execSync('git branch --show-current', { cwd: rootPath, encoding: 'utf-8' }).trim();
            const status = execSync('git status --porcelain', { cwd: rootPath, encoding: 'utf-8' }).trim();
            const lastCommitDate = execSync('git log -1 --format=%cI', { cwd: rootPath, encoding: 'utf-8' }).trim();

            return {
                HEAD: head,
                branch: branch || null,
                isDirty: status.length > 0,
                lastCommit: head,
                lastCommitDate: lastCommitDate || null,
            };
        } catch {
            return defaultInfo;
        }
    }

    private scanSpecialFiles(rootPath: string): { lockFiles: string[]; environmentFiles: string[]; dockerFiles: string[] } {
        const lockFiles: string[] = [];
        const environmentFiles: string[] = [];
        const dockerFiles: string[] = [];

        const lockPatterns = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'go.sum', 'poetry.lock', 'composer.lock', 'Gemfile.lock', 'Pipfile.lock'];
        const envPatterns = ['.env', '.env.example', '.env.local', '.env.development', '.env.production'];
        const dockerPatterns = ['docker-compose.yml', 'docker-compose.yaml', 'docker-compose.*.yml', 'Dockerfile', 'Dockerfile.*', '.dockerignore'];

        for (const f of lockPatterns) {
            if (existsSync(join(rootPath, f))) lockFiles.push(f);
        }
        for (const f of envPatterns) {
            if (existsSync(join(rootPath, f))) environmentFiles.push(f);
        }
        for (const pattern of dockerPatterns) {
            if (pattern.includes('*')) {
                this.findMatchingFiles(rootPath, pattern, dockerFiles as any);
            } else if (existsSync(join(rootPath, pattern))) {
                dockerFiles.push(pattern);
            }
        }

        return { lockFiles, environmentFiles, dockerFiles };
    }

    private findReadme(rootPath: string): string | null {
        const candidates = ['README.md', 'README.rst', 'README.txt', 'README', 'readme.md', 'readme'];
        for (const c of candidates) {
            const p = join(rootPath, c);
            if (existsSync(p)) return c;
        }
        return null;
    }

    private findEntryPoints(rootPath: string): EntryPoints {
        let main: string | null = null;
        const scripts: string[] = [];
        const commands: string[] = [];

        const pkgPath = join(rootPath, 'package.json');
        if (existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
                main = pkg.main || pkg.module || pkg.bin || null;
                if (pkg.scripts) {
                    scripts.push(...Object.keys(pkg.scripts));
                }
            } catch { /* ignore */ }
        }

        const cargoPath = join(rootPath, 'Cargo.toml');
        if (existsSync(cargoPath)) {
            try {
                const content = readFileSync(cargoPath, 'utf-8');
                const mainMatch = content.match(/name\s*=\s*"([^"]+)"/);
                if (mainMatch) main = `src/main.rs`;
                commands.push('cargo build', 'cargo run', 'cargo test');
            } catch { /* ignore */ }
        }

        const goModPath = join(rootPath, 'go.mod');
        if (existsSync(goModPath)) {
            main = 'main.go';
            commands.push('go run .', 'go build', 'go test');
        }

        return { main, scripts, commands };
    }

    private countFilesShallow(dirPath: string): number {
        try {
            return readdirSync(dirPath).filter(f => {
                try {
                    return statSync(join(dirPath, f)).isFile();
                } catch {
                    return false;
                }
            }).length;
        } catch {
            return 0;
        }
    }

    private hasFileMatching(rootPath: string, prefixes: string[]): boolean {
        try {
            const files = readdirSync(rootPath);
            return files.some(f => prefixes.some(p => f.startsWith(p)));
        } catch {
            return false;
        }
    }
}
