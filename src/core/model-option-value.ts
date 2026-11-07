
















export const MODEL_OPTION_VALUE_MAX_CHARS = 120;


const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;


export function sanitizeModelOptionValue(raw: string): string {
  const replaced = raw.replace(CONTROL_CHARS, " ");
  return Array.from(replaced)
    .slice(0, MODEL_OPTION_VALUE_MAX_CHARS)
    .join("");
}
