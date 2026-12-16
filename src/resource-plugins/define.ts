import { isHexColor } from '../graph/colors.ts';
import type { JsonObject, ResourceField, ResourceFields, ResourcePluginDefinition } from './types.ts';

/** Copy defaults once when creating a draft/launch; never overwrite explicit input. */
export function fieldDefaults(fields: ResourceFields = {}, project?: { workingDirectory?: string }, input: JsonObject = {}): JsonObject {
  const data = { ...input };
  for (const [key, field] of Object.entries(fields)) {
    if (data[key] !== undefined) continue;
    const value = (field.fromProject ? project?.[field.fromProject] || undefined : undefined) ?? field.default;
    if (value !== undefined) data[key] = typeof value === 'object' ? [...value] : value;
  }
  return data;
}

/** The owning creator resolves inherited fields when freezing its launch, not
 * during transport validation: a retry must not read a new project directory. */
export function validateCreationFields(fields: ResourceFields, data: JsonObject): boolean {
  return validateFields(Object.fromEntries(Object.entries(fields).map(([key, field]) =>
    [key, field.fromProject && data[key] === undefined ? { ...field, required: false } : field])), data);
}

/** A small declarative form vocabulary, not an arbitrary schema execution engine. */
export function validateFields(fields: ResourceFields, data: JsonObject): boolean {
  return Object.entries(fields).every(([key, field]) => fieldAccepts(field, Object.hasOwn(data, key) ? data[key] : undefined));
}

function fieldAccepts(field: ResourceField, value: JsonObject[string] | undefined): boolean {
  if (value === undefined) return !field.required;
  if (field.kind === 'boolean') return typeof value === 'boolean';
  if (field.kind === 'multiselect') return Array.isArray(value) && new Set(value).size === value.length
    && value.every(entry => typeof entry === 'string' && field.options?.includes(entry));
  if (field.kind === 'number') return typeof value === 'number' && Number.isFinite(value)
    && (!field.integer || Number.isSafeInteger(value))
    && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max);
  if (typeof value !== 'string' || (field.required && !value.trim())) return false;
  if (field.kind === 'select' && !field.optionsSource && !field.options?.includes(value) && !(field.customColor && isHexColor(value))) return false;
  if (field.pattern && !new RegExp(field.pattern).test(value)) return false;
  if (field.kind === 'url' && value) {
    try { if (!['https:', 'http:'].includes(new URL(value).protocol)) return false; }
    catch { return false; }
  }
  return true;
}

const fieldType = (field: ResourceField) => field.kind === 'number' ? field.integer ? 'integer' : 'number' : field.kind === 'boolean' ? 'true or false' : field.kind === 'url' ? 'http(s) URL' : field.kind === 'multiselect' ? 'list' : 'text';
function fieldRule(field: ResourceField): string {
  if (field.kind === 'number') return [field.integer ? 'an integer' : 'a number', ...(field.min !== undefined ? [`of at least ${field.min}`] : []), ...(field.max !== undefined ? [`of at most ${field.max}`] : [])].join(' ');
  if (field.kind === 'boolean') return 'true or false';
  if (field.kind === 'url') return 'an http(s) URL';
  if (field.options?.length && !field.optionsSource) return `${field.kind === 'multiselect' ? 'a list of' : 'one of'} ${field.options.join(', ')}`;
  return `text${field.required ? ' that is not empty' : ''}${field.pattern ? ` matching ${field.pattern}` : ''}`;
}
/** Why data does not fit an item type: what is wrong with its URL, or each field that is missing, unknown or wrong; then the shape the type takes. */
export function dataProblem(plugin: Pick<ResourcePluginDefinition, 'id' | 'fields' | 'providerData' | 'settingsData' | 'authorship' | 'creation'>, data: JsonObject, urlProblem?: string): string {
  const fields = plugin.fields ?? {}, entries = Object.entries(fields), byUrl = plugin.creation?.mode === 'url', list = (keys: string[]) => `${keys.slice(0, 10).map(key => `"${key.slice(0, 60)}"`).join(', ')}${keys.length > 10 ? ` and ${keys.length - 10} more` : ''}`;
  const known = new Set([...Object.keys(fields), ...(plugin.providerData ?? []), ...(plugin.settingsData ?? []), ...(plugin.authorship ? [plugin.authorship.field] : []), ...(byUrl ? ['url'] : [])]);
  const missing = entries.filter(([key, field]) => field.required && data[key] === undefined).map(([key]) => key), unknown = Object.keys(data).filter(key => !known.has(key));
  const problems = [...(urlProblem ? [urlProblem] : missing.length ? [`missing ${list(missing)}`] : []),
    ...entries.filter(([key, field]) => data[key] !== undefined && !fieldAccepts(field, data[key])).map(([key, field]) => `"${key}" must be ${fieldRule(field)}`),
    ...(unknown.length ? [`unknown field${unknown.length > 1 ? 's' : ''} ${list(unknown)}`] : [])];
  const required = entries.filter(([, field]) => field.required).map(([key, field]) => `${key} (${fieldType(field)}, required)`), optional = entries.filter(([, field]) => !field.required).map(([key]) => key);
  const shape = [...required, ...(optional.length ? [`optional ${optional.join(', ')}`] : []), ...(byUrl ? [`or { url } such as ${plugin.creation!.urlPlaceholder ?? 'https://…'}`] : [])].join(', ');
  return `${plugin.id} data is invalid: ${problems.join('; ') || 'its values do not fit together'}.${shape ? ` Expected ${shape}.` : ''}${byUrl ? ' workspace_plugins with the URL as input returns the data.' : ''}`;
}

/** JSON Schema is data, so neither UI nor MCP needs provider branches. */
export function fieldsSchema(fields: ResourceFields): JsonObject {
  return {
    type: 'object', additionalProperties: true,
    required: Object.entries(fields).filter(([, f]) => f.required).map(([key]) => key),
    properties: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, {
      type: field.kind === 'number' ? field.integer ? 'integer' : 'number' : field.kind === 'boolean' ? 'boolean' : field.kind === 'multiselect' ? 'array' : 'string',
      title: field.label,
      ...(field.kind === 'multiselect' ? { items: { type: 'string', enum: [...field.options ?? []] }, uniqueItems: true } : {}),
      ...(field.description ? { description: field.description } : {}),
      ...(field.kind === 'select' && !field.optionsSource ? field.customColor ? { anyOf: [{ enum: [...field.options!] }, { pattern: '^#[0-9a-fA-F]{6}$' }] as JsonObject[] } : { enum: [...field.options!] } : {}),
      ...(field.kind === 'url' ? { format: 'uri', pattern: '^https?://' } : {}),
      ...(field.required && ['text', 'url', 'select'].includes(field.kind) ? { minLength: 1 } : {}),
      ...(field.pattern ? { pattern: field.pattern } : {}),
      ...(field.min !== undefined ? { minimum: field.min } : {}),
      ...(field.max !== undefined ? { maximum: field.max } : {}),
    }])),
  };
}

export function defineResourcePlugin(
  definition: Omit<ResourcePluginDefinition, 'validateData' | 'fields'> & {
    fields: ResourceFields;
    validateData?: ResourcePluginDefinition['validateData'];
  },
): ResourcePluginDefinition {
  const { validateData, ...metadata } = definition;
  for (const field of Object.values(definition.fields)) {
    if (field.kind === 'multiselect') throw new Error('Multiselect fields are for settings sections');
    if (field.kind === 'select' && !field.optionsSource && !field.options?.length) throw new Error('Select fields need options');
    if (field.pattern) new RegExp(field.pattern);
  }
  return { ...metadata, validateData: data => validateFields(definition.fields, data) && (!validateData || validateData(data)) };
}

/** Fills a plugin's web link template from item data. Every part must be a present,
 * non-empty string or number and is encoded (`{field:digits}` keeps only its digits), except a template that is a single field,
 * which holds a whole URL. The result must stay an https URL. */
export function webLinkUrl(template: string | readonly string[], data: JsonObject): string | undefined {
  if (typeof template !== 'string') return template.map(each => webLinkUrl(each, data)).find(Boolean);
  let missing = false;
  const whole = /^\{[A-Za-z]\w*\}$/.test(template);
  const url = template.replace(/\{([A-Za-z][\w]*)(:digits)?\}/g, (_, field: string, digits?: string) => {
    const raw = data[field], value = digits && (typeof raw === 'string' || typeof raw === 'number') ? String(raw).replace(/\D/g, '') : raw;
    if ((typeof value !== 'string' || !value) && typeof value !== 'number') { missing = true; return ''; }
    return whole ? String(value) : encodeURIComponent(String(value));
  });
  if (missing) return undefined;
  try { return new URL(url).protocol === 'https:' ? url : undefined; } catch { return undefined; }
}
