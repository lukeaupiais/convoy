import { posix } from 'node:path';
import { requiredText } from '../../shared/validation.mjs';
import { redactSecrets } from './redaction.mjs';

const commandActions = new Set([
  'readCommandOutput',
  'stopCommand',
  'openTerminal',
  'terminalStatus',
  'terminalConnection',
  'readTerminalOutput',
  'writeTerminal',
  'resizeTerminal',
  'stopTerminal',
]);

/**
 * Owns the retained command and native-terminal lifecycle for a session.
 * Runtime policy still decides when a caller has a lease and may invoke it.
 */
export function createSessionExecution({
  commandLogs,
  runners,
  runnerFor,
  pluginRunner = () => undefined,
  placement,
  extensionTool,
  event,
  save,
  isClosing,
  executionPolicy,
  secretsFor = () => ({}),
}) {
  const commandControls = new Map();
  const terminalControls = new Map();
  const terminalMonitors = new Map();

  function executionAccess(session, runner = runnerFor(session)) {
    const grant = session.executionGrant ?? executionPolicy.resolve(session, runner);
    if (grant.runnerId && grant.runnerId !== runner.id)
      throw new Error('These permissions belong to another runner. Confirm what happened on the earlier runner first.');
    if (session.assignment?.policyDigest && session.assignment.policyDigest !== grant.digest)
      throw new Error(
        'These permissions changed since the work started. Confirm what happened first.',
      );
    if (grant.envelope.isolation === 'none')
      throw new Error('These permissions don’t allow running anything on a runner.');
    if (grant.envelope.isolation === 'host' && runner.accessMode !== 'trusted')
      throw new Error('These permissions need a runner trusted to run directly on its computer.');
    return {
      grant,
      execution:
        session.assignment && session.workspace
          ? {
              version: 1,
              assignmentToken: session.assignment.token,
              workspace: session.workspace.path,
              policyDigest: session.assignment.policyDigest,
              grant,
            }
          : undefined,
      accessMode: grant.envelope.isolation === 'host' ? 'trusted' : 'contained',
    };
  }

  function activeTerminal(session) {
    return (session.terminals ?? []).find((item) => item.state === 'running');
  }

  function concurrentWorkspaceExecution(session, startedAt, endedAt = Date.now(), exceptCommandId) {
    const overlaps = (item) =>
      item.startedAt <= endedAt && (!item.endedAt || item.endedAt >= startedAt);
    return (
      (session.terminals ?? []).some(overlaps) ||
      (session.commands ?? []).some((item) => item.commandId !== exceptCommandId && overlaps(item))
    );
  }

  function sessionTerminal(session, terminalId) {
    if (typeof terminalId !== 'string' || !/^[a-f0-9-]{36}$/.test(terminalId)) {
      throw new Error('Invalid terminal ID.');
    }
    const terminal = (session.terminals ?? []).find((item) => item.terminalId === terminalId);
    if (!terminal) {
      throw new Error(
        'Terminal does not belong to this conversation or its retained record expired.',
      );
    }
    return terminal;
  }

  async function recordTerminal(session, update) {
    session.terminals ??= [];
    let record = session.terminals.find((item) => item.terminalId === update.terminalId);
    const prior = record?.state;
    const changed =
      !record ||
      record.state !== update.state ||
      record.attached !== update.attached ||
      record.code !== update.code ||
      record.reason !== update.reason ||
      record.endedAt !== update.endedAt;
    if (!record) {
      while (session.terminals.length >= 10) session.terminals.shift();
      record = { terminalId: update.terminalId };
      session.terminals.push(record);
    }
    const { connection, ...snapshot } = update;
    Object.assign(record, snapshot);
    if (connection) {
      terminalControls.set(update.terminalId, {
        ...(terminalControls.get(update.terminalId) ?? {}),
        sessionId: session.id,
        connection,
      });
    }
    if (prior && prior === 'running' && update.state !== 'running') {
      event(session, update.state === 'lost' ? 'terminal_lost' : 'terminal_finished', {
        terminalId: update.terminalId,
        code: update.code,
        reason: update.reason,
      });
    }
    if (changed) await save();
    return record;
  }

  function monitorTerminal(session, terminalId) {
    if (terminalMonitors.has(terminalId)) return;
    const promise = (async () => {
      while (!isClosing()) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        try {
          const update = await runners.execute(runnerFor(session), {
            action: 'terminal_status',
            workspace: session.workspace.path,
            terminalId,
          });
          await recordTerminal(session, update);
          if (update.state !== 'running') return;
        } catch (error) {
          const record = sessionTerminal(session, terminalId);
          record.state = 'lost';
          record.reason = 'terminal_connection_lost';
          record.endedAt = Date.now();
          terminalControls.delete(terminalId);
          event(session, 'terminal_lost', { terminalId, message: error.message });
          await save();
          return;
        }
      }
    })().finally(() => terminalMonitors.delete(terminalId));
    terminalMonitors.set(terminalId, promise);
  }

  function sessionCommand(session, commandId) {
    if (typeof commandId !== 'string' || !/^[a-f0-9-]{36}$/.test(commandId)) {
      throw new Error('Invalid command ID.');
    }
    const command = (session.commands ?? []).find((item) => item.commandId === commandId);
    if (!command) {
      throw new Error(
        'Command does not belong to this conversation or its retained record expired.',
      );
    }
    return command;
  }

  function commandStatus(session, commandId) {
    const command = sessionCommand(session, commandId);
    return {
      commandId: command.commandId,
      command: command.command,
      lifetime: command.lifetime,
      state: command.state,
      code: command.code,
      signal: command.signal,
      reason: command.reason,
      error: command.error,
      startedAt: command.startedAt,
      endedAt: command.endedAt,
      retainedBytes: command.retainedBytes,
      output: command.output,
      truncated: command.truncated,
    };
  }

  async function readCommandOutput(session, commandId, cursor = 0) {
    const command = sessionCommand(session, commandId);
    if (!command.retainedBytes) return { text: '', cursor: 0, hasMore: false, size: 0 };
    return commandLogs.read(commandId, cursor);
  }

  async function sendCommandInput(session, commandId, input, close = false) {
    const command = sessionCommand(session, commandId);
    const control = commandControls.get(commandId);
    if (command.state !== 'running' || !control || control.sessionId !== session.id)
      throw new Error('Command is no longer controllable. Its worker may have disconnected.');
    if (typeof input !== 'string' || !input.length || Buffer.byteLength(input) > 8192)
      throw new Error('Command input must be 1-8192 bytes.');
    return runners.execute(runnerFor(session), {
      action: 'command_input',
      workspace: session.workspace.path,
      commandId,
      input,
      close,
    });
  }

  async function stopCommand(session, commandId) {
    const command = sessionCommand(session, commandId);
    const control = commandControls.get(commandId);
    if (!['running', 'stopping'].includes(command.state)) return commandStatus(session, commandId);
    if (!control || control.sessionId !== session.id) {
      throw new Error('Command is no longer controllable. Its worker may have disconnected.');
    }
    await control.stop();
    for (
      let attempt = 0;
      attempt < 100 && ['running', 'stopping'].includes(command.state);
      attempt++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (['running', 'stopping'].includes(command.state)) {
      throw new Error(
        'Stop was requested but confirmed exit has not arrived. Inspect this command before retrying.',
      );
    }
    return commandStatus(session, commandId);
  }

  async function commandProgress(session, args, update, stop) {
    const prior = (session.commands ?? []).find(
      (item) => item.commandId === update.commandId,
    )?.state;
    session.commands ??= [];
    let record = session.commands.find((item) => item.commandId === update.commandId);
    if (record && record.cursor === update.cursor && record.state === update.state) return;
    if (!record) {
      while (session.commands.length >= 30) {
        const old = session.commands.shift();
        await commandLogs.remove(old.commandId);
        commandControls.delete(old.commandId);
      }
      record = {
        commandId: update.commandId,
        callId: session.inFlightTool?.callId,
        agentSessionId: session.currentAgentSessionId,
        command: args.command,
      };
      session.commands.push(record);
    }
    if (update.chunks?.length) await commandLogs.append(update.commandId, update.chunks);
    const { chunks, ...snapshot } = update;
    Object.assign(record, snapshot);
    if (['running', 'stopping'].includes(update.state)) {
      commandControls.set(update.commandId, { sessionId: session.id, stop });
    } else {
      commandControls.delete(update.commandId);
    }
    if (prior && !['exited', 'lost'].includes(prior) && ['exited', 'lost'].includes(update.state)) {
      event(session, update.state === 'lost' ? 'command_lost' : 'command_finished', {
        commandId: update.commandId,
        code: update.code,
        reason: update.reason,
      });
    }
    await save();
  }

  async function tool(session, name, args, signal, execute = runners.execute.bind(runners)) {
    let activeId;
    let secrets = {};
    try {
      const extension = extensionTool?.(session, name);
      // A remote server installed on another runner, or any remote sign-in server, is reached
      // through the plugin's runner with no folder, so the session needs neither.
      const elsewhere = extension?.extension.adapter === 'plugin-mcp' ? pluginRunner(extension.extension.pluginId) : undefined;
      const pluginHost = elsewhere && (extension.extension.remote || elsewhere.id !== session.runnerId) ? elsewhere : undefined;
      if (pluginHost)
        return await runners.pluginStore(pluginHost, {
          operation: 'call',
          name: extension.extension.id,
          digest: extension.extension.revision,
          server: extension.extension.server,
          tool: extension.extension.tool,
          args,
          // The chat's person signs in to remote plugin servers; their token is added on the way out.
          as: { pluginId: extension.extension.pluginId, principal: session.executionPrincipal },
        });
      const access = executionAccess(session);
      const restriction = executionPolicy.toolRestriction(session, name);
      if (restriction) throw new Error(restriction);
      if (
        access.grant.profileId === 'inspect' &&
        (!access.execution || !executionPolicy.supports(runnerFor(session), 'inspect'))
      )
        throw new Error('Inspection requires a compatible assigned runner.');
      // Project secrets reach shell commands as environment variables; their
      // values are masked in everything that comes back, before it is kept or shown.
      secrets = secretsFor(session, runnerFor(session));
      const secretEnv =
        !extension && ['shell', 'start_command'].includes(name) && Object.keys(secrets).length
          ? { secretEnv: secrets }
          : {};
      // A plugin's own MCP server is started from its pinned files on the runner, in the session's folder.
      const result = extension?.extension.adapter === 'plugin-mcp'
        ? await runners.pluginStore(runnerFor(session), {
            operation: 'call',
            name: extension.extension.id,
            digest: extension.extension.revision,
            server: extension.extension.server,
            tool: extension.extension.tool,
            args,
            workingDirectory: posix.resolve(session.workspace.path, session.workingDirectory ?? '.'),
            // The chat's person signs in to remote plugin servers; their token is added on the way out.
            as: { pluginId: extension.extension.pluginId, principal: session.executionPrincipal },
          })
        : await execute(
        runnerFor(session),
        extension
          ? {
              action: 'extension',
              workspace: session.workspace.path,
              workingDirectory: session.workingDirectory,
              extension: extension.extension,
              adapter: extension.extension.adapter,
              tool: extension.id,
              args,
              accessMode: access.accessMode,
              execution: access.execution,
              executionProfile: access.grant.profileId,
            }
          : {
              action: 'tool',
              workspace: session.workspace.path,
              workingDirectory: session.workingDirectory,
              name,
              args,
              accessMode: access.accessMode,
              execution: access.execution,
              executionProfile: access.grant.profileId,
              ...secretEnv,
            },
        signal,
        async (update, stop) => {
          activeId = update.commandId;
          await commandProgress(session, args, redactSecrets(update, secrets), stop);
        },
      );
      return redactSecrets(result, secrets);
    } catch (error) {
      if (
        runnerFor(session).kind === 'ssh' &&
        ['write_file', 'apply_patch', 'shell'].includes(name)
      ) {
        await placement.uncertain(
          session,
          'Remote mutation outcome is uncertain. Inspect the original runner before continuing.',
        );
      }
      if (error instanceof Error) error.message = redactSecrets(error.message, secrets);
      throw error;
    } finally {
      if (activeId && name !== 'start_command') {
        commandControls.delete(activeId);
        const record = session.commands.find((command) => command.commandId === activeId);
        if (record && record.state !== 'exited') {
          record.state = 'lost';
          record.reason = 'connection_or_execution_failed';
        }
      }
    }
  }

  async function command(session, input) {
    switch (input.action) {
      case 'readCommandOutput':
        sessionCommand(session, input.commandId);
        return commandLogs.read(input.commandId, input.cursor ?? 0);
      case 'stopCommand':
        return stopCommand(session, input.commandId);
      case 'openTerminal': {
        if (!session.workspace || !session.runnerId)
          throw new Error('Assign a workspace before opening a terminal.');
        if (session.assignment?.state === 'uncertain')
          throw new Error('Confirm what happened on the original runner before opening a terminal.');
        const runner = runnerFor(session);
        const access = executionAccess(session, runner);
        if (!access.grant.envelope.process.terminal)
          throw new Error('These permissions don’t allow opening a terminal.');
        if (!runner.capabilities?.terminal)
          throw new Error(
            'Native terminal unavailable on this runner. Bubblewrap and tmux are required.',
          );
        const existing = activeTerminal(session);
        if (existing) {
          const control = terminalControls.get(existing.terminalId);
          if (!control?.connection)
            throw new Error(
              'The existing terminal is no longer attachable. Stop or reconcile it first.',
            );
          const status = await runners.execute(runner, {
            action: 'terminal_status',
            workspace: session.workspace.path,
            terminalId: existing.terminalId,
          });
          await recordTerminal(session, status);
          if (status.state === 'running') return { ...status, connection: control.connection };
        }
        const terminalCommand =
          input.command === undefined ? undefined : requiredText(input.command, 4000);
        const result = await runners.execute(runner, {
          action: 'terminal_start',
          workspace: session.workspace.path,
          workingDirectory: session.workingDirectory,
          command: terminalCommand,
          cols: input.cols ?? 120,
          rows: input.rows ?? 36,
          timeoutMs: input.timeoutMs ?? 4 * 60 * 60 * 1000,
          accessMode: access.accessMode,
          execution: access.execution,
          executionProfile: access.grant.profileId,
        });
        const connection = {
          ...result.connection,
          kind: runner.kind,
          ...(runner.kind === 'ssh' ? { host: runner.host } : {}),
        };
        await recordTerminal(session, {
          ...result,
          command: terminalCommand ?? 'interactive shell',
          connection,
        });
        event(session, 'terminal_started', { terminalId: result.terminalId, runnerId: runner.id });
        await save();
        monitorTerminal(session, result.terminalId);
        return { ...result, connection };
      }
      case 'terminalStatus': {
        const terminal = sessionTerminal(session, input.terminalId);
        if (terminal.state !== 'running') return terminal;
        const result = await runners.execute(runnerFor(session), {
          action: 'terminal_status',
          workspace: session.workspace.path,
          terminalId: terminal.terminalId,
        });
        await recordTerminal(session, result);
        return result;
      }
      case 'terminalConnection': {
        const terminal = sessionTerminal(session, input.terminalId);
        if (terminal.state !== 'running') throw new Error('Terminal is no longer running.');
        const control = terminalControls.get(terminal.terminalId);
        if (!control?.connection || control.sessionId !== session.id)
          throw new Error('Terminal connection is unavailable.');
        return { ...terminal, connection: control.connection };
      }
      case 'readTerminalOutput': {
        const terminal = sessionTerminal(session, input.terminalId);
        return runners.execute(runnerFor(session), {
          action: 'terminal_read',
          workspace: session.workspace.path,
          terminalId: terminal.terminalId,
          cursor: input.cursor ?? 0,
          ...(input.raw === true ? { raw: true } : {}),
        });
      }
      case 'writeTerminal': {
        const terminal = sessionTerminal(session, input.terminalId);
        if (terminal.state !== 'running') throw new Error('Terminal is no longer running.');
        if (typeof input.input !== 'string' || !input.input || input.input.length > 4096)
          throw new Error('Send between 1 and 4,096 characters to the terminal.');
        return runners.execute(runnerFor(session), {
          action: 'terminal_input',
          workspace: session.workspace.path,
          terminalId: terminal.terminalId,
          input: input.input,
        });
      }
      case 'resizeTerminal': {
        const terminal = sessionTerminal(session, input.terminalId);
        if (terminal.state !== 'running') return terminal;
        return runners.execute(runnerFor(session), {
          action: 'terminal_resize',
          workspace: session.workspace.path,
          terminalId: terminal.terminalId,
          cols: input.cols,
          rows: input.rows,
        });
      }
      case 'stopTerminal': {
        const terminal = sessionTerminal(session, input.terminalId);
        if (terminal.state !== 'running') return terminal;
        const result = await runners.execute(runnerFor(session), {
          action: 'terminal_stop',
          workspace: session.workspace.path,
          terminalId: terminal.terminalId,
        });
        await recordTerminal(session, result);
        terminalControls.delete(terminal.terminalId);
        return result;
      }
      default:
        throw new Error(`Unsupported session execution command: ${input.action}`);
    }
  }

  function previewRunner(session) {
    const runner = runnerFor(session);
    if (executionAccess(session, runner).accessMode !== 'trusted')
      throw new Error('Previews need a runner with full access.');
    return runner;
  }

  async function readGuidance(session, signal) {
    if (!session.workspace || !['running', 'released'].includes(session.assignment?.state))
      throw new Error('Guidance requires a current, reconciled workspace assignment.');
    const access = executionAccess(session);
    if (access.grant.approval.reads !== 'allow')
      throw new Error('Execution grant denies guidance reads.');
    return runners.execute(
      runnerFor(session),
      {
        action: 'workspace_guidance',
        workspace: session.workspace.path,
        execution: access.execution,
        executionProfile: access.grant.profileId,
        accessMode: access.accessMode,
      },
      signal,
    );
  }
  return {
    descriptor: session => executionAccess(session).execution,
    /** Names of the project secrets this session's shell commands get. */
    secretNames: (session) =>
      session.workspace && session.runnerId ? Object.keys(secretsFor(session, runnerFor(session))).sort() : [],
    readGuidance,
    activeTerminal,
    concurrentWorkspaceExecution,
    commandStatus,
    readCommandOutput,
    sendCommandInput,
    tool,
    // An app the person started in their terminal listens on the runner's loopback only when
    // the terminal runs directly on the computer; a contained terminal has no network.
    assertPreview: (session) => void previewRunner(session),
    preview(session, request) {
      return runners.execute(previewRunner(session), {
        ...request,
        action: 'preview_fetch',
        workspace: session.workspace.path,
        accessMode: 'trusted',
      });
    },
    // A service the runner's owner declared beside the runner, such as a system viewer. It
    // isn't started from the workspace, so it doesn't follow the terminal's authority.
    service(session, request) {
      return runners.execute(runnerFor(session), {
        ...request,
        action: 'service_fetch',
        workspace: session.workspace.path,
      });
    },
    /** Code's language servers, with the authority the workspace's terminal has. */
    languageServer(session, request) {
      const runner = runnerFor(session);
      const target = { ...request, workspace: session.workspace.path };
      if (request.action !== 'language_start') return runners.execute(runner, target);
      const access = executionAccess(session, runner);
      if (!access.grant.envelope.process.terminal)
        throw new Error('These permissions don’t allow running language servers.');
      return runners.execute(runner, {
        ...target,
        accessMode: access.accessMode,
        ...(session.workingDirectory ? { workingDirectory: session.workingDirectory } : {}),
      });
    },
    /** Commit, push and Data queries in a code workspace, which the runner runs as the person, not in the sandbox. */
    asPerson: (session, request) =>
      runners.execute(runnerFor(session), { ...request, workspace: session.workspace.path }),
    stopCommand,
    handles: (action) => commandActions.has(action),
    command,
    close: () => Promise.allSettled([...terminalMonitors.values()]),
  };
}
