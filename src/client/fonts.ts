/** Fonts beyond the four built into the toolbar. Names are what the document stores. */
export const MORE_FONTS: { name: string; stack: string }[] = [
  { name: "Arial", stack: 'Arial, Arimo, "Liberation Sans", sans-serif' },
  { name: "Georgia", stack: 'Georgia, "Liberation Serif", "DejaVu Serif", serif' },
  { name: "Times New Roman", stack: '"Times New Roman", "Liberation Serif", "DejaVu Serif", serif' },
  { name: "Courier New", stack: '"Courier New", Cousine, "Liberation Mono", monospace' },
  { name: "Verdana", stack: 'Verdana, "Noto Sans", "DejaVu Sans", sans-serif' },
  { name: "Tahoma", stack: 'Tahoma, "Noto Sans", "DejaVu Sans", sans-serif' },
  { name: "Trebuchet MS", stack: '"Trebuchet MS", Inter, "Noto Sans", sans-serif' },
  { name: "Garamond", stack: 'Garamond, "Liberation Serif", "DejaVu Serif", serif' },
  { name: "Comic Sans MS", stack: '"Comic Sans MS", "Noto Sans", cursive' },
  { name: "Impact", stack: 'Impact, "Noto Sans", sans-serif' },
];

const KEY = "fipen:more-fonts";
const KNOWN = new Set(MORE_FONTS.map((font) => font.name));

export function savedFonts(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((name): name is string => typeof name === "string" && KNOWN.has(name));
  } catch {
    return [];
  }
}

export function rememberFont(name: string): void {
  if (!KNOWN.has(name)) return;
  const next = [...new Set([...savedFonts(), name])];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

/** CSS font-family list. Extra fonts fall back to faces that are installed here and on Windows. */
export function fontFamilyCss(name: string): string {
  return MORE_FONTS.find((font) => font.name === name)?.stack ?? `"${name.replace(/"/g, "")}"`;
}
