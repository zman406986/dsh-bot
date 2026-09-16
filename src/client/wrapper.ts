
















export const CLIENT_MODULE_ID = "dsh-multitask-dispatcher";





export function wrapClientBundle(moduleId: string, body: string): string {
  const indented = body
    .trimEnd()
    .split("\n")
    .map((line) => (line.length > 0 ? `\t\t${line}` : line))
    .join("\n");
  return [
    "window.__ModuleLoader__.load({",
    `\tid: ${JSON.stringify(moduleId)},`,
    "\tfactory: (require) => {",
    "\t\tvar module = { exports: {} };",
    "\t\tvar exports = module.exports;",
    '\t\tObject.defineProperty(exports, Symbol.toStringTag, { value: "Module" });',
    indented,
    "\t\treturn module.exports;",
    "\t}",
    "});",
    "",
  ].join("\n");
}
