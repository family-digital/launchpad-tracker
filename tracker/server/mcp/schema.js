// A tool's arguments checked against its `inputSchema` before it runs, pure, in words a model can
// correct itself from (MCP's "tool execution errors"). The part of JSON Schema the tools' schemas
// use, and no more: an object's `properties`, `required`, `additionalProperties: false` and
// `minProperties`; a value's `type` (`object` or `string`), `enum`, `minLength`, `maxLength` and
// `pattern` (whose `description` says the form in words). The Tracker's calls check every value
// again, as they check anyone's.

const TYPE_WORDS = { object: 'an object', string: 'text' };

const typeOk = (type, value) => (type === 'object' ? Boolean(value) && typeof value === 'object' && !Array.isArray(value) : typeof value === type);

/** Why `value` (the argument `name`) doesn't fit `schema`, in words, or null when it does. */
function valueRefusal(schema, value, name) {
  if (schema.type && !typeOk(schema.type, value)) return `${name} must be ${TYPE_WORDS[schema.type]}.`;
  if (schema.enum && !schema.enum.includes(value)) return `${name} must be one of ${schema.enum.join(', ')}.`;
  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) return `${name} can’t be empty.`;
    if (schema.maxLength !== undefined && length > schema.maxLength) return `${name} must be at most ${schema.maxLength} characters.`;
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) return `${name} must be ${schema.description}.`;
  }
  if (schema.type === 'object') return objectRefusal(schema, value, name);
  return null;
}

/** Why the object `value` doesn't fit `schema`: an argument it doesn't take, one missing, or one that is wrong. */
function objectRefusal(schema, value, name) {
  const properties = schema.properties ?? {};
  const names = Object.keys(value);
  if (schema.additionalProperties === false) {
    const extra = names.find((n) => !Object.hasOwn(properties, n));
    if (extra !== undefined) return `${extra} isn’t one it takes${Object.keys(properties).length ? `; it takes ${Object.keys(properties).join(', ')}` : ': it takes none'}.`;
  }
  // The tools ask `minProperties: 1` alone: a change names a field at least.
  if (schema.minProperties !== undefined && names.length < schema.minProperties) return `${name} must name at least one field.`;
  const missing = (schema.required ?? []).find((n) => value[n] === undefined);
  if (missing !== undefined) return `${missing} is needed.`;
  for (const n of names) {
    if (!Object.hasOwn(properties, n)) continue;
    const wrong = valueRefusal(properties[n], value[n], n);
    if (wrong) return wrong;
  }
  return null;
}

/** Why a tool's `args` don't fit its `inputSchema`, in a sentence, or null when they do. */
export const argumentsRefusal = (inputSchema, args) => valueRefusal(inputSchema, args, 'The arguments');
