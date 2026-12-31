/**
 * themeTokenValidation.ts — value grammar for the shape / depth / focus roles.
 *
 * The first two token slices accepted any non-empty string. Shape roles feed
 * lengths, box-shadows and focus rings, and the console writes each value
 * verbatim into the managed <style> element, so a value is validated against
 * the kind its role accepts and characters that could end a declaration are
 * rejected.
 */
import {
  COLOUR_THEME_TOKENS,
  SHAPE_COLOUR_THEME_TOKENS,
  SHAPE_LENGTH_THEME_TOKENS,
  SHAPE_SHADOW_THEME_TOKENS,
} from "./registry/slotKeys";

const MAX_VALUE_LENGTH = 256;
const UNSAFE_CHARACTERS = /[;{}<>\n\r]|\/\*/;
const NON_ASCII_WHITESPACE =
  /[\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/;
const NUMBER = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const HEX_COLOUR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const COLOUR_FUNCTION = /^(rgb|rgba|hsl|hsla|oklch|oklab)\(([^()]*)\)$/;
const COLOUR_FUNCTION_CHARS = /^[0-9a-zA-Z%.,+\-/\s]+$/;
const COLOUR_NUMBER = new RegExp(`^[+-]?${NUMBER}$`);
const COLOUR_PERCENTAGE = new RegExp(`^[+-]?${NUMBER}%$`);
const COLOUR_ANGLE = new RegExp(`^[+-]?${NUMBER}(?:deg|rad|grad|turn)$`, "i");
const VAR_REFERENCE = /^var\(--app-([a-z0-9-]+)\)$/;
const LENGTH_WITH_UNIT = new RegExp(`^${NUMBER}(?:px|rem|em|ch|vw|vh|%)$`);
const LENGTH_WITHOUT_PERCENT = new RegExp(`^${NUMBER}(?:px|rem|em|ch|vw|vh)$`);
const PX_LENGTH = new RegExp(`^(${NUMBER})px$`);
const SHADOW_LENGTH = new RegExp(
  `^[+-]?(?:0|${NUMBER}(?:px|rem|em|ch|vw|vh))$`,
);
const NAMED_COLOURS: ReadonlySet<string> = new Set(
  [
    "aliceblue",
    "antiquewhite",
    "aqua",
    "aquamarine",
    "azure",
    "beige",
    "bisque",
    "black",
    "blanchedalmond",
    "blue",
    "blueviolet",
    "brown",
    "burlywood",
    "cadetblue",
    "chartreuse",
    "chocolate",
    "coral",
    "cornflowerblue",
    "cornsilk",
    "crimson",
    "currentcolor",
    "cyan",
    "darkblue",
    "darkcyan",
    "darkgoldenrod",
    "darkgray",
    "darkgreen",
    "darkgrey",
    "darkkhaki",
    "darkmagenta",
    "darkolivegreen",
    "darkorange",
    "darkorchid",
    "darkred",
    "darksalmon",
    "darkseagreen",
    "darkslateblue",
    "darkslategray",
    "darkslategrey",
    "darkturquoise",
    "darkviolet",
    "deeppink",
    "deepskyblue",
    "dimgray",
    "dimgrey",
    "dodgerblue",
    "firebrick",
    "floralwhite",
    "forestgreen",
    "fuchsia",
    "gainsboro",
    "ghostwhite",
    "gold",
    "goldenrod",
    "gray",
    "green",
    "greenyellow",
    "grey",
    "honeydew",
    "hotpink",
    "indianred",
    "indigo",
    "ivory",
    "khaki",
    "lavender",
    "lavenderblush",
    "lawngreen",
    "lemonchiffon",
    "lightblue",
    "lightcoral",
    "lightcyan",
    "lightgoldenrodyellow",
    "lightgray",
    "lightgreen",
    "lightgrey",
    "lightpink",
    "lightsalmon",
    "lightseagreen",
    "lightskyblue",
    "lightslategray",
    "lightslategrey",
    "lightsteelblue",
    "lightyellow",
    "lime",
    "limegreen",
    "linen",
    "magenta",
    "maroon",
    "mediumaquamarine",
    "mediumblue",
    "mediumorchid",
    "mediumpurple",
    "mediumseagreen",
    "mediumslateblue",
    "mediumspringgreen",
    "mediumturquoise",
    "mediumvioletred",
    "midnightblue",
    "mintcream",
    "mistyrose",
    "moccasin",
    "navajowhite",
    "navy",
    "oldlace",
    "olive",
    "olivedrab",
    "orange",
    "orangered",
    "orchid",
    "palegoldenrod",
    "palegreen",
    "paleturquoise",
    "palevioletred",
    "papayawhip",
    "peachpuff",
    "peru",
    "pink",
    "plum",
    "powderblue",
    "purple",
    "rebeccapurple",
    "red",
    "rosybrown",
    "royalblue",
    "saddlebrown",
    "salmon",
    "sandybrown",
    "seagreen",
    "seashell",
    "sienna",
    "silver",
    "skyblue",
    "slateblue",
    "slategray",
    "slategrey",
    "snow",
    "springgreen",
    "steelblue",
    "tan",
    "teal",
    "thistle",
    "tomato",
    "transparent",
    "turquoise",
    "violet",
    "wheat",
    "white",
    "whitesmoke",
    "yellow",
    "yellowgreen",
  ].map((name) => name.toLowerCase()),
);

const COLOUR_TOKEN_NAMES: ReadonlySet<string> = new Set(
  Object.values(COLOUR_THEME_TOKENS),
);
const SHAPE_COLOUR_TOKEN_NAMES: ReadonlySet<string> = new Set(
  Object.values(SHAPE_COLOUR_THEME_TOKENS),
);
const LENGTH_TOKEN_NAMES: ReadonlySet<string> = new Set(
  Object.values(SHAPE_LENGTH_THEME_TOKENS),
);
const SHADOW_TOKEN_NAMES: ReadonlySet<string> = new Set(
  Object.values(SHAPE_SHADOW_THEME_TOKENS),
);

/**
 * Built-in `var()` references between `--app-*` custom properties declared
 * in `console/src/styles/tokens.css` (light and dark blocks combined).
 *
 * The table covers every property whose value references another token, not
 * only the overridable roles: internal aliases such as `state-active-bg`
 * (-> `fill`) or `nav-selected-bg` (-> `accent-soft`) are valid `var()`
 * targets for an override, so a cycle can close through them
 * (`surface -> state-active-bg -> fill -> surface`).  An override replaces
 * one role's declaration; every other property keeps its built-in value, so
 * these edges are always possible in the effective graph and the cycle check
 * has to include them too.  The rejection rule built on top of this table is
 * limited to cycles that contain a new Group 2 colour role (see
 * `assertThemeTokenReferenceAcyclic`), so keeping the full built-in
 * information does not narrow the historical behaviour of the 37 old roles.
 * Kept in sync with the stylesheet by `themeTokenValidation.test.ts`.
 */
export const BUILTIN_THEME_TOKEN_REFERENCES: Readonly<
  Record<string, readonly string[]>
> = {
  "accent-active": ["accent"],
  "accent-border": ["accent"],
  "accent-faint": ["accent"],
  "accent-ring": ["accent"],
  "accent-soft": ["accent"],
  "accent-soft-hover": ["accent-hover"],
  "accent-text": ["accent"],
  "focus-ring": ["accent-text"],
  "font-body": ["font-scale"],
  "font-caption": ["font-scale"],
  "font-secondary": ["font-scale"],
  "font-subtitle": ["font-scale"],
  "font-title": ["font-scale"],
  glass: ["surface"],
  "hit-target": ["hit-desktop", "hit-touch"],
  "icon-box": ["font-scale"],
  "icon-button": ["font-scale"],
  "icon-default": ["font-scale"],
  "icon-lg": ["font-scale"],
  "icon-md": ["font-scale"],
  "icon-sm": ["font-scale"],
  "icon-xs": ["font-scale"],
  "nav-selected-bg": ["accent-soft"],
  "nav-selected-bg-hover": ["accent-soft-hover"],
  "nav-selected-text": ["accent", "accent-text"],
  "selected-bg": ["accent-soft"],
  "selected-bg-hover": ["accent-soft-hover"],
  "selected-border": ["accent-border"],
  "state-active-bg": ["fill"],
  "state-hover-bg": ["fill-subtle"],
  "state-selected-bg": ["selected-bg"],
  "state-selected-border": ["selected-border"],
};

/** CSS whitespace, as the CSS tokenizer defines it. */
function isCssWhitespace(char: string): boolean {
  return (
    char === " " ||
    char === "\t" ||
    char === "\n" ||
    char === "\r" ||
    char === "\f"
  );
}

/** Characters that continue a CSS identifier (letters, digits, `-`, `_`). */
function isCssIdentifierChar(char: string): boolean {
  const code = char.charCodeAt(0);
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    char === "-" ||
    char === "_" ||
    code >= 0x80
  );
}

/**
 * Consume one CSS escape sequence starting at its backslash and return the
 * character it stands for: `\66 `, `\000066` and `\f` all decode to `f`, an
 * optional single whitespace terminates a hex escape, and a backslash before
 * any other character quotes that character.  Unusable escapes become
 * U+FFFD, following CSS Syntax.
 */
function readCssEscape(
  value: string,
  index: number,
): { char: string; next: number } {
  let cursor = index + 1;
  if (cursor >= value.length) return { char: "\uFFFD", next: cursor };
  let hex = "";
  while (
    hex.length < 6 &&
    cursor < value.length &&
    /[0-9a-fA-F]/.test(value[cursor])
  ) {
    hex += value[cursor];
    cursor += 1;
  }
  if (hex === "") {
    return { char: value[cursor], next: cursor + 1 };
  }
  if (cursor < value.length && isCssWhitespace(value[cursor])) cursor += 1;
  const code = Number.parseInt(hex, 16);
  return {
    char: code === 0 || code > 0x10ffff ? "\uFFFD" : String.fromCodePoint(code),
    next: cursor,
  };
}

/** Skip a comment; an unclosed comment runs to the end of the value. */
function skipCssComment(value: string, index: number): number {
  const end = value.indexOf("*/", index + 2);
  return end === -1 ? value.length : end + 2;
}

/** Skip a quoted string, honouring backslash escapes inside it. */
function skipCssString(value: string, index: number): number {
  const quote = value[index];
  let cursor = index + 1;
  while (cursor < value.length) {
    const char = value[cursor];
    if (char === "\\") {
      cursor += 2;
      continue;
    }
    cursor += 1;
    if (char === quote) return cursor;
  }
  return cursor;
}

/** Skip whitespace and comments between tokens. */
function skipWhitespaceAndComments(value: string, index: number): number {
  let cursor = index;
  while (cursor < value.length) {
    if (isCssWhitespace(value[cursor])) {
      cursor += 1;
      continue;
    }
    if (value[cursor] === "/" && value[cursor + 1] === "*") {
      cursor = skipCssComment(value, cursor);
      continue;
    }
    break;
  }
  return cursor;
}

/** Read a custom-property name with its CSS escapes decoded. */
function readCustomPropertyName(
  value: string,
  index: number,
): { name: string; next: number } {
  let cursor = index;
  let name = "";
  while (cursor < value.length) {
    const char = value[cursor];
    if (char === "\\") {
      const escape = readCssEscape(value, cursor);
      name += escape.char;
      cursor = escape.next;
      continue;
    }
    if (!isCssIdentifierChar(char)) break;
    name += char;
    cursor += 1;
  }
  return { name, next: cursor };
}

/**
 * Every `--app-<role>` name referenced by a value, following CSS syntax:
 * comments are skipped anywhere, quoted strings are text rather than
 * references, `var()` fallbacks are scanned, function names are
 * case-insensitive (`VAR(`, `VaR(`), and identifier escapes decode to their
 * character (`var(--app-\66 ill)` is `var(--app-fill)` — a legacy colour
 * role accepts any non-empty value, so its text can contain both).
 * Custom-property names are case-sensitive, so `var(--app-Fill)` matches
 * nothing.  A fallback reference still participates in the cycle check.
 */
export function findThemeTokenReferences(value: string): string[] {
  const references: string[] = [];
  let cursor = 0;
  while (cursor < value.length) {
    const char = value[cursor];
    if (char === "/" && value[cursor + 1] === "*") {
      cursor = skipCssComment(value, cursor);
      continue;
    }
    if (char === '"' || char === "'") {
      cursor = skipCssString(value, cursor);
      continue;
    }
    const previous = cursor === 0 ? "" : value[cursor - 1];
    const startsVarFunction =
      (char === "v" || char === "V") &&
      value.slice(cursor, cursor + 3).toLowerCase() === "var" &&
      value[cursor + 3] === "(" &&
      (cursor === 0 || (!isCssIdentifierChar(previous) && previous !== "\\"));
    if (!startsVarFunction) {
      cursor += 1;
      continue;
    }
    let probe = skipWhitespaceAndComments(value, cursor + 4);
    if (value[probe] !== "-" || value[probe + 1] !== "-") {
      cursor += 1;
      continue;
    }
    const { name, next } = readCustomPropertyName(value, probe);
    probe = skipWhitespaceAndComments(value, next);
    if (value[probe] !== "," && value[probe] !== ")") {
      cursor += 1;
      continue;
    }
    if (name.startsWith("--app-") && /^[a-z0-9-]+$/.test(name.slice(6))) {
      references.push(name.slice(6));
    }
    cursor = probe;
  }
  return references;
}

/** Strip only the ASCII spaces CSS treats as whitespace around a value. */
export function trimShapeTokenValue(value: string): string {
  return value.replace(/^[ \t]+|[ \t]+$/g, "");
}

/** Split a box-shadow list on top-level commas; null if parens are broken. */
function splitLayers(value: string): string[] | null {
  const layers: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth < 0) return null;
    } else if (char === "," && depth === 0) {
      layers.push(value.slice(start, index));
      start = index + 1;
    }
  }
  if (depth !== 0) return null;
  layers.push(value.slice(start));
  return layers.map((layer) => layer.trim());
}

/** Split one shadow layer on whitespace outside parentheses. */
function splitTokens(layer: string): string[] | null {
  const tokens: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of layer) {
    if (char === "(") depth += 1;
    if (char === ")") {
      depth -= 1;
      if (depth < 0) return null;
    }
    if (/\s/.test(char) && depth === 0) {
      if (current !== "") tokens.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (depth !== 0) return null;
  if (current !== "") tokens.push(current);
  return tokens;
}

interface ParsedColourArguments {
  tokens: string[];
  comma: boolean;
}

function parseColourArguments(body: string): ParsedColourArguments | null {
  if (!COLOUR_FUNCTION_CHARS.test(body)) return null;
  if (body.includes(",")) {
    if (body.includes("/")) return null;
    const parts = body.split(",").map((part) => part.trim());
    if (parts.some((part) => part === "" || /\s/.test(part))) return null;
    return { tokens: parts, comma: true };
  }
  const sections = body.split("/");
  if (sections.length > 2) return null;
  const main = sections[0].trim().split(/\s+/).filter(Boolean);
  const alpha =
    sections.length === 2
      ? sections[1].trim().split(/\s+/).filter(Boolean)
      : [];
  if (main.length !== 3) return null;
  if (sections.length === 2 && alpha.length !== 1) return null;
  return { tokens: [...main, ...alpha], comma: false };
}

function isColourComponent(token: string): boolean {
  if (token.toLowerCase() === "none") return true;
  return COLOUR_NUMBER.test(token) || COLOUR_PERCENTAGE.test(token);
}

/**
 * Hue channels (modern hsl()'s first argument and oklch()'s third) accept a
 * number or an angle only — a percentage is not valid there.
 */
function isHueComponent(token: string): boolean {
  return (
    token.toLowerCase() === "none" ||
    COLOUR_NUMBER.test(token) ||
    COLOUR_ANGLE.test(token)
  );
}

function isAlphaComponent(token: string): boolean {
  return COLOUR_NUMBER.test(token) || COLOUR_PERCENTAGE.test(token);
}

function isLegacyRgb(tokens: string[]): boolean {
  const channels = tokens.slice(0, 3);
  const allNumbers = channels.every((token) => COLOUR_NUMBER.test(token));
  const allPercentages = channels.every((token) =>
    COLOUR_PERCENTAGE.test(token),
  );
  if (!allNumbers && !allPercentages) return false;
  return tokens.length === 3 || isAlphaComponent(tokens[3]);
}

function isLegacyHsl(tokens: string[]): boolean {
  const hue = tokens[0];
  if (!COLOUR_NUMBER.test(hue) && !COLOUR_ANGLE.test(hue)) return false;
  const saturation = tokens[1];
  const lightness = tokens[2];
  if (
    !COLOUR_PERCENTAGE.test(saturation) ||
    !COLOUR_PERCENTAGE.test(lightness)
  ) {
    return false;
  }
  return tokens.length === 3 || isAlphaComponent(tokens[3]);
}

function isColourFunction(value: string): boolean {
  const match = COLOUR_FUNCTION.exec(value);
  if (match === null) return false;
  const [, name, body] = match;
  // oklch() / oklab() only accept the space-separated syntax.
  if ((name === "oklch" || name === "oklab") && body.includes(",")) {
    return false;
  }
  const parsed = parseColourArguments(body);
  if (parsed === null) return false;
  const { tokens, comma } = parsed;
  if (tokens.length < 3 || tokens.length > 4) return false;
  if (name === "rgb" || name === "rgba") {
    return comma
      ? isLegacyRgb(tokens)
      : tokens.every((token) => isColourComponent(token));
  }
  if (name === "hsl" || name === "hsla") {
    if (comma) return isLegacyHsl(tokens);
    return (
      isHueComponent(tokens[0]) &&
      tokens.slice(1).every((token) => isColourComponent(token))
    );
  }
  if (name === "oklab") {
    return tokens.every((token) => isColourComponent(token));
  }
  // oklch(): L C H [alpha]
  return (
    isColourComponent(tokens[0]) &&
    isColourComponent(tokens[1]) &&
    isHueComponent(tokens[2]) &&
    (tokens.length < 4 || isColourComponent(tokens[3]))
  );
}

function isColour(value: string, token: string, allowVar = true): boolean {
  if (HEX_COLOUR.test(value) || isColourFunction(value)) return true;
  if (NAMED_COLOURS.has(value.toLowerCase())) return true;
  if (!allowVar) return false;
  const reference = VAR_REFERENCE.exec(value);
  return (
    reference !== null &&
    reference[1] !== token &&
    COLOUR_TOKEN_NAMES.has(reference[1])
  );
}

function validateShadow(value: string): string | null {
  if (value === "none") return null;
  const layers = splitLayers(value);
  if (layers === null) return "has unbalanced parentheses";
  for (const layer of layers) {
    if (layer === "") return "contains an empty shadow layer";
    const tokens = splitTokens(layer);
    if (tokens === null) return "has unbalanced parentheses";
    if (tokens[0] === "inset") tokens.shift();
    let index = 0;
    while (index < tokens.length && SHADOW_LENGTH.test(tokens[index])) {
      index += 1;
    }
    if (index < 2 || index > 4) {
      return "each shadow needs 2 to 4 length values";
    }
    // Only blur-radius (the 3rd length) must be non-negative; a negative
    // spread-radius (the 4th length) is legal and common.
    if (index > 2 && tokens[2].startsWith("-")) {
      return "blur length must be non-negative";
    }
    const rest = tokens.slice(index);
    if (
      rest.length > 1 ||
      (rest.length === 1 && !isColour(rest[0], "", false))
    ) {
      return "a shadow accepts one colour after its lengths";
    }
  }
  return null;
}

function validateLength(token: string, value: string): string | null {
  if (token === "focus-ring-width") {
    const match = PX_LENGTH.exec(value);
    if (match === null || Number(match[1]) < 2) {
      return "must be a px length of at least 2px";
    }
    return null;
  }
  if (token === "focus-ring-offset") {
    if (value === "0" || LENGTH_WITHOUT_PERCENT.test(value)) return null;
    return "must be 0 or a non-negative length without a percentage";
  }
  if (value === "0" || LENGTH_WITH_UNIT.test(value)) return null;
  return "must be 0 or a non-negative length";
}

/** Return a reason when `value` does not fit the shape role `token`. */
export function validateShapeThemeTokenValue(
  token: string,
  value: string,
): string | null {
  if (value.length > MAX_VALUE_LENGTH) {
    return `must be at most ${MAX_VALUE_LENGTH} characters`;
  }
  if (
    UNSAFE_CHARACTERS.test(value) ||
    value.includes("*/") ||
    value.includes("\u000b") ||
    value.includes("\u000c")
  ) {
    return "contains characters that are not allowed in a declaration";
  }
  if (NON_ASCII_WHITESPACE.test(value)) {
    return "must use ASCII whitespace only";
  }
  const trimmed = trimShapeTokenValue(value);
  if (trimmed === "") return "must not be empty";
  if (LENGTH_TOKEN_NAMES.has(token)) {
    return validateLength(token, trimmed);
  }
  if (SHADOW_TOKEN_NAMES.has(token)) {
    return validateShadow(trimmed);
  }
  if (!SHAPE_COLOUR_TOKEN_NAMES.has(token)) {
    return "is not a shape theme role";
  }
  return isColour(trimmed, token) ? null : "must be a colour value";
}
