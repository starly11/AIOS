/**
 * @fileoverview Workspace Snapshot - Lightweight project state representation
 * Captures essential workspace metadata without reading source files.
 */

export type ProjectLanguage =
    | 'node' | 'python' | 'rust' | 'go' | 'java' | 'csharp' | 'cpp'
    | 'php' | 'ruby' | 'typescript' | 'unknown';

export type Framework =
    | 'nextjs' | 'react' | 'vue' | 'angular' | 'express' | 'nestjs'
    | 'django' | 'flask' | 'fastapi' | 'spring' | 'laravel'
    | 'electron' | 'tauri' | 'unknown';

export type BuildSystem = 'npm' | 'yarn' | 'pnpm' | 'cargo' | 'go' | 'maven' | 'gradle' | 'dotnet' | 'make' | 'unknown';

export interface GitInfo {
    readonly HEAD: string | null;
    readonly branch: string | null;
    readonly isDirty: boolean;
    readonly lastCommit: string | null;
    readonly lastCommitDate: string | null;
}

export interface DirectoryInfo {
    readonly name: string;
    readonly path: string;
    readonly fileCount: number;
}

export interface ConfigFile {
    readonly name: string;
    readonly path: string;
    readonly size: number;
}

export interface EntryPoints {
    readonly main: string | null;
    readonly scripts: readonly string[];
    readonly commands: readonly string[];
}

export interface WorkspaceSnapshot {
    readonly workspaceId: string;
    readonly rootPath: string;
    readonly topLevelDirectories: readonly DirectoryInfo[];
    readonly configFiles: readonly ConfigFile[];
    readonly language: ProjectLanguage;
    readonly framework: Framework;
    readonly buildSystem: BuildSystem;
    readonly packageManager: string | null;
    readonly gitInfo: GitInfo;
    readonly lockFiles: readonly string[];
    readonly environmentFiles: readonly string[];
    readonly dockerFiles: readonly string[];
    readonly readme: string | null;
    readonly entryPoints: EntryPoints;
    readonly tsconfigExists: boolean;
    readonly eslintExists: boolean;
    readonly prettierExists: boolean;
    readonly createdAt: string;
    readonly lastIndexed: string;
}
