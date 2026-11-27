type Tree = { [key: string]: string | Tree };

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `color.textDim` becomes `--color-text-dim`. */
export function toCssVariables(tree: Tree): string {
  const lines: string[] = [];
  const walk = (node: Tree, path: string[]) => {
    for (const [key, value] of Object.entries(node)) {
      const next = [...path, kebab(key)];
      if (typeof value === "string") lines.push(`  --${next.join("-")}: ${value};`);
      else walk(value, next);
    }
  };
  walk(tree, []);
  return `/* Generated from tokens.ts. Do not edit. */\n:root {\n${lines.join("\n")}\n}\n`;
}
