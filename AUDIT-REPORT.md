# AIOS Runtime Audit Report v1

---

## 1. Executive Summary

AIOS is a Chrome Extension (MV3) paired with a local Node.js runtime that attempts to turn web-based AI assistants (ChatGPT, Claude, Gemini) into local agents with filesystem and code intelligence access. The system has a comprehensive architecture: a task engine orchestrates a planner/worker pipeline, a tool engine executes local tools (grep, git blame, semantic search, filesystem read), SQLite persists state, and a WebSocket transport bridges the extension to the runtime.

The project can currently: start a Node.js runtime that opens a WebSocket server on port 9876; load a Chrome extension that detects AI provider tabs; send a text prompt directly to an open AI tab via DOM manipulation; and read responses back (with reliability varying by provider). The popup UI renders a dark-themed control panel that shows connection status, workspace, tabs, and a prompt input.

The project cannot currently: complete a full planner→tools→worker pipeline end-to-end; automatically inject tool results back into the AI conversation; recover tasks after a crash; execute any planner decision that results in `needs_tools` because the tool results are never routed back into the planner's next iteration through the browser (the planner sends prompts to the AI tab via adapters, but tool outputs need to be fed back into the next prompt and the loop has no mechanism to do this through the browser adapter path); run any tests (zero test files exist); or demonstrate multi-tab orchestration where planner and worker use different AI provider tabs.

Overall implementation percentage is approximately **25-30%** of the described vision. The type system, storage layer, and extension plumbing are substantially built. The critical integration loop (planner→tools→planner→worker→response) does not complete a single full cycle in practice because the runtime's planner/worker call adapter methods that talk to a server-side adapter instance, not to the browser extension's content script. The adapters in the runtime have no browser to manipulate.

The biggest technical risk is the adapter bifurcation: the runtime instantiates adapter classes in Node.js, but those adapters call `document.querySelector` which does not exist in Node.js. The planner and worker send prompts via `adapter.sendPrompt()`, which in the runtime context does nothing useful. The extension's content script has its own adapter instances that actually manipulate the DOM, but the runtime never communicates with those adapter instances for prompt/response flow. The "direct" flows in the background script bypass the runtime entirely, which works, but the full pipeline does not.

---

## 2. Repository Overview

### Folder Structure

```
/home/starly/Work/AIOS/
├── src/
│   ├── adapters/          # Browser adapter classes (DOM manipulation)
│   │   ├── base/          # BaseAdapter abstract class
│   │   ├── chatgpt/       # ChatGPT DOM strategies
│   │   ├── claude/        # Claude DOM strategies
│   │   └── gemini/        # Gemini DOM strategies
│   ├── extension/         # Chrome Extension (MV3)
│   │   ├── background/    # Service worker
│   │   ├── content/       # Content script
│   │   ├── popup/         # Popup UI
│   │   ├── icons/         # Extension icons
│   │   └── manifest.json
│   ├── runtime/           # Node.js runtime server
│   │   ├── index.ts       # Entry point
│   │   ├── runtime.ts     # Core runtime class
│   │   ├── task-engine/   # Task orchestration
│   │   ├── planner/       # LLM planning loop
│   │   ├── worker/        # LLM worker execution
│   │   ├── tool-engine/   # Tool execution sandbox
│   │   ├── session-manager/ # Session allocation
│   │   ├── recovery/      # Recovery manager
│   │   ├── health/        # Health checker
│   │   ├── provider-registry/ # Provider registry
│   │   ├── state/         # State persistence
│   │   ├── storage/       # SQLite storage
│   │   └── transport/     # WebSocket server
│   ├── shared/            # Shared types and contracts
│   │   ├── types.ts       # 790 lines of type definitions
│   │   └── contracts.ts   # Zod validation schemas
│   └── tools/             # Local tool implementations
│       ├── git-blame.ts   # Git blame extraction
│       ├── grep.ts        # Grep search
│       ├── import-graph.ts # Import analysis
│       └── semantic-find.ts # Semantic search
├── data/                  # SQLite database (gitignored)
├── dist/                  # Build output
└── package.json
```

### Main Modules

| Module | Source Lines | Purpose |
|--------|-------------|---------|
| Shared types | 790 | All TypeScript interfaces, branded types, message protocol |
| Shared contracts | 385 | Zod validation schemas |
| Base adapter | 331 | Abstract DOM strategy framework |
| ChatGPT adapter | 475 | ChatGPT-specific DOM manipulation |
| Claude adapter | 432 | Claude-specific DOM manipulation |
| Gemini adapter | 373 | Gemini-specific DOM manipulation |
| Runtime core | 512 | Workspace, tab, permission management |
| Task engine | 647 | Task lifecycle orchestration |
| Planner | 280 | LLM planning loop |
| Worker | 191 | LLM worker execution |
| Tool engine | 388 | Tool registration and execution |
| Session manager | 368 | Session allocation and health |
| Recovery manager | 367 | Crash recovery |
| Health checker | 396 | System health monitoring |
| Provider registry | 402 | Provider management and selection |
| State persister | 270 | Snapshot and delta persistence |
| SQLite storage | 755 | Database operations |
| WebSocket transport | 203 | WebSocket server |
| Background script | 402 | Extension relay layer |
| Content script | 201 | DOM adapter bridge |
| Popup | 352 | UI controller |
| Tools (4 files) | 1140 | grep, git-blame, import-graph, semantic-find |

### Build System

- Two TypeScript compilation targets: `src/runtime/tsconfig.json` → `dist/runtime/`, `src/extension/tsconfig.json` → `dist/extension/`
- Extension build uses esbuild to bundle the content script into a single IIFE file
- `npm run build` chains: clean → build:runtime → build:extension
- Entry point: `dist/runtime/index.js` (run with `npm start` or `npm run dev` via tsx watch)

### Runtime Architecture

```
Node.js Process (npm start)
├── Runtime (runtime.ts)
│   ├── WebSocketTransport (port 9876)
│   ├── SQLiteStorage (data/aios.db)
│   ├── TaskEngine
│   │   ├── Planner (sends prompts to AI tabs via adapters)
│   │   ├── Worker (sends prompts to AI tabs via adapters)
│   │   └── ToolEngine (grep, git, filesystem, semantic search)
│   ├── SessionManager
│   ├── RecoveryManager
│   ├── HealthChecker
│   ├── ProviderRegistry
│   └── StatePersister
```

### Browser Extension Architecture

```
Chrome Extension (MV3)
├── background.js (service worker)
│   ├── WebSocket client → ws://localhost:9876
│   ├── Direct flows (send_prompt_direct, read_response_direct, wait_finished_direct)
│   ├── Tab lifecycle detection
│   └── Message routing
├── content.js (injected into AI provider pages)
│   ├── URL-based adapter selection
│   ├── DOM instruction handling (send_prompt, read_response, check_generating, etc.)
│   └── Chat handle management
└── popup/ (UI)
    ├── Status display
    ├── Workspace management
    ├── Tab connection
    ├── Prompt input
    └── Task status
```

### Shared Libraries

- `src/shared/types.ts`: 790 lines defining all interfaces, branded types, and the `RuntimeMessage` protocol (43 message types)
- `src/shared/contracts.ts`: 385 lines of Zod schemas for runtime message validation (defined but minimally used)

### Storage

- SQLite via `better-sqlite3` at `data/aios.db`
- WAL journaling enabled
- Foreign keys enforced

---

## 3. Runtime Audit

### Runtime (`src/runtime/runtime.ts`)

**Purpose**: Central orchestrator that wires together all runtime subsystems and handles client messages.

**Current Implementation**: The `Runtime` class instantiates all subsystems, sets up event forwarding between them, loads state from SQLite on startup, handles 18 message types from clients (`get_state`, `create_workspace`, `create_task`, `connect_tab`, `disconnect_tab`, `set_agent_mode`, `approve_tool`, `deny_tool`, `list_providers`, `switch_provider`, etc.), and manages workspace/task CRUD.

**Public API**: `start()`, `stop()`, `recover()`, `handleClientMessage()` (private, triggered by transport events).

**Dependencies**: SQLiteStorage, WebSocketTransport, TaskEngine, ProviderRegistry, RecoveryManager, HealthChecker, StatePersister.

**Current State**: Operational for workspace/tab/task CRUD. Message routing to subsystems works. The `recover()` method runs on startup and attempts to resume interrupted tasks.

**Missing Pieces**: No authentication on WebSocket. No message validation using the Zod schemas in contracts.ts (the `isValidRuntimeMessage` type guard only checks `typeof type === 'string'`). The `getActiveTaskId()` and `getActiveWorkspaceId()` in StatePersister always return null.

**Confidence**: 65%

---

### Task Engine (`src/runtime/task-engine/task-engine.ts`)

**Purpose**: Orchestrates the full task lifecycle: create → plan → tool execution → worker → complete.

**Current Implementation**: 647 lines. Creates tasks with UUID IDs, stores in SQLite, runs planner loop (max 6 iterations), dispatches to tool engine when planner requests tools, moves to worker when planner says `ready_for_worker`, delivers answers to connected tabs.

**Public API**: `createTask()`, `startTask()`, `getTask()`, `cancelTask()`, `approveExecution()`, `denyExecution()`, `switchTaskProvider()`, `shutdown()`.

**Dependencies**: SQLiteStorage, ProviderRegistry, ToolEngine, SessionManager, Planner, Worker.

**Current State**: The orchestration logic is fully coded. The planner loop works: it calls `planner.plan()`, which calls `adapter.sendPrompt()` then `adapter.waitUntilFinished()`. The critical problem is that these adapters are server-side instances that cannot manipulate a real browser DOM. The tool engine executes tools and feeds results back. The worker sends context to an AI tab and parses the response.

**Missing Pieces**: The adapter instances in the runtime are Node.js objects. They cannot call `document.querySelector`. The runtime planner/worker send prompts to adapters that have no browser. The only path that actually works is the "direct" flow in the background script that bypasses the runtime entirely.

**Confidence**: 40% (code complete but integration broken)

---

### Session Manager (`src/runtime/session-manager/session-manager.ts`)

**Purpose**: Allocates reasoning sessions (planner/worker) to connected tabs, manages session lifecycle, checks health.

**Current Implementation**: 368 lines. Sessions are created when requested, assigned to connected tabs matching the provider, marked busy/idle/degraded/lost. Health checks run every 30 seconds.

**Public API**: `requestSession()`, `releaseSession()`, `destroySession()`, `switchProvider()`, `getSessionStatus()`, `listSessions()`, `onTabDisconnected()`.

**Dependencies**: SQLiteStorage, ProviderRegistry.

**Current State**: Session allocation logic is complete. It finds a connected tab matching the requested provider, creates a session record, and assigns it. Health checks emit events but the `health_check_result` event is never emitted by anyone — the `waitForHealthCheck` method listens for it but nothing produces it, so all sessions will eventually be marked degraded after the 5-second timeout.

**Missing Pieces**: The health check feedback loop is broken. `health_check_result` is never emitted. Sessions will always time out and degrade.

**Confidence**: 35%

---

### Tool Engine (`src/runtime/tool-engine/tool-engine.ts`)

**Purpose**: Registers and executes tools with permission checking and user approval workflows.

**Current Implementation**: 388 lines. Four tools registered: `filesystem.read`, `grep.search`, `semantic.search`, `git.blame`. Permission system checks workspace permissions before execution. The `ask` permission state triggers an approval workflow with a 30-second timeout.

**Public API**: `registerTool()`, `execute()`, `getExecution()`, `listExecutions()`, `setStorageDriver()`.

**Dependencies**: None at construction. Uses `readFileSync` from fs, imports `grepFiles`, `getFileBlame`, `SemanticFinder` from the tools directory.

**Current State**: Tools are registered and can execute. Permission checking works. The approval workflow (`ask` state) emits `permission_required` and waits for `permission_approved`/`permission_denied` events. However, `setStorageDriver()` is never called — the `resolveWorkspaceContext` fallback creates a new SQLite connection each time (up to the fallback path at line 210-218).

**Missing Pieces**: `setStorageDriver()` is never called by the TaskEngine or Runtime. The fallback path in `resolveWorkspaceContext` creates and immediately closes a SQLite connection. The `import.analyze` tool mentioned in the planner prompt is not registered (only 4 tools exist, not 5).

**Confidence**: 60%

---

### Planner (`src/runtime/planner/planner.ts`)

**Purpose**: Sends structured prompts to an AI model, parses JSON responses, makes planning decisions (ready_for_worker, needs_tools, stalled, blocked, complete).

**Current Implementation**: 280 lines. Builds a prompt that lists available tools and asks the AI to respond with a JSON object containing status, reasoning, toolRequests, confidence. Parses the response using a balanced-brace JSON extractor. Has a heuristic fallback if JSON parsing fails.

**Public API**: `plan(request)`, `getPlannerSession()`, `clearPlannerSession()`.

**Dependencies**: Receives `PlannerDependencies` (session, chatHandle, sendPrompt, readResponse, waitUntilFinished, attachFiles) via constructor.

**Current State**: The planner logic is complete. It builds prompts, sends them, parses responses. The JSON extraction and heuristic fallback work. The problem is that `dependencies.sendPrompt()` calls `adapter.sendPrompt()` on a server-side adapter that cannot manipulate a browser DOM.

**Missing Pieces**: The planner lists 5 tools in its prompt (`semantic.search`, `grep.search`, `filesystem.read`, `git.blame`, `import.analyze`) but only 4 are registered in the tool engine.

**Confidence**: 50% (logic complete, execution path broken)

---

### Worker (`src/runtime/worker/worker.ts`)

**Purpose**: Takes a context bundle from the planner, builds a rich prompt with file contents and tool outputs, sends it to an AI model, parses the response for an answer and proposed patches.

**Current Implementation**: 191 lines. Builds a detailed prompt with context files, tool outputs, and instructions. Parses JSON response with balanced-brace extraction. Falls back to raw text if parsing fails.

**Public API**: `work(request)`.

**Dependencies**: Receives `WorkerDependencies` (session, chatHandle, sendPrompt, readResponse, waitUntilFinished) via constructor.

**Current State**: Logic is complete. Same adapter problem as the planner — `dependencies.sendPrompt()` calls a server-side adapter.

**Missing Pieces**: No mechanism to actually read file contents for the context bundle. The worker expects `contextBundle.files[].lines` to be populated, but the semantic search tool returns file paths and scores, not file contents. The worker would need a `filesystem.read` call to populate file contents, but this is not wired.

**Confidence**: 45%

---

### Recovery (`src/runtime/recovery/recovery-manager.ts`)

**Purpose**: Detects interrupted tasks on startup, creates recovery plans (resume, retry, abandon, manual_review), and executes them.

**Current Implementation**: 367 lines. Scans for tasks in `planning`, `waiting_for_tool`, `executing_tool`, `evaluating`, `working` states. Creates checkpoints, restores checkpoints, manages retry counts.

**Public API**: `recoverTasks()`, `createCheckpoint()`, `restoreCheckpoint()`, `manualResume()`, `manualRetry()`, `manualAbandon()`.

**Dependencies**: SQLiteStorage.

**Current State**: Recovery logic is complete. On startup, `Runtime.recover()` calls `recoveryManager.recoverTasks()` which detects interrupted tasks and attempts to resume them. Checkpoints are saved to SQLite.

**Missing Pieces**: Recovery resumes tasks by restoring checkpoint state but does not re-invoke `taskEngine.startTask()`. The `resumeTask` method restores state and emits `task_resumed` but nothing listens to restart the planner loop. Recovery is effectively a state restoration that does not restart execution.

**Confidence**: 30%

---

### Storage (`src/runtime/storage/sqlite.ts`)

**Purpose**: SQLite persistence layer for all runtime state.

**Current Implementation**: 755 lines. 12 tables, WAL mode, foreign keys, indexes. Full CRUD for tasks, workspaces, sessions, checkpoints, recovery states, snapshots, deltas, health checks.

**Public API**: `saveTask()`, `getTask()`, `listTasks()`, `updateTaskStatus()`, `saveWorkspace()`, `getWorkspace()`, `listWorkspaces()`, `saveSession()`, `getSession()`, `listSessions()`, `saveCheckpoint()`, `getCheckpoint()`, `saveRecoveryState()`, `saveSnapshot()`, `saveDelta()`, `saveHealthCheck()`, `verifyIntegrity()`, `close()`.

**Dependencies**: `better-sqlite3`.

**Current State**: Fully operational. Schema creates all tables on first run. All CRUD methods work. Transactions wrap multi-table writes. `INSERT OR REPLACE` used for upserts. The `saveTask` method deletes and re-inserts all task_steps and tool_executions on every save (not incremental).

**Missing Pieces**: No migration system (DB_VERSION is hardcoded to 1, schema uses `CREATE TABLE IF NOT EXISTS`). The `saveTask` method's delete-all-and-reinsert pattern for steps and executions is O(n) on every save.

**Confidence**: 85%

---

### WebSocket Transport (`src/runtime/transport/websocket.ts`)

**Purpose**: WebSocket server that bridges the browser extension to the runtime.

**Current Implementation**: 203 lines. WebSocket server on configurable port (default 9876). Client tracking, message broadcasting, ping/pong, type guard for incoming messages.

**Public API**: `send()`, `sendError()`, `broadcast()`, `ping()`, `getClientCount()`, `close()`.

**Dependencies**: `ws` library.

**Current State**: Server starts and accepts connections. Broadcasts work. The type guard `isValidRuntimeMessage` only checks `typeof type === 'string'` — it does not validate against the 43 message types defined in the protocol.

**Missing Pieces**: No authentication. No message rate limiting. The type guard is minimal. The `ping()` method broadcasts to all clients and resolves on first pong received (not all clients).

**Confidence**: 70%

---

### Health Checker (`src/runtime/health/health-checker.ts`)

**Purpose**: Runs periodic diagnostic checks on storage, transport, sessions, tools, and runtime metrics.

**Current Implementation**: 396 lines. Parallelized checks across 5 subsystems. Runs every 30 seconds. Checks storage connection, integrity, transport ping, session counts, CPU/memory usage.

**Public API**: `start()`, `stop()`, `runHealthChecks()`, `getHealthStatus()`, `checkAdapterHealth()`.

**Dependencies**: SQLiteStorage, WebSocketTransport.

**Current State**: Health checks run and emit status. The `checkAdapterHealth` method has a stub `requestAdapterHealth` that always returns `{ ok: true }` after a 500ms timeout — it does not actually check adapter health.

**Missing Pieces**: `requestAdapterHealth` is a stub. The `checkTools` method always passes — it does not verify tool registrations. The `checks` Map is never populated (results are returned but not stored).

**Confidence**: 55%

---

### Provider Registry (`src/runtime/provider-registry/provider-registry.ts`)

**Purpose**: Manages AI provider registrations, adapter mappings, preferences, and role-based provider selection.

**Current Implementation**: 402 lines. Registers ChatGPT and Claude providers (not Gemini). Stores adapter instances. Provides `selectProvider()` for role-based selection with preference fallback. Provider comparison scoring.

**Public API**: `registerProvider()`, `getProvider()`, `listProviders()`, `detectProvider()`, `getAdapterForProvider()`, `selectProvider()`, `assignProvider()`, `setPreferences()`, `checkProviderHealth()`, `compareProviders()`.

**Dependencies**: ChatGPTAdapter, ClaudeAdapter (imported directly).

**Current State**: ChatGPT and Claude are registered. Gemini is NOT registered in the provider registry (only in the content script adapter selection). The `compareProviders` method works but returns trivial results since it only compares static capability declarations.

**Missing Pieces**: Gemini is not registered. The `detectProvider` method calls `adapter.detect()` which tries to find DOM elements — this will fail in Node.js. Provider health checks call `adapter.healthCheck()` which also queries the DOM.

**Confidence**: 50%

---

## 4. Browser Extension Audit

### Background Script (`src/extension/background/background.ts`)

**Purpose**: Service worker that relays messages between popup/content scripts and the runtime WebSocket.

**Current Implementation**: 402 lines. WebSocket connection management with exponential backoff. Direct flows (`send_prompt_direct`, `read_response_direct`, `wait_finished_direct`) that bypass the runtime. Auto-injects content scripts if not loaded. Tab lifecycle detection. Badge status updates.

**Current Limitations**: The WebSocket connection is lazy (only connects when runtime messages are needed). The `__ping` message is sent to content scripts to check if they're loaded, but the content script previously didn't handle it (fixed in this session). The `wait_finished_direct` flow polls `check_generating` every 2 seconds with a 2-minute timeout.

**Current Browser Support**: Chrome MV3 only.

---

### Content Script (`src/extension/content/content.ts`)

**Purpose**: Injected into AI provider pages. Receives instructions from background, dispatches to the appropriate adapter.

**Current Implementation**: 201 lines. URL-based adapter selection. Handles actions: `send_prompt`, `read_response`, `wait_until_finished`, `attach_files`, `stop_generation`, `health_check`, `check_generating`, `__ping`. SPA route watching via MutationObserver.

**Current Limitations**: Each adapter instance is created once per page load. The `check_generating` action now delegates to the adapter's `stopButton` strategy (fixed in this session). The `send_prompt` action does NOT open a new chat — it sends directly to the current chat.

**Current Browser Support**: Chrome MV3 content script.

---

### Popup (`src/extension/popup/popup.ts`)

**Purpose**: UI for controlling the extension.

**Current Implementation**: 352 lines. Dark theme. Shows connection status, workspace, tabs, prompt input, task status. Send prompt flow: sends via `send_prompt_direct`, waits 15 seconds, then calls `read_response_direct` to grab the response. Truncates response to 500 chars.

**Current Limitations**: The 15-second hardcoded wait before reading is fragile. No real-time response streaming. No task creation through the popup (only direct prompt sending). The popup queries `get_state` from the runtime on load but the runtime may not be running.

---

### Browser Adapters

See Section 5 for detailed per-provider audit.

---

### Shared Contracts (`src/shared/contracts.ts`)

**Purpose**: Zod validation schemas for all runtime messages and domain objects.

**Current Implementation**: 385 lines. Comprehensive schemas for all message types, workspace, task, session, tool request, planner decision, worker result, provider definition.

**Current Limitations**: The `ContractValidator` class is defined but never imported or called anywhere in the codebase. The WebSocket transport's `isValidRuntimeMessage` only checks `typeof type === 'string'`. Validation is defined but not enforced.

---

## 5. Browser Adapter Audit

### ChatGPT

| Capability | Status | Notes |
|-----------|--------|-------|
| Can detect page? | Yes | Checks URL for chatgpt.com/openai.com, looks for logo and input |
| Can read input? | Yes | Strategies: ProseMirror `#prompt-textarea`, contenteditable, textarea fallback |
| Can write input? | Yes | Handles contenteditable (textContent + input event) and textarea (native setter) |
| Can upload files? | Partial | Uses DataTransfer mock, but ChatGPT's file input may not accept synthetic events |
| Can click send? | Yes | Strategies: send button by data-testid, form submit, aria-label |
| Can detect generation? | Yes | Stop button detection via data-testid |
| Can wait until finished? | Yes | Polls stop button absence with 120s timeout |
| Can read responses? | Partial | Selectors for `[data-message-author-role="assistant"]` and `.markdown` — may break with UI updates |
| Can create new chats? | Yes | Clicks "New chat" button |
| Can rotate chats? | Yes | Delegates to `newChat()` |
| Can recover after refresh? | No | Adapter instance is lost on page refresh |
| Can reconnect? | No | SPA route watcher resets adapter on URL change |

**Reliability**: 55%

**Known Selector Weaknesses**: ChatGPT frequently changes DOM structure. The `#prompt-textarea` selector was recently updated (ProseMirror). Response selectors use `data-message-author-role` which is stable but the container structure changes. The send button selector relies on `data-testid="send-button"` which may change.

---

### Claude

| Capability | Status | Notes |
|-----------|--------|-------|
| Can detect page? | Yes | Checks URL for claude.ai/claude.com, looks for logo and input |
| Can read input? | Yes | Strategies: ProseMirror, textarea with placeholder |
| Can write input? | Yes | Same contenteditable/textarea pattern |
| Can upload files? | Partial | Same DataTransfer mock |
| Can click send? | Yes | Button with `data-testid="send-button"` or `aria-label="Send"` |
| Can detect generation? | Yes | Stop button detection |
| Can wait until finished? | Yes | 120s polling |
| Can read responses? | Partial | Uses `data-message-role="assistant"` and `.font-claude-message` — fragile |
| Can create new chats? | Yes | Clicks new conversation button |
| Can rotate chats? | Yes | Delegates to `newChat()` |
| Can recover after refresh? | No | Same as ChatGPT |
| Can reconnect? | No | Same as ChatGPT |

**Reliability**: 50%

**Known Selector Weaknesses**: Claude's ProseMirror editor and message containers change with UI updates. The `.font-claude-message` selector is not stable.

---

### Gemini

| Capability | Status | Notes |
|-----------|--------|-------|
| Can detect page? | Yes | Checks URL for gemini.google.com and input existence |
| Can read input? | Yes | Strategies: `.ql-editor`, `rich-textarea`, contenteditable, textarea |
| Can write input? | Yes | Same pattern |
| Can upload files? | Partial | Same DataTransfer mock |
| Can click send? | Yes | aria-label "Send message", mat-icon, form submit |
| Can detect generation? | Partial | Stop button by aria-label — may not match Gemini's actual UI |
| Can wait until finished? | Yes | 120s polling (relies on stop button detection) |
| Can read responses? | Partial | Selectors updated this session but unverified |
| Can create new chats? | Yes | New chat button |
| Can rotate chats? | Yes | Delegates to `newChat()` |
| Can recover after refresh? | No | Same |
| Can reconnect? | No | Same |

**Reliability**: 40%

**Known Selector Weaknesses**: Gemini uses Quill editor (`.ql-editor`) which is more stable than ProseMirror. Response containers use `.model-response-text` and similar — recently updated but unverified against live Gemini UI. The stop button selector is the weakest point.

---

## 6. Planner Audit

**How Planner Works**: The planner is instantiated by the TaskEngine with dependencies (session, chatHandle, sendPrompt, readResponse, waitUntilFinished, attachFiles). It builds a structured prompt asking the AI to respond with a JSON decision object. The prompt includes the user's original request, available tools list, and any context gathered from previous iterations.

**Execution Loop**: 
1. Build planning prompt with tool list and context
2. Send prompt to AI via `adapter.sendPrompt()`
3. Wait for response via `adapter.waitUntilFinished()`
4. Parse JSON response (or use heuristic fallback)
5. Return `PlannerDecision` with status, reasoning, toolRequests, confidence
6. TaskEngine handles decision: if `needs_tools`, execute tools and re-engage planner; if `ready_for_worker`, move to worker

**Dependencies**: ChatHandle, sendPrompt, readResponse, waitUntilFinished, attachFiles (all from adapter).

**Current Implementation**: Complete. Prompt building, JSON extraction, heuristic fallback all work.

**Actual Tool Flow**: Planner requests tools → TaskEngine calls ToolEngine.execute() → ToolEngine checks permissions → executes tool → returns result → TaskEngine builds ContextBundle → re-engages planner with new context → planner decides `ready_for_worker` → TaskEngine creates Worker.

**Current Limitations**: 
- The planner sends prompts to a server-side adapter that cannot manipulate a browser DOM
- The tool list in the prompt mentions 5 tools but only 4 are registered
- The planner has no mechanism to include tool results in the next prompt through the browser path

**Missing Protocol**: The planner needs a way to receive tool results and include them in the next prompt. Currently it relies on `context.toolOutputs` being populated, which works within the TaskEngine loop, but the prompt sending is broken.

**Completion Percentage**: 60% (logic complete, execution path broken)

---

## 7. Worker Audit

**Input**: `WorkerRequest` containing taskId, contextBundle (files, toolOutputs, notes), workspaceId, userPrompt.

**Output**: `WorkerResult` containing status, answer, proposedPatches, groundedIn, confidence, reasoning.

**Browser Interaction**: Sends a prompt to an AI model via adapter, waits for response, parses JSON.

**Patch Generation**: The worker asks the AI to propose code patches in a structured format (`proposedPatches` array with file, originalContent, proposedContent, description). These are parsed from the AI response.

**Current Implementation**: Complete. Prompt building includes file list, tool outputs, and file content snippets (top 3 files). Response parsing uses balanced-brace JSON extraction with raw-text fallback.

**Limitations**:
- File contents in `contextBundle.files[].lines` are never populated by the tool engine
- The worker receives a context bundle from the planner but the file content is empty
- Same adapter problem as planner — cannot send prompts through browser

---

## 8. Tool Engine Audit

### Tool: `filesystem.read`

| Attribute | Value |
|-----------|-------|
| Purpose | Read file contents from workspace |
| Arguments | `path: string` |
| Implementation | `readFileSync(targetPath, 'utf-8')` |
| Dependencies | Node.js `fs` |
| Status | Registered, executable |
| Reliability | 70% (no path validation, no sandboxing) |
| Blocking Issues | No path traversal protection. Reads any file on the filesystem. |

### Tool: `grep.search`

| Attribute | Value |
|-----------|-------|
| Purpose | Search for text patterns in files |
| Arguments | `pattern: string, directory: string, maxResults?: number` |
| Implementation | Spawns `grep` process, parses stdout |
| Dependencies | `grep` CLI tool, `src/tools/grep.ts` |
| Status | Registered, executable |
| Reliability | 75% (depends on grep availability) |
| Blocking Issues | No directory sandboxing beyond `sanitizePath` which only blocks `/etc` and `/var` |

### Tool: `semantic.search`

| Attribute | Value |
|-----------|-------|
| Purpose | Find relevant files by semantic similarity |
| Arguments | `query: string, maxFiles?: number` |
| Implementation | 5-stage scoring: grep, filename similarity, import graph, git blame, final assembly |
| Dependencies | `src/tools/semantic-find.ts`, `src/tools/grep.ts`, `src/tools/import-graph.ts`, `src/tools/git-blame.ts` |
| Status | Registered, executable |
| Reliability | 60% (heuristic scoring, no embeddings) |
| Blocking Issues | Creates new `SemanticFinder` per workspace but caches in memory. The `initialize()` method is called but not defined in the class. |

### Tool: `git.blame`

| Attribute | Value |
|-----------|-------|
| Purpose | Get git authorship information for a file |
| Arguments | `file: string` |
| Implementation | Spawns `git blame --porcelain` process |
| Dependencies | `git` CLI tool, `src/tools/git-blame.ts` |
| Status | Registered, executable |
| Reliability | 70% (depends on git availability) |
| Blocking Issues | No path validation. Spawns shell process. |

### Missing Tool: `import.analyze`

Listed in the planner's prompt but not registered in the tool engine. The `import-graph.ts` tool file exists but is not wired into the ToolEngine.

---

## 9. Protocol Audit

### Runtime ↔ Extension (WebSocket)

| Message | Direction | Request | Response | Implemented |
|---------|-----------|---------|----------|-------------|
| `connected` | Runtime → Extension | `{ type: 'connected', payload: { clientId } }` | — | Yes |
| `ping` | Runtime → Extension | `{ type: 'ping', payload: {} }` | `{ type: 'pong' }` | Yes |
| `relay_to_adapter` | Runtime → Extension | `{ type: 'relay_to_adapter', payload: { tabId, instruction } }` | `adapter_result` | Yes |
| `adapter_result` | Extension → Runtime | `{ type: 'adapter_result', payload: { ... } }` | — | Partial |
| `get_state` | Extension → Runtime | `{ type: 'get_state' }` | `{ workspaces, tasks, sessions, activeWorkspaceId }` | Yes |
| `create_workspace` | Extension → Runtime | `{ type: 'create_workspace', payload: { name, projectPath } }` | `{ workspaceId }` | Yes |
| `connect_tab` | Extension → Runtime | `{ type: 'connect_tab', payload: { tabId, providerId } }` | `{ success }` | Yes |
| `create_task` | Extension → Runtime | `{ type: 'create_task', payload: { prompt, workspaceId, tabId } }` | `{ taskId }` | Yes |

### Extension ↔ Browser (Chrome Messages)

| Message | Direction | Request | Response | Implemented |
|---------|-----------|---------|----------|-------------|
| `adapter_instruction` | Background → Content | `{ type: 'adapter_instruction', instruction: { action, text?, files? } }` | Result object | Yes |
| `__ping` | Background → Content | `{ type: 'adapter_instruction', instruction: { action: '__ping' } }` | `{ ok: true }` | Yes (fixed this session) |
| `send_prompt` | — | `{ action: 'send_prompt', text }` | `{ success: true }` | Yes |
| `read_response` | — | `{ action: 'read_response' }` | `{ text, response }` | Yes |
| `check_generating` | — | `{ action: 'check_generating' }` | `{ generating: boolean }` | Yes (fixed this session) |
| `send_prompt_direct` | Popup → Background | `{ type: 'send_prompt_direct', payload: { tabId, text } }` | `{ success }` | Yes |
| `read_response_direct` | Popup → Background | `{ type: 'read_response_direct', payload: { tabId } }` | `{ text, response }` | Yes |
| `wait_finished_direct` | Popup → Background | `{ type: 'wait_finished_direct', payload: { tabId } }` | `{ text, response }` | Yes |

### Planner ↔ Runtime

| Message | Direction | Implemented |
|---------|-----------|-------------|
| Planner calls `sendPrompt(chatHandle, text)` | Planner → Adapter | Code exists but adapter is server-side |
| Planner calls `waitUntilFinished(chatHandle)` | Planner → Adapter | Code exists but adapter is server-side |
| TaskEngine receives `PlannerDecision` | Planner → TaskEngine | Yes (via promise return) |

### Worker ↔ Runtime

| Message | Direction | Implemented |
|---------|-----------|-------------|
| Worker calls `sendPrompt(chatHandle, text)` | Worker → Adapter | Code exists but adapter is server-side |
| Worker calls `waitUntilFinished(chatHandle)` | Worker → Adapter | Code exists but adapter is server-side |
| TaskEngine receives `WorkerResult` | Worker → TaskEngine | Yes (via promise return) |

### Tool Engine ↔ Runtime

| Message | Direction | Implemented |
|---------|-----------|-------------|
| `permission_required` | ToolEngine → TaskEngine → Runtime → Extension | Yes |
| `permission_approved` | Runtime → ToolEngine | Yes (via EventEmitter) |
| `permission_denied` | Runtime → ToolEngine | Yes (via EventEmitter) |
| `execution_complete` | ToolEngine → TaskEngine | Yes |
| `execution_failed` | ToolEngine → TaskEngine | Yes |

---

## 10. State Management Audit

| State | Location | Synced to SQLite | Notes |
|-------|----------|-----------------|-------|
| Workspaces | `Runtime.state.workspaces` (Map) | Yes | Loaded on startup, updated on mutations |
| Tasks | `TaskEngine.tasks` (Map) | Yes | Loaded on demand from SQLite |
| Sessions | `SessionManager.sessions` (Map) | Yes | Loaded on startup |
| Active Workspace | `Runtime.state.activeWorkspaceId` | No | Set in memory only |
| Planner Decisions | `Planner.sessions` (Map) | No | In-memory only, lost on restart |
| Tool Executions | `ToolEngine.executions` (Map) | No | In-memory only |
| Provider Preferences | `ProviderRegistry.preferences` (Map) | Partially | Saved via `saveWorkspace` but loaded from memory |
| Provider Assignments | `ProviderRegistry.assignments` (Map) | No | In-memory only |
| Provider Health | `ProviderRegistry.health` (Map) | No | In-memory only |
| Recovery States | `RecoveryManager.recoveryStates` (Map) | Yes | Saved via `saveRecoveryState` |
| State Snapshots | `StatePersister.snapshots` (Map) | Yes | Saved via `saveSnapshot` |
| Health Checks | `HealthChecker.checks` (Map) | No | Map is declared but never populated |
| Extension State | `popup.ts` state object | N/A | Browser-side only |
| Content Script Adapter | `content.ts` adapter variable | N/A | Browser-side only, per-tab |

---

## 11. Database Audit

### Tables

| Table | Columns | Purpose | Indexed | Used |
|-------|---------|---------|---------|------|
| `meta` | key, value | Schema version tracking | PK on key | Yes |
| `workspaces` | id, name, project_path, created_at, last_active_at | Workspace definitions | PK on id | Yes |
| `workspace_permissions` | workspace_id, permissions_json | Workspace permission sets | PK on workspace_id, FK to workspaces | Yes |
| `provider_preferences` | workspace_id, preferences_json | Provider preference configs | PK on workspace_id, FK to workspaces | Yes |
| `connected_tabs` | tab_id, workspace_id, provider_id, agent_mode, detected_provider, detected_version, last_health_check | Browser tab connections | PK on tab_id, FK to workspaces, idx on workspace_id | Yes |
| `tasks` | id, prompt, status, workspace_id, created_at, updated_at, context_bundle_json, planner_iterations, planner_session_id, worker_session_id, final_answer, completed_at, retry_count, max_retries, interrupted | Task definitions | PK on id, FK to workspaces, idx on workspace_id, idx on status | Yes |
| `task_steps` | id, task_id, type, timestamp, data_json | Task execution steps | PK on id, FK to tasks, idx on task_id | Yes |
| `tool_executions` | id, task_id, tool_request_json, result_json, status, started_at, completed_at | Tool execution records | PK on id, FK to tasks, idx on task_id | Yes |
| `reasoning_sessions` | id, role, tab_id, provider_id, status, created_at, last_active_at, metadata_json | Session records | PK on id, FK to connected_tabs, idx on tab_id | Yes |
| `task_checkpoints` | task_id, checkpoint_json, created_at | Task checkpoints for recovery | PK on task_id, FK to tasks | Yes |
| `recovery_states` | id, task_id, state_json, created_at, updated_at | Recovery tracking | PK on id, FK to tasks | Yes |
| `state_snapshots` | id, snapshot_json, created_at | Full state snapshots | PK on id | Yes |
| `state_deltas` | id, delta_json, created_at | Incremental state changes | PK on id | Yes |
| `health_checks` | id, status, details_json, created_at | Health check history | PK on id | No (never written to) |

### Unused Tables

- `health_checks`: The `saveHealthCheck` method exists but is never called.

---

## 12. End-to-End Flow Audit

**User types**: "Fix my login"

### Step-by-step (what the code attempts):

1. **Popup sends prompt**: User types in popup textarea, clicks Send. Popup calls `chrome.runtime.sendMessage({ type: 'send_prompt_direct', payload: { tabId, text: "Fix my login" } })`.

2. **Background receives**: `background.ts` line 179. Validates tabId and text. Sends `__ping` to content script to check if loaded. If not loaded, injects `content.js`.

3. **Content script receives**: `content.ts` line 37. Dispatches to `handleAdapterInstruction({ action: 'send_prompt', text: "Fix my login" })`.

4. **Adapter sends prompt**: `content.ts` line 59-74. Gets adapter (e.g., GeminiAdapter). Creates a ChatHandle. Calls `adapter.sendPrompt(handle, "Fix my login")`.

5. **Gemini adapter DOM manipulation**: `gemini/adapter.ts` line 183-221. Finds input via strategy cascade (`.ql-editor`). Sets text content. Dispatches input event. Finds send button. Clicks it.

6. **Prompt appears in AI tab**: The user sees "Fix my login" in the Gemini text box and the send button is clicked.

7. **Popup waits 15 seconds**: `popup.ts` `pollForResponse()`. After 15 seconds, calls `read_response_direct`.

8. **Background reads response**: Sends `{ action: 'read_response' }` to content script.

9. **Content script reads response**: Calls `adapter.readResponse()`. The adapter finds response containers via strategy cascade. Extracts text.

10. **Popup displays response**: Shows truncated response in the popup UI.

**What actually works**: Steps 1-6 work (prompt is sent). Step 7-10 partially work (response reading was recently fixed but selectors may not match).

**Where execution stops for the full pipeline**: The full pipeline (planner→tools→worker) is never initiated from the popup. The popup only does direct prompt sending. To use the full pipeline, a user would need to create a task via WebSocket message, which the popup does not support.

---

## 13. Feature Matrix

| Feature | Implemented | Partial | Not Started | Reliability % | Blocking Issues |
|---------|------------|---------|-------------|---------------|-----------------|
| Filesystem | ✓ | | | 70% | No path sandboxing |
| Terminal | | | ✓ | 0% | Not implemented |
| Git | ✓ | | | 70% | blame only, no commit/diff |
| Planner | | ✓ | | 50% | Server-side adapter cannot manipulate browser |
| Worker | | ✓ | | 45% | Same adapter issue, no file content in context |
| Chat Rotation | ✓ | | | 60% | Works for new chat, not rotation |
| SQLite | ✓ | | | 85% | No migrations, delete-all-and-reinsert |
| Browser Sessions | | ✓ | | 35% | Health check loop broken |
| Recovery | | ✓ | | 30% | Detects but does not restart tasks |
| Logging | ✓ | | | 60% | Console only, no structured logging |
| Permissions | ✓ | | | 65% | Ask/deny works, no UI for approval |
| Workspace | ✓ | | | 75% | CRUD works |
| Task Engine | | ✓ | | 40% | Orchestration logic complete, execution broken |
| File Upload | | ✓ | | 30% | DataTransfer mock, unverified |
| Response Reading | | ✓ | | 45% | Selectors recently updated, unverified |
| Provider Switching | | ✓ | | 40% | Code exists, untested |
| Multi Browser | | | ✓ | 0% | Chrome only |

---

## 14. Failure Analysis

| Failure | Root Cause | Affected Modules | Severity | Reproducible | Priority |
|---------|-----------|-----------------|----------|-------------|----------|
| Full pipeline never completes | Runtime adapters are server-side Node.js objects that cannot call `document.querySelector` | TaskEngine, Planner, Worker, all Adapters | Critical | Yes | P0 |
| Response reading may return empty | DOM selectors may not match current AI provider UI | Gemini adapter readResponse | High | Yes | P0 |
| Session health checks always degrade | `health_check_result` event is never emitted | SessionManager | High | Yes | P1 |
| Recovery does not restart tasks | `task_resumed` event is not listened to by TaskEngine | RecoveryManager, TaskEngine | Medium | Yes | P1 |
| `import.analyze` tool not registered | Listed in planner prompt but not in ToolEngine | Planner, ToolEngine | Medium | Yes | P2 |
| `setStorageDriver` never called | ToolEngine fallback creates/closes SQLite per call | ToolEngine | Medium | Yes | P2 |
| Provider preferences not persisted to SQLite | Stored in memory Map, lost on restart | ProviderRegistry | Low | Yes | P2 |
| `health_checks` table never written to | `saveHealthCheck` never called | HealthChecker | Low | Yes | P3 |
| `getActiveTaskId`/`getActiveWorkspaceId` always return null | Hardcoded to return null | StatePersister | Low | Yes | P3 |
| No test files exist | Vitest configured but zero test files written | All | High | Yes | P1 |

---

## 15. Technical Debt

### Duplicate Code
- All three adapters (ChatGPT, Claude, Gemini) share nearly identical `sendPrompt`, `attachFiles`, `waitUntilFinished` implementations. Only the DOM strategies differ. This is ~200 lines duplicated across three files.
- `extractBalancedJsonEnvelope` is duplicated in both Planner and Worker with identical logic.

### Architecture Violations
- **Critical**: The runtime instantiates adapter classes (`ChatGPTAdapter`, `ClaudeAdapter`) in Node.js where `document` does not exist. The adapters' `sendPrompt`, `readResponse`, `detect`, `healthCheck` methods all call DOM APIs. This is the fundamental architectural flaw.
- The `ProviderRegistry` imports `ChatGPTAdapter` and `ClaudeAdapter` directly, coupling the runtime to browser-only code.

### Coupling
- TaskEngine directly depends on SQLiteStorage, ProviderRegistry, SessionManager, ToolEngine, Planner, Worker — 6 direct dependencies.
- The Planner and Worker receive their dependencies via constructor injection (good), but the dependencies are wired in TaskEngine which constructs adapters via ProviderRegistry.

### Race Conditions
- `TaskEngine.tasks` Map is accessed without locking. Multiple async operations can read/write concurrently.
- `SessionManager.sessions` Map has the same issue.
- `ToolEngine.executions` Map is accessed concurrently during parallel tool execution.

### Global State
- `content.ts` has module-level `adapter` and `currentChatHandle` variables that are reset on SPA navigation via MutationObserver.
- `background.ts` has module-level `ws`, `pendingRequests`, `wsReady` state.

### Unsafe Assumptions
- The popup's `pollForResponse` assumes the AI finishes within 15 seconds.
- The `wait_finished_direct` handler assumes `check_generating` accurately reflects generation state.
- The `readResponse` methods assume response containers exist in the DOM.
- The planner prompt assumes the AI will respond with valid JSON.

### Missing Abstractions
- No abstraction for "send prompt to AI tab and read response" — this is the core operation and it's duplicated between the direct flow (background.ts) and the runtime flow (adapter methods).
- No abstraction for "DOM element finding with retry" that works in both browser and test contexts.

### Missing Tests
- Zero test files. The vitest config references `**/*.test.ts` patterns but none exist.
- No unit tests for any adapter, planner, worker, tool engine, or storage layer.
- No integration tests for the extension-to-runtime flow.
- No protocol tests for the WebSocket message format.

---

## 16. Security Audit

### Command Execution
- `git-blame.ts` and `grep.ts` spawn child processes (`git blame`, `grep`) with user-provided arguments. The `grep.ts` has a `sanitizePath` function that blocks `/etc` and `/var` but this is trivially bypassed.
- `filesystem.read` tool uses `readFileSync` with no path validation — can read any file on the system.

### Filesystem Access
- `filesystem.read` tool reads any file path provided by the planner/worker (which gets it from the AI model). No sandboxing.
- The workspace `projectPath` is user-configured but not enforced — tools can read outside it.

### WebSocket
- No authentication on the WebSocket server. Any local process can connect to port 9876 and send messages.
- The background script connects to `ws://localhost:9876` without any token or authentication.
- Messages are not validated against the Zod schemas (the `isValidRuntimeMessage` type guard is minimal).

### Message Validation
- The `contracts.ts` defines comprehensive Zod schemas but they are never used.
- The WebSocket transport only checks `typeof type === 'string'`.
- The background script trusts all messages from the runtime without validation.

### Browser Trust Model
- The extension has `activeTab`, `scripting`, `storage`, `tabs`, `webNavigation` permissions.
- Content scripts are injected into all three AI provider origins.
- The CSP allows `unsafe-eval` in the sandbox and WebSocket connections to localhost.

### Attack Surface
- Any process on the machine can connect to port 9876 and execute tools (filesystem.read, grep, git blame) by sending crafted WebSocket messages.
- The AI model's responses are trusted as instructions — if the AI is prompt-injected, it could request `filesystem.read` on sensitive paths.
- No rate limiting on tool execution.

---

## 17. Performance Audit

### Memory
- All runtime state is held in memory Maps (tasks, sessions, workspaces, tool executions, recovery states, snapshots, provider health, assignments, preferences). For a single-user tool this is acceptable.
- The `StatePersister` creates full snapshots every 60 seconds by loading all tasks, workspaces, and sessions from SQLite. This is O(n) on all data.

### DOM Observers
- The content script creates a `MutationObserver` on `document.documentElement` to detect SPA navigation. This fires on every DOM mutation, which on AI provider pages is frequent (streaming responses, typing indicators).
- The health check in the content script runs 2 seconds after page load.

### WebSocket
- Single WebSocket connection per browser instance. Messages are small JSON payloads. No performance concerns at current scale.
- The broadcast method serializes JSON once and sends to all clients (good).

### Polling
- `wait_finished_direct` in background.ts polls every 2 seconds (60 checks × 2s = 2 minute timeout).
- The popup waits a hardcoded 15 seconds before reading response.
- SessionManager health checks run every 30 seconds.
- HealthChecker runs every 30 seconds.
- StatePersister snapshots every 60 seconds.

### SQLite
- WAL mode is enabled (good for concurrent reads).
- `saveTask` deletes and re-inserts all task_steps and tool_executions on every save. For tasks with many steps, this is O(n) per save.
- Foreign keys are enforced.

### Expected Bottlenecks
- The `SemanticFinder.search()` method runs grep, filename matching, import graph analysis, and git blame for each search. This is the heaviest operation.
- The planner/worker prompt sending involves DOM manipulation which is inherently slow (200-500ms per operation).

---

## 18. Testing Audit

### Existing Tests
- **None.** Zero test files exist in the repository. The vitest workspace configuration references `src/runtime/**/*.test.ts` and `src/extension/**/*.test.ts` but no such files exist.

### Missing Tests
- Unit tests for all adapters (would require jsdom or mock DOM)
- Unit tests for planner JSON extraction and heuristic fallback
- Unit tests for worker prompt building and response parsing
- Unit tests for tool engine permission checking and execution
- Unit tests for SQLite storage CRUD
- Unit tests for session manager allocation and health
- Unit tests for recovery manager checkpoint/restore
- Unit tests for WebSocket message validation
- Integration tests for the full task lifecycle
- Integration tests for extension background ↔ content script messaging
- Protocol tests for all 43 message types
- E2E tests for the complete user flow

---

## 19. Production Readiness

| Subsystem | Rating | Reason |
|-----------|--------|--------|
| SQLite Storage | Experimental | Works but no migrations, O(n) saves |
| WebSocket Transport | Experimental | Works but no auth, minimal validation |
| Runtime Core | Prototype | Workspace/task CRUD works, full pipeline broken |
| Task Engine | Prototype | Orchestration logic complete, execution path broken |
| Planner | Prototype | Logic complete, cannot execute through browser |
| Worker | Prototype | Logic complete, same execution problem |
| Tool Engine | Prototype | Tools execute but no sandboxing, storage driver not wired |
| Session Manager | Prototype | Allocation works, health loop broken |
| Recovery Manager | Prototype | Detection works, restart does not |
| Health Checker | Prototype | Checks run but adapter check is stub |
| Provider Registry | Prototype | Two providers registered, Gemini missing |
| State Persister | Prototype | Snapshots work but activeTaskId/activeWorkspaceId always null |
| Extension Background | Experimental | Direct flows work, runtime flow partially broken |
| Extension Content Script | Experimental | DOM manipulation works, response reading unverified |
| Extension Popup | Experimental | UI renders, direct prompt sending works |
| Browser Adapters | Experimental | Prompt sending works, response reading unverified |

---

## 20. Current Capability

**What a user can actually do today:**

1. Run `npm start` to start the runtime server on port 9876
2. Load the Chrome extension from `dist/extension/`
3. Open a ChatGPT, Claude, or Gemini tab in Chrome
4. Click the extension popup
5. See the detected provider and "Connect" the tab
6. Type a prompt in the popup textarea
7. Click Send (or press Enter)
8. The prompt appears in the AI tab and is sent
9. Wait 15 seconds
10. See a truncated (500 char) response in the popup

**What does NOT work:**
- Creating a task through the UI
- Running the planner/worker pipeline
- Executing tools and feeding results back
- Task recovery after restart
- Multi-tab orchestration
- File uploads
- Chat rotation
- Any automated workflow

---

## 21. Roadmap Recommendation

Based only on existing code, minimizing rewrites:

### Milestone 1: Fix the Adapter Bridge (1-2 days)
**Goal**: Make the runtime's planner/worker able to send prompts through the browser extension.

The core problem is that `TaskEngine.runPlanner()` calls `adapter.sendPrompt()` on a server-side adapter. The fix: instead of using adapter methods directly, have the TaskEngine send `relay_to_adapter` WebSocket messages to the extension, which forwards them to the content script. The content script's adapter handles DOM manipulation. Add a response-reading mechanism via the same relay path.

Build on: existing `relay_to_adapter` message type in `runtime.ts:82-86`, existing `forwardToAdapter` in `background.ts:155-162`, existing `adapter_instruction` handling in `content.ts`.

### Milestone 2: Fix the Planner Loop (1 day)
**Goal**: Planner can execute a full iteration cycle (prompt → wait → read → decide → tools → repeat).

Wire the adapter bridge from Milestone 1 into the Planner's `sendPrompt` and `waitUntilFinished` dependencies. Ensure tool results are included in the next planner prompt's context. Fix the `import.analyze` tool registration (or remove from planner prompt).

Build on: existing `PlannerDependencies` interface in `planner.ts:23-30`, existing tool result handling in `task-engine.ts:335-392`.

### Milestone 3: Fix Session Health and Recovery (0.5 days)
**Goal**: Sessions don't degrade falsely. Recovery restarts tasks.

Fix the `health_check_result` event gap in SessionManager (emit a result after the health check request, or remove the health check loop since it does nothing useful). Fix recovery to actually call `taskEngine.startTask()` after restoring state.

Build on: existing `sessionManager.on('health_check_requested')` in `session-manager.ts:249`, existing `recoveryManager.emit('task_resumed')` in `recovery-manager.ts:258`.

### Milestone 4: Wire Storage Driver and Add Gemini Provider (0.5 days)
**Goal**: ToolEngine uses the Runtime's storage. Gemini is a registered provider.

Call `toolEngine.setStorageDriver(storage)` in `Runtime.constructor()`. Register GeminiAdapter in ProviderRegistry. Remove the `import.analyze` reference from the planner prompt (or register the import-graph tool).

Build on: existing `setStorageDriver` method in `tool-engine.ts:45-47`, existing provider registration pattern in `provider-registry.ts:36-99`.

### Milestone 5: Add Basic Tests (1 day)
**Goal**: Core logic has test coverage.

Write unit tests for: planner JSON extraction, worker prompt building, tool engine permission checking, SQLite CRUD, session allocation logic. Use the existing vitest setup. Mock DOM for adapter tests.

Build on: existing `vitest.config.ts` with workspace configuration.
