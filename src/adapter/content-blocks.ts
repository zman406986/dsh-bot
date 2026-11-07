





export interface TextBlock {
  readonly type: "text";
  readonly text: string;
}





export type ContentBlock =
  | TextBlock
  | { readonly type: string; readonly [key: string]: unknown };


export function textBlock(text: string): TextBlock {
  return { type: "text", text };
}


export function textBlocks(text: string): ContentBlock[] {
  return [textBlock(text)];
}











export function blocksToText(blocks: readonly ContentBlock[] | undefined): string {
  if (!Array.isArray(blocks) || blocks.length === 0) return "";
  const parts: string[] = [];
  for (const block of blocks) {
    if (typeof block !== "object" || block === null) continue;
    const record = block as { readonly type?: unknown; readonly text?: unknown };
    if (record.type !== "text") continue;
    const text = record.text;
    if (typeof text === "string" && text.length > 0) {
      parts.push(text);
    }
  }
  return parts.join("\n\n");
}
