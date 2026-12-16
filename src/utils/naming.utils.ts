import pluralize from 'pluralize';

/**
 * Sanitizes input string to prevent path traversal attacks
 * Called before any naming transformation
 */
function sanitizeInput(str: string): string {
  if (!str || typeof str !== 'string') {
    throw new Error('Invalid input: must be a non-empty string');
  }
  // Remove path traversal attempts and path separators
  return str
    .replace(/\.{2,}/g, '') // Remove consecutive dots
    .replace(/[\/\\]/g, '') // Remove path separators
    .replace(/[\x00-\x1f]/g, ''); // Remove control characters
}

export function toPascalCase(str: string): string {
  const sanitized = sanitizeInput(str);

  // Preserve existing identifier casing. Lowercasing the tail here turns
  // tenantId into Tenantid and silently changes generated domain contracts.
  if (/^[a-zA-Z][a-zA-Z0-9]*$/.test(sanitized)) {
    return sanitized.charAt(0).toUpperCase() + sanitized.slice(1);
  }

  return sanitized
    .split(/[-_ ]/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('');
}

export function toCamelCase(str: string): string {
  const pascal = toPascalCase(str);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

export function toKebabCase(str: string): string {
  const sanitized = sanitizeInput(str);
  return sanitized
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-') // Collapse multiple hyphens
    .replace(/^-|-$/g, '') // Trim leading/trailing hyphens
    .toLowerCase();
}

export function toSnakeCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
}

/**
 * The name with its indefinite article: "an invoice", "a payment", "a user",
 * "an hour". Decided by sound, so "u" names that start like "you" take "a".
 */
export function withArticle(name: string): string {
  const lower = name.trim().toLowerCase();
  const consonantSound = /^(?:uni|use|usu|uti|ura|uro|eu|ewe|one\b|once\b)/.test(lower);
  const silentH = /^(?:hour|honest|honou?r|heir)/.test(lower);
  const vowelSound = (/^[aeiou]/.test(lower) && !consonantSound) || silentH;
  return `${vowelSound ? 'an' : 'a'} ${name}`;
}

export function toPlural(str: string): string {
  return pluralize(str);
}

export function toSingular(str: string): string {
  return pluralize.singular(str);
}

export function toTableName(entityName: string): string {
  const singular = toSingular(entityName);
  const snakeCase = toSnakeCase(singular);
  return toPlural(snakeCase);
}
