const commands = ['createConversation', 'updateChat', 'deleteChat'];
const sessionCommands = [
  'linkTicket',
  'requestExecution',
  'releaseTicket',
  'rememberContext',
  'sendMessage',
  'editMessage',
  'rewindChat',
  'discardMessage',
  'resumeSession',
];

/** Conversation creation and ticket/context operations after lease authorization. */
export function createConversationModule({ conversations, messaging }) {
  return {
    id: 'conversations',
    commands,
    sessionCommands,
    snapshot({ scope } = {}) {
      const value = conversations.snapshot();
      if (!scope) return value;
      const projectIds = new Set(scope.projectIds);
      return {
        conversations: value.conversations.filter((conversation) =>
          projectIds.has(conversation.projectId),
        ),
      };
    },
    command(command) {
      if (command.action === 'updateChat') return conversations.update(command);
      if (command.action === 'deleteChat') return conversations.remove(command);
      return conversations.create(command);
    },
    sessionCommand(session, command) {
      if (['sendMessage', 'editMessage', 'rewindChat', 'discardMessage', 'resumeSession'].includes(command.action))
        return messaging.command(session, command);
      return conversations.action(session, command);
    },
  };
}
