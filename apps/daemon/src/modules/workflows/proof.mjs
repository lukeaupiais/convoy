/**
 * Proof of work: for each thing a ticket asked for (an ask), the evidence Convoy itself
 * recorded that the change does it. Agents say which recorded evidence proves which ask; they
 * cannot supply evidence of their own. See docs/proof-of-work-spec.md.
 */

export const PROOF_LIMITS = { asks: 12, askChars: 300, evidence: 8, screens: 24, rows: 20, cells: 4, cellChars: 200, note: 600, output: 3000 };
const STATUSES = ['proven', 'not_proven', 'failed'];
const ATTENTION = ['read_closely', 'skim', 'glance'];

const clean = (line) => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').trim();
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const unique = (lines) => [...new Set(lines.map((line) => cut(clean(line), PROOF_LIMITS.askChars)).filter(Boolean))].slice(0, PROOF_LIMITS.asks);

/** Bullet lines under a heading named "Acceptance criteria", up to the next heading of any level. */
export function acceptanceCriteria(text = '') {
  const lines = String(text).split('\n');
  const start = lines.findIndex((line) => /^\s*#{1,6}\s*acceptance criteria\s*:?\s*$/i.test(line) || /^\s*\**acceptance criteria\**\s*:\s*$/i.test(line));
  if (start < 0) return [];
  const section = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*#{1,6}\s/.test(line)) break;
    if (/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line)) section.push(line);
  }
  return unique(section);
}

/** The asks in a ticket description: its acceptance criteria, otherwise its checkbox lines. */
export function ticketAsks(description = '') {
  const criteria = acceptanceCriteria(description);
  if (criteria.length) return criteria;
  return unique(String(description).split('\n').filter((line) => /^\s*[-*+]\s+\[[ xX]\]\s+\S/.test(line)));
}

/** A fresh proof: asks from the ticket, else the plan's brief, else written by the agent. */
export function startProof({ description, brief } = {}) {
  const fromTicket = ticketAsks(description);
  const fromBrief = fromTicket.length ? [] : acceptanceCriteria(brief);
  const texts = fromTicket.length ? fromTicket : fromBrief;
  return {
    source: fromTicket.length ? 'ticket' : fromBrief.length ? 'brief' : 'agent',
    asks: texts.map((text) => ({ text, status: 'not_proven', evidence: [] })),
    files: [],
  };
}

const text = (value, name, max) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required.`);
  if (value.length > max) throw new Error(`${name} is longer than ${max} characters.`);
  return value.trim();
};

/** The latest finished run of a command, which must be one Convoy ran itself in this run. */
export function recordedCommand(checks = [], command) {
  const run = [...checks].reverse().find((check) => check.command === command);
  if (!run) throw new Error(`Convoy has no record of running "${command}" in this run. Run it with the shell tool first.`);
  if (run.concurrent) throw new Error(`"${command}" ran while other work was changing files. Run it again.`);
  return run;
}

/** Checks evidence items and resolves commands and tables from Convoy's own command records. */
function evidenceItems(evidence = [], checks) {
  if (!Array.isArray(evidence) || evidence.length > PROOF_LIMITS.evidence) throw new Error(`evidence takes up to ${PROOF_LIMITS.evidence} items.`);
  return evidence.map((item) => {
    if (item?.kind === 'screen') return { kind: 'screen', caption: text(item.caption, 'caption', 200) };
    if (item?.kind === 'command') {
      const run = recordedCommand(checks, text(item.command, 'command', 2000));
      return { kind: 'command', command: run.command, code: run.code, output: String(run.output ?? '').slice(-PROOF_LIMITS.output), at: run.at };
    }
    if (item?.kind === 'table') {
      const run = recordedCommand(checks, text(item.command, 'command', 2000));
      const width = item.columns?.length;
      if (!Array.isArray(item.columns) || !width || width > PROOF_LIMITS.cells) throw new Error(`A table has 1 to ${PROOF_LIMITS.cells} columns.`);
      if (!Array.isArray(item.rows) || !item.rows.length || item.rows.length > PROOF_LIMITS.rows) throw new Error(`A table has 1 to ${PROOF_LIMITS.rows} rows.`);
      return {
        kind: 'table',
        command: run.command,
        columns: item.columns.map((cell) => text(cell, 'column', 60)),
        rows: item.rows.map((row) => {
          if (!Array.isArray(row?.cells) || row.cells.length !== width || typeof row.ok !== 'boolean')
            throw new Error('Each row has one cell per column and ok true or false.');
          return { cells: row.cells.map((cell) => cut(String(cell), PROOF_LIMITS.cellChars)), ok: row.ok };
        }),
      };
    }
    throw new Error('Evidence kind is screen, command or table.');
  });
}

/**
 * Checks a record_proof call and returns what to capture. Screens are taken by the caller,
 * since only it holds the browser; everything else is resolved from Convoy's own records.
 */
export function planProof(proof, args, { checks = [] } = {}) {
  if (!args || typeof args !== 'object') throw new Error('record_proof needs an ask or files.');
  if (args.ask === undefined && args.files === undefined) return { list: true };
  if (args.files !== undefined) {
    if (args.ask !== undefined) throw new Error('Record files and an ask in separate calls.');
    if (!Array.isArray(args.files) || args.files.length > 30) throw new Error('files takes up to 30 files.');
    return {
      files: args.files.map((file) => {
        if (!ATTENTION.includes(file?.attention)) throw new Error(`attention is one of ${ATTENTION.join(', ')}.`);
        return { path: text(file.path, 'path', 300), attention: file.attention, reason: text(file.reason, 'reason', 200) };
      }),
    };
  }
  const index = args.ask - 1;
  if (!Number.isInteger(index) || index < 0) throw new Error('ask is the ask’s number, from 1.');
  if (args.challenge !== undefined) return planChallenge(proof, index, args, checks);
  if (index > proof.asks.length || (index === proof.asks.length && (proof.source !== 'agent' || !args.askText)))
    throw new Error(`There are ${proof.asks.length} asks. ${proof.source === 'agent' ? 'Add the next one with askText.' : 'Use one of their numbers.'}`);
  if (args.askText !== undefined && proof.source !== 'agent') throw new Error('These asks come from the ticket. Don’t reword them.');
  if (index >= PROOF_LIMITS.asks) throw new Error(`A change keeps up to ${PROOF_LIMITS.asks} asks.`);
  if (!STATUSES.includes(args.status)) throw new Error(`status is one of ${STATUSES.join(', ')}.`);
  const note = args.note === undefined ? undefined : text(args.note, 'note', PROOF_LIMITS.note);
  if (args.status !== 'proven' && !note) throw new Error('Say why in note when an ask isn’t proven.');
  const items = evidenceItems(args.evidence, checks);
  if (args.status === 'proven' && !items.some((item) => item.kind !== 'table'))
    throw new Error('A proven ask needs a screen or a command Convoy ran. Convoy doesn’t tick an ask on your word.');
  let lines;
  if (args.lines !== undefined) {
    const { path, from, to } = args.lines ?? {};
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) throw new Error('lines needs from and to, with from ≤ to.');
    lines = { path: text(path, 'lines.path', 300), from, to };
  }
  const screens = items.filter((item) => item.kind === 'screen').length;
  const kept = proof.asks.reduce((sum, ask, i) => sum + (i === index ? 0 : ask.evidence.filter((item) => item.kind === 'screen').length), 0);
  if (kept + screens > PROOF_LIMITS.screens) throw new Error(`A change keeps up to ${PROOF_LIMITS.screens} screens.`);
  return {
    index,
    ask: {
      text: args.askText ? text(args.askText, 'askText', PROOF_LIMITS.askChars) : proof.asks[index].text,
      status: args.status,
      evidence: items,
      ...(lines ? { lines } : {}),
      ...(note ? { note } : {}),
    },
  };
}

/** A try at breaking an ask that was proven: what was tried, whether the ask held, and the evidence. */
function planChallenge(proof, index, args, checks) {
  const ask = proof.asks[index];
  if (!ask) throw new Error(`There are ${proof.asks.length} asks. Use one of their numbers.`);
  if (ask.status !== 'proven') throw new Error('Only a proven ask can be challenged.');
  const { held, tried } = args.challenge ?? {};
  if (typeof held !== 'boolean') throw new Error('challenge.held is true when the ask survived, false when you broke it.');
  const items = evidenceItems(args.evidence, checks);
  if (!items.some((item) => item.kind !== 'table'))
    throw new Error('A challenge needs a screen or a command Convoy ran, so the reviewer can see what you tried.');
  const screens = proof.asks.reduce((sum, value) => sum + [...value.evidence, ...(value.challenges ?? []).flatMap((c) => c.evidence)].filter((item) => item.kind === 'screen').length, 0);
  if (screens + items.filter((item) => item.kind === 'screen').length > PROOF_LIMITS.screens) throw new Error(`A change keeps up to ${PROOF_LIMITS.screens} screens.`);
  return { index, challenge: { held, tried: text(tried, 'challenge.tried', PROOF_LIMITS.askChars), evidence: items } };
}

/** Stores a planned ask, with the change's digest so an edit afterwards marks it stale. */
export function applyProof(proof, plan, { digest, at, model }) {
  if (plan.list) return { source: proof.source, of: proof.asks.length };
  if (plan.files) {
    proof.files = plan.files;
    return { files: proof.files.length };
  }
  if (plan.challenge) {
    const ask = proof.asks[plan.index];
    ask.challenges = [...(ask.challenges ?? []), { ...plan.challenge, ...(model ? { model } : {}), ...(digest ? { digest } : {}), at }].slice(-3);
    if (!plan.challenge.held) {
      ask.status = 'failed';
      ask.note = `The second model broke this: ${plan.challenge.tried}`;
    }
    return { ask: plan.index + 1, held: plan.challenge.held, status: ask.status };
  }
  proof.asks[plan.index] = { ...plan.ask, ...(digest ? { digest } : {}), at };
  const proven = proof.asks.filter((ask) => ask.status === 'proven').length;
  return { ask: plan.index + 1, status: plan.ask.status, proven, of: proof.asks.length };
}

/** A person says they checked an ask themselves. It stays unproven; their check is recorded beside it. */
export function confirmAsk(proof, number, { actor, at }) {
  if (!Number.isInteger(number)) throw new Error('ask is the ask’s number, from 1.');
  const ask = proof?.asks?.[number - 1];
  if (!ask) throw new Error('That ask doesn’t exist.');
  if (ask.status === 'proven') throw new Error('This ask is already proven.');
  ask.checkedBy = { userId: cut(String(actor ?? 'unknown'), 120), at };
  return ask;
}
