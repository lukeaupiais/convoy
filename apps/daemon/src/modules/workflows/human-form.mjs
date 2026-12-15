import { humanFormSchema, validateActivityValue } from './activity-data.mjs';

const safeFieldId = (value) =>
  typeof value === 'string' && /^[\w-]{1,80}$/.test(value) && !['__proto__', 'prototype', 'constructor'].includes(value);

/** The form fields a person fills in, shared by workflow human steps and agents' input requests. */
export function normalizeFormFields(fields, { owner, max }) {
  if (!Array.isArray(fields) || fields.length > max) throw new Error(`${owner}: a form has at most ${max} fields.`);
  const fieldIds = new Set();
  return fields.map((field) => {
    if (!field || typeof field !== 'object' || Array.isArray(field) || !safeFieldId(field.id) || fieldIds.has(field.id) ||
        typeof field.label !== 'string' || !field.label.trim() || field.label.length > 100 ||
        !['text', 'number', 'boolean', 'choice', 'date'].includes(field.type) || typeof field.required !== 'undefined' && typeof field.required !== 'boolean')
      throw new Error(`${owner}: form fields require unique safe IDs, labels and supported types.`);
    fieldIds.add(field.id);
    const result = { id: field.id, label: field.label.trim(), type: field.type, ...(field.required ? { required: true } : {}) };
    if (field.type === 'text') {
      const minLength = field.minLength ?? 0, maxLength = field.maxLength ?? 2000;
      if (!Number.isInteger(minLength) || minLength < 0 || !Number.isInteger(maxLength) || maxLength < minLength || maxLength > 4000)
        throw new Error(`${owner}: invalid text bounds for ${field.id}.`);
      result.minLength = minLength; result.maxLength = maxLength;
    } else if (field.type === 'number') {
      if (field.minimum !== undefined && !Number.isFinite(field.minimum) || field.maximum !== undefined && !Number.isFinite(field.maximum) ||
          field.minimum !== undefined && field.maximum !== undefined && field.minimum > field.maximum)
        throw new Error(`${owner}: invalid numeric bounds for ${field.id}.`);
      if (field.minimum !== undefined) result.minimum = field.minimum;
      if (field.maximum !== undefined) result.maximum = field.maximum;
    } else if (field.type === 'choice') {
      if (!Array.isArray(field.options) || field.options.length < 1 || field.options.length > 32) throw new Error(`${owner}: choice ${field.id} needs one to 32 options.`);
      const seen = new Set(); result.options = field.options.map(option => {
        if (!option || typeof option.value !== 'string' || !option.value || option.value.length > 120 || seen.has(option.value) ||
            typeof option.label !== 'string' || !option.label.trim() || option.label.length > 100)
          throw new Error(`${owner}: invalid choice option for ${field.id}.`);
        seen.add(option.value); return { value: option.value, label: option.label.trim() };
      });
    } else if (field.options !== undefined || field.minLength !== undefined || field.maxLength !== undefined || field.minimum !== undefined || field.maximum !== undefined)
      throw new Error(`${owner}: field ${field.id} has bounds that do not match its type.`);
    return result;
  });
}

/** Checks a person's values against the form; `required: false` lets a non-primary choice leave fields empty. */
export function checkFormValues(fields, values, { required = true } = {}) {
  const schema = humanFormSchema({ humanTask: { form: { fields } } });
  const checked = validateActivityValue(values ?? {}, required ? schema : { ...schema, required: [] });
  for (const field of fields) if (field.type === 'date' && Object.hasOwn(checked, field.id) &&
      (typeof checked[field.id] !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(checked[field.id]) ||
        Number.isNaN(Date.parse(`${checked[field.id]}T00:00:00Z`)) || new Date(`${checked[field.id]}T00:00:00Z`).toISOString().slice(0, 10) !== checked[field.id]))
    throw new Error(`${field.label}: enter a valid date.`);
  if (Buffer.byteLength(JSON.stringify(checked)) > 16_000) throw new Error('The answer is too large.');
  return checked;
}
