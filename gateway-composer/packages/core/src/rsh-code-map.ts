import { constants } from "node:fs"
import { open, realpath } from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import type ts from "typescript"
import { Environment } from "./environment/index.js"
import { Location } from "./location.js"
import { Ripgrep } from "./ripgrep.js"

const MAX_FILES = 400
const MAX_BYTES = 192 * 1024
const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".rs", ".lua", ".luau"]
const contained = (root: string, file: string) => {
  const relative = path.relative(root, file)
  return relative !== ".." && !relative.startsWith("../") && !path.isAbsolute(relative)
}

type Hit = { name: string; path: string; line: number }
type Import = { name: string; line: number }
type Inspection = { definitions: Hit[]; references: Hit[]; imports: Import[] }

function javascript(parser: typeof ts, file: string, source: string, symbol: string): Inspection {
  const tree = parser.createSourceFile(file, source, parser.ScriptTarget.Latest, true)
  const definitions: Hit[] = []
  const references: Hit[] = []
  const imports: Import[] = []
  const lineOf = (node: ts.Node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1
  const visit = (node: ts.Node) => {
    if (parser.isImportDeclaration(node) || parser.isExportDeclaration(node)) {
      if (node.moduleSpecifier && parser.isStringLiteralLike(node.moduleSpecifier))
        imports.push({ name: node.moduleSpecifier.text, line: lineOf(node) })
    }
    if (parser.isCallExpression(node) && (node.expression.kind === parser.SyntaxKind.ImportKeyword ||
      (parser.isIdentifier(node.expression) && node.expression.text === "require"))) {
      const arg = node.arguments[0]
      if (arg && parser.isStringLiteralLike(arg)) imports.push({ name: arg.text, line: lineOf(node) })
    }
    if (symbol && parser.isIdentifier(node) && node.text === symbol) {
      const owner = node.parent
      const definition = (
        parser.isFunctionDeclaration(owner) || parser.isVariableDeclaration(owner) || parser.isClassDeclaration(owner) ||
        parser.isInterfaceDeclaration(owner) || parser.isTypeAliasDeclaration(owner) || parser.isEnumDeclaration(owner) ||
        parser.isMethodDeclaration(owner) || parser.isBindingElement(owner)
      ) && owner.name === node
      const hit = { name: node.text, path: file, line: lineOf(node) }
      if (definition) definitions.push(hit)
      else references.push(hit)
    }
    parser.forEachChild(node, visit)
  }
  visit(tree)
  return { definitions, references, imports }
}

// Rust and Lua/Luau use a syntax-level scan. Identifier references are candidates.
function lexical(file: string, source: string, symbol: string): Inspection {
  const definitions: Hit[] = []
  const references: Hit[] = []
  const imports: Import[] = []
  const rust = file.endsWith(".rs")
  const mask = (text: string) => text.replace(/[^\n]/g, " ")
  const code = source.replace(rust ? /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:(?:\\[\s\S])|[^"\\])*"/g :
    /--\[\[([\s\S]*?)\]\]|--[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, mask)
  const rawLines = source.split("\n")
  for (const [index, raw] of code.split("\n").entries()) {
    const line = index + 1
    const definition = rust
      ? /\b(?:fn|struct|enum|trait|type|mod|const|static)\s+([A-Za-z_]\w*)/.exec(raw)
      : /\b(?:function|local|type)\s+([A-Za-z_]\w*)/.exec(raw)
    if (definition?.[1] === symbol && symbol) definitions.push({ name: symbol, path: file, line })
    if (symbol && [...raw.matchAll(/[A-Za-z_]\w*/g)].some((match) => match[0] === symbol) && definition?.[1] !== symbol)
      references.push({ name: symbol, path: file, line })
    if (rust) {
      const module = /\bmod\s+(\w+)\s*;/.exec(raw)?.[1]
      if (module) imports.push({ name: `./${module}`, line })
      const use = /\buse\s+((?:crate|super|self)(?:::\w+)+)/.exec(raw)?.[1]
      if (use) imports.push({ name: use, line })
    } else if (/\brequire\s*\(/.test(raw)) {
      for (const match of rawLines[index]!.matchAll(/\brequire\s*\(\s*["']([^"']+)["']/g)) {
        if (raw.slice(match.index, match.index + 7) === "require") imports.push({ name: match[1]!, line })
      }
    }
  }
  return { definitions, references, imports }
}

function resolveDependency(from: string, name: string, files: ReadonlySet<string>) {
  const directory = path.posix.dirname(from)
  if (from.endsWith(".rs")) {
    if (name.startsWith("./")) {
      const parent = ["mod.rs", "lib.rs", "main.rs"].includes(path.posix.basename(from))
        ? directory : from.slice(0, -3)
      const base = path.posix.join(parent, name)
      return [`${base}.rs`, `${base}/mod.rs`].find((item) => files.has(item))
    }
    const parts = name.split("::")
    const first = parts.shift()
    const source = from.lastIndexOf("/src/")
    const crate = source >= 0 ? from.slice(0, source + 4) : from.startsWith("src/") ? "src" : "."
    const base = first === "crate" ? crate : first === "super" ? path.posix.dirname(directory) : directory
    for (let count = parts.length; count > 0; count--) {
      const module = path.posix.join(base, ...parts.slice(0, count))
      const found = [`${module}.rs`, `${module}/mod.rs`].find((item) => files.has(item))
      if (found) return found
    }
    return
  }
  if (!name.startsWith(".") && !name.startsWith("@self/")) return
  const base = path.posix.join(directory, name.replace(/^@self\//, "./"))
  const stem = base.replace(/\.[cm]?jsx?$/, "")
  return [base, ...extensions.flatMap((ext) => [stem + ext, `${base}/index${ext}`, `${base}/init${ext}`])]
    .find((item) => files.has(item))
}

export const locate = Effect.fn("CodeMap.locate")(function* (scope: string | undefined) {
  const environment = yield* Environment.Service
  const location = yield* Location.Service
  const grep = yield* Ripgrep.Service
  if (!environment.local || location.workspaceID !== undefined) return yield* Effect.fail(new Error("Code Map requires a local workspace."))
  const root = yield* Effect.tryPromise(() => realpath(location.directory))
  if (path.parse(root).root === root) return yield* Effect.fail(new Error("Open a workspace folder to map its code."))
  const search = path.resolve(root, scope?.trim() || ".")
  if (!contained(root, search)) return yield* Effect.fail(new Error("Select a folder inside the workspace."))
  const canonical = yield* Effect.tryPromise(() => realpath(search))
  if (canonical !== search) return yield* Effect.fail(new Error("Select a folder without symbolic links."))
  const entries = yield* grep.glob({
    environment, cwd: search, pattern: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,rs,lua,luau}", limit: MAX_FILES + 1,
  })
  const files = entries.slice(0, MAX_FILES).map((entry) => path.relative(root, path.resolve(search, entry.path)))
    .filter((file) => file && contained(root, path.resolve(root, file)) && extensions.includes(path.extname(file)))
    .sort()
  return { root, files, truncated: entries.length > MAX_FILES }
})

async function readSource(root: string, file: string) {
  const absolute = path.join(root, file)
  const canonical = await realpath(absolute)
  if (canonical !== absolute || !contained(root, canonical)) return
  const handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_BYTES) return
    const bytes = Buffer.alloc(stat.size)
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    return bytes.toString("utf8", 0, bytesRead)
  } finally {
    await handle.close()
  }
}

export const scan = Effect.fn("CodeMap.scan")(function* (
  listing: Effect.Success<ReturnType<typeof locate>>,
  symbolInput?: string,
) {
  const symbol = symbolInput?.trim() || ""
  const parser = yield* Effect.tryPromise(() => import("typescript").then((module) => module.default))
  const files = new Set(listing.files)
  const mapped: string[] = []
  const definitions: Hit[] = []
  const references: Hit[] = []
  const edges: { from: string; to: string; line: number }[] = []
  const seen = new Set<string>()
  let skipped = 0

  for (const file of listing.files) {
    const source = yield* Effect.tryPromise(() => readSource(listing.root, file)).pipe(Effect.orElseSucceed(() => undefined))
    if (source === undefined) {
      skipped++
      continue
    }
    mapped.push(file)
    const parsed = /\.(?:rs|luau?)$/.test(file) ? lexical(file, source, symbol) : javascript(parser, file, source, symbol)
    for (const hit of parsed.definitions) if (definitions.length < 200) definitions.push(hit)
    for (const hit of parsed.references) if (references.length < 200) references.push(hit)
    for (const item of parsed.imports) {
      const to = resolveDependency(file, item.name, files)
      if (!to || to === file || seen.has(`${file}\0${to}`)) continue
      seen.add(`${file}\0${to}`)
      edges.push({ from: file, to, line: item.line })
    }
  }
  const available = new Set(mapped)
  return {
    root: listing.root, files: mapped, definitions, references,
    edges: edges.filter((edge) => available.has(edge.to)),
    truncated: listing.truncated, skipped, symbol,
    hitsTruncated: references.length === 200 || definitions.length === 200,
  }
})
