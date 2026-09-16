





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
  if (blocks === undefined || blocks.length === 0) return "";
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === "text") {
      const text = (block as TextBlock).text;
      if (typeof text === "string" && text.length > 0) {
        parts.push(text);
      }
    }
  }
  return parts.join("\n\n");
}
