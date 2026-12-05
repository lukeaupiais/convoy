import type { ResolvedExecutionGrant, ExecutionProfileId } from './model/execution';

export type ExecutionDescriptor = {
  version: 1;
  assignmentToken: string;
  workspace: string;
  policyDigest: string;
  grant: ResolvedExecutionGrant;
};

export const WORKER_PROTOCOL_VERSION = 1 as const;
export type WorkerHello = {
  protocol: typeof WORKER_PROTOCOL_VERSION;
  capabilities: string[];
  hostname: string;
  platform: string;
  arch: string;
  pid: number;
  execution: 'worker';
};

type WorkspaceRequest = { operationId: string; workspace: string };
type ExecutionAccess = {
  accessMode?: 'contained' | 'trusted';
  execution?: ExecutionDescriptor;
  executionProfile?: ExecutionProfileId;
};
type CommandRequest = WorkspaceRequest & { commandId: string };
type TerminalRequest = WorkspaceRequest & { terminalId: string };
export type WorkerRequest =
  | ({ operationId: string; action: 'probe'; repository: string } & ExecutionAccess)
  | {
      operationId: string;
      action: 'provision';
      repository: string;
      workspaceId: string;
      loadWorkspaceAgentsMd?: boolean;
      /** Start from this branch on origin, such as a pull request's head branch. */
      branch?: string;
    }
  | (WorkspaceRequest & {
      action: 'bind_execution';
      binding: {
        version: 1;
        profileId: 'inspect' | 'verify';
        assignmentToken: string;
        policyDigest: string;
      };
    })
  | (WorkspaceRequest &
      ExecutionAccess & {
        action: 'verification';
        operation: 'prepare' | 'status' | 'seal' | 'destroy';
        files?: { path: string }[];
      })
  | (WorkspaceRequest & ExecutionAccess & { action: 'workspace_guidance' })
  | (WorkspaceRequest & ExecutionAccess & { action: 'diff'; ignoreArtifact?: string })
  | (WorkspaceRequest & { action: 'commit'; message: string })
  | (WorkspaceRequest & { action: 'push'; branch?: string })
  | (WorkspaceRequest & {
      action: 'explorer';
      operation: 'mkdir' | 'move' | 'delete';
      path: string;
      to?: string;
    })
  | (WorkspaceRequest & { action: 'data'; request: Record<string, unknown> })
  | (WorkspaceRequest & {
      action: 'worktree';
      operation: 'list' | 'files' | 'read';
      worktree?: string;
      path?: string;
      offset?: number;
      column?: number;
    })
  | (WorkspaceRequest &
      ExecutionAccess & {
        action: 'tool';
        workingDirectory?: string;
        name:
          | 'read_file'
          | 'list_files'
          | 'search_files'
          | 'inspect_repository'
          | 'write_file'
          | 'apply_patch'
          | 'shell'
          | 'start_command';
        args: Record<string, unknown>;
      })
  | (WorkspaceRequest & {
      action: 'extension';
      workingDirectory?: string;
      extension: { id: string; revision: string; hash: string };
      adapter: string;
      tool: string;
      args: Record<string, unknown>;
    })
  | (WorkspaceRequest &
      ExecutionAccess & {
        action: 'command_start';
        workingDirectory?: string;
        command: string;
        launchId: string;
        timeoutMs?: number;
        lifetime?: 'turn' | 'session';
      })
  | (CommandRequest & { action: 'command_poll'; cursor?: number; waitMs?: number })
  | (CommandRequest & { action: 'command_stop' | 'command_release' })
  | (CommandRequest & { action: 'command_input'; input: string; close?: boolean })
  | (WorkspaceRequest &
      ExecutionAccess & {
        action: 'terminal_start';
        workingDirectory?: string;
        command?: string;
        cols?: number;
        rows?: number;
        timeoutMs?: number;
      })
  | (TerminalRequest & { action: 'terminal_status' | 'terminal_stop' })
  | (TerminalRequest & { action: 'terminal_read'; cursor?: number; raw?: boolean })
  | (TerminalRequest & { action: 'terminal_input'; input: string })
  | (TerminalRequest & { action: 'terminal_resize'; cols: number; rows: number });
