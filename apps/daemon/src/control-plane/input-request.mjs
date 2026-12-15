import { checkFormValues, normalizeFormFields } from '../modules/workflows/index.mjs';

const plain = (value, max, what) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(value))
    throw new Error(`${what} must be plain text up to ${max} characters.`);
  return value.trim();
};

/**
 * An agent's request_input arguments as the form a person answers: a message, fields, outcome
 * buttons (the last is the primary one) and, optionally, something to work in while the agent waits.
 */
export function normalizeInputRequest(args, { browserOpen = false } = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('request_input needs a message.');
  const unknown = Object.keys(args).filter((key) => !['message', 'fields', 'outcomes', 'show'].includes(key));
  if (unknown.length) throw new Error(`request_input does not take ${unknown.join(', ')}.`);
  const message = plain(args.message, 4000, 'message');
  if (args.show !== undefined && args.show !== 'browser') throw new Error('show can only be "browser".');
  if (args.show === 'browser' && !browserOpen) throw new Error('The browser is closed. Open the page first.');
  const fields =
    args.fields === undefined
      ? args.show ? [] : [{ id: 'answer', label: 'Your answer', type: 'text', required: true, minLength: 0, maxLength: 4000 }]
      : normalizeFormFields(args.fields, { owner: 'request_input', max: 10 });
  if (args.outcomes !== undefined && (!Array.isArray(args.outcomes) || args.outcomes.length < 1 || args.outcomes.length > 4))
    throw new Error('request_input takes one to four outcomes.');
  const ids = new Set();
  const outcomes = (args.outcomes ?? [{ id: 'send', label: 'Send' }]).map((outcome) => {
    if (!outcome || typeof outcome !== 'object' || typeof outcome.id !== 'string' || !/^[\w-]{1,40}$/.test(outcome.id) || ids.has(outcome.id))
      throw new Error('Each outcome needs a unique id of letters, digits, _ or -.');
    ids.add(outcome.id);
    return { id: outcome.id, label: plain(outcome.label, 40, 'An outcome label') };
  });
  return { message, fields, outcomes, ...(args.show ? { show: args.show } : {}) };
}

/** The person's answer, checked against the request; required fields apply to the primary outcome only. */
export function checkInputAnswer(request, { outcome, values }) {
  const primary = request.outcomes.at(-1).id;
  const chosen = outcome ?? primary;
  if (!request.outcomes.some((value) => value.id === chosen)) throw new Error('Choose one of the offered outcomes.');
  return { outcome: chosen, values: checkFormValues(request.fields, values ?? {}, { required: chosen === primary }) };
}
