const ALIASES = new Map([
  ["GNUmakefile", "makefile"],
  ["Makefile", "makefile"],
  ["cc", "cpp"],
  ["cjs", "javascript"],
  ["cxx", "cpp"],
  ["h", "c"],
  ["hpp", "cpp"],
  ["htm", "markup"],
  ["mjs", "javascript"],
  ["mk", "makefile"],
  ["phtml", "php"],
  ["rs", "rust"],
  ["sh", "bash"],
  ["zsh", "bash"],
]);

export function languageFor(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const extension = name.slice(name.lastIndexOf(".") + 1);
  return ALIASES.get(extension) ?? extension;
}
