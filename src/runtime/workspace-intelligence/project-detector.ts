/**
 * @fileoverview Project Detector - Deterministic language and framework detection
 * Uses file presence and content heuristics. No AI required.
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import type { ProjectLanguage, Framework, BuildSystem } from './workspace-snapshot.js';

export interface DetectionResult {
    readonly language: ProjectLanguage;
    readonly framework: Framework;
    readonly buildSystem: BuildSystem;
    readonly packageManager: string | null;
    readonly confidence: number;
}

const LANGUAGE_MARKERS: ReadonlyArray<[ProjectLanguage, readonly string[]]> = [
    ['node', ['package.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']],
    ['typescript', ['tsconfig.json']],
    ['python', ['requirements.txt', 'setup.py', 'pyproject.toml', 'Pipfile', 'poetry.lock']],
    ['rust', ['Cargo.toml', 'Cargo.lock']],
    ['go', ['go.mod', 'go.sum']],
    ['java', ['pom.xml', 'build.gradle', 'build.gradle.kts']],
    ['csharp', ['*.csproj', '*.sln', 'global.json']],
    ['cpp', ['CMakeLists.txt', 'Makefile', '*.cpp', '*.hpp']],
    ['php', ['composer.json', 'composer.lock']],
    ['ruby', ['Gemfile', 'Gemfile.lock', '*.gemspec']],
];

const FRAMEWORK_MARKERS: ReadonlyArray<[Framework, readonly string[]]> = [
    ['nextjs', ['next.config.js', 'next.config.mjs', 'next.config.ts']],
    ['react', ['react', 'jsx', 'tsx']],
    ['vue', ['vue.config.js', 'vue.config.ts', 'nuxt.config.js', 'nuxt.config.ts']],
    ['angular', ['angular.json', '.angular-cli.json']],
    ['express', ['express']],
    ['nestjs', ['nest-cli.json', '@nestjs']],
    ['django', ['manage.py', 'settings.py', 'django']],
    ['flask', ['flask', 'Flask']],
    ['fastapi', ['fastapi', 'FastAPI']],
    ['spring', ['spring', '@SpringBootApplication']],
    ['laravel', ['artisan', 'laravel']],
    ['electron', ['electron', 'electron-builder.json']],
    ['tauri', ['tauri.conf.json', 'src-tauri']],
];

const BUILD_SYSTEM_MARKERS: ReadonlyArray<[BuildSystem, readonly string[]]> = [
    ['npm', ['package-lock.json']],
    ['yarn', ['yarn.lock']],
    ['pnpm', ['pnpm-lock.yaml']],
    ['cargo', ['Cargo.toml']],
    ['go', ['go.mod']],
    ['maven', ['pom.xml']],
    ['gradle', ['build.gradle', 'build.gradle.kts']],
    ['dotnet', ['*.csproj', '*.sln']],
];

export class ProjectDetector {
    detect(rootPath: string): DetectionResult {
        const language = this.detectLanguage(rootPath);
        const framework = this.detectFramework(rootPath);
        const buildSystem = this.detectBuildSystem(rootPath);
        const packageManager = this.detectPackageManager(rootPath);

        return {
            language,
            framework,
            buildSystem,
            packageManager,
            confidence: this.calculateConfidence(language, framework, buildSystem),
        };
    }

    private detectLanguage(rootPath: string): ProjectLanguage {
        for (const [lang, markers] of LANGUAGE_MARKERS) {
            if (this.hasAnyMarker(rootPath, markers)) {
                return lang;
            }
        }
        return 'unknown';
    }

    private detectFramework(rootPath: string): Framework {
        // Check config files first (high confidence)
        for (const [fw, markers] of FRAMEWORK_MARKERS) {
            const configMarkers = markers.filter(m => m.includes('.') || m.includes('/'));
            if (configMarkers.length > 0 && this.hasAnyMarker(rootPath, configMarkers)) {
                return fw;
            }
        }

        // Check package.json dependencies (medium confidence)
        const pkgPath = join(rootPath, 'package.json');
        if (existsSync(pkgPath)) {
            try {
                const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'));
                const allDeps = {
                    ...pkg.dependencies,
                    ...pkg.devDependencies,
                    ...pkg.peerDependencies,
                };
                const depNames = Object.keys(allDeps);

                for (const [fw, markers] of FRAMEWORK_MARKERS) {
                    const nameMarkers = markers.filter(m => !m.includes('.') && !m.includes('/'));
                    if (nameMarkers.some(m => depNames.some(d => d.includes(m)))) {
                        return fw;
                    }
                }
            } catch { /* ignore parse errors */ }
        }

        return 'unknown';
    }

    private detectBuildSystem(rootPath: string): BuildSystem {
        for (const [sys, markers] of BUILD_SYSTEM_MARKERS) {
            if (this.hasAnyMarker(rootPath, markers)) {
                return sys;
            }
        }
        return 'unknown';
    }

    private detectPackageManager(rootPath: string): string | null {
        if (existsSync(join(rootPath, 'pnpm-lock.yaml'))) return 'pnpm';
        if (existsSync(join(rootPath, 'yarn.lock'))) return 'yarn';
        if (existsSync(join(rootPath, 'package-lock.json'))) return 'npm';
        if (existsSync(join(rootPath, 'Cargo.lock'))) return 'cargo';
        if (existsSync(join(rootPath, 'go.sum'))) return 'go';
        if (existsSync(join(rootPath, 'poetry.lock'))) return 'poetry';
        if (existsSync(join(rootPath, 'Pipfile.lock'))) return 'pipenv';
        if (existsSync(join(rootPath, 'composer.lock'))) return 'composer';
        if (existsSync(join(rootPath, 'Gemfile.lock'))) return 'bundler';
        return null;
    }

    private hasAnyMarker(rootPath: string, markers: readonly string[]): boolean {
        for (const marker of markers) {
            if (marker.includes('*')) {
                // Simple glob: check if any file matches pattern
                try {
                    const { readdirSync } = require('fs');
                    const files = readdirSync(rootPath);
                    const pattern = marker.replace(/\*/g, '');
                    if (files.some((f: string) => f.endsWith(pattern))) return true;
                } catch { /* ignore */ }
            } else if (existsSync(join(rootPath, marker))) {
                return true;
            }
        }
        return false;
    }

    private calculateConfidence(language: ProjectLanguage, framework: Framework, buildSystem: BuildSystem): number {
        let score = 0;
        if (language !== 'unknown') score += 40;
        if (framework !== 'unknown') score += 30;
        if (buildSystem !== 'unknown') score += 20;
        if (score > 0) score += 10; // base confidence
        return Math.min(score, 100);
    }
}
