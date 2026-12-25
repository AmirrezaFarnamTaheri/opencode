import { lstat, readFile, realpath } from "node:fs/promises"
import path from "node:path"
import { pythonMap } from "../../run/python-map"
import ts from "typescript"
import { Effect } from "effect"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { errorMessage } from "../../util/error"

const extensions = [".ts", ".tsx", ".js", ".jsx", ".mts", ".mjs", ".cts", ".cjs"]
async function graph(entry: string) {
  if (entry.endsWith(".py")) return pythonMap(entry)
  const root = await realpath(process.cwd())
  const local = (file: string) => {
    const rel = path.relative(root, file)
    return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep)
  }
  async function resolve(file: string) {
    if (!local(file)) return
    const base = path.extname(file)
    const candidates = [
      file,
      ...(base === ".js" ? [file.slice(0, -3) + ".ts", file.slice(0, -3) + ".tsx"] : []),
      ...extensions.flatMap((ext) => [file + ext, path.join(file, "index" + ext)]),
    ]
    for (const candidate of candidates) {
      if (!extensions.includes(path.extname(candidate))) continue
      const stat = await lstat(candidate).catch((error) => {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error
      })
      if (!stat?.isFile()) continue
      const full = await realpath(candidate)
      if (local(full)) return full
    }
  }
  const first = await resolve(path.resolve(root, entry))
  if (!first) throw new Error("Provide a JavaScript or TypeScript entry file inside the current directory")
  const queue = new Set([first])
  const edges = []
  let bytes = 0
  for (const file of queue) {
    bytes += (await lstat(file)).size
    if (bytes > 32 * 1024 * 1024) throw new Error("Dependency map exceeds 32 MiB. Choose a narrower entry point.")
    const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest)
    const imports: { path: string; kind: string }[] = []
    function visit(node: ts.Node) {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        !(ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      )
        imports.push({ path: node.moduleSpecifier.text, kind: "import-statement" })
      if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
          imports.push({ path: node.arguments[0].text, kind: "dynamic-import" })
        if (ts.isIdentifier(node.expression) && node.expression.text === "require")
          imports.push({ path: node.arguments[0].text, kind: "require-call" })
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    for (const item of imports) {
      const relative = item.path.startsWith("./") || item.path.startsWith("../")
      const target = relative ? await resolve(path.resolve(path.dirname(file), item.path)) : undefined
      if (target) queue.add(target)
      if (queue.size > 2000) throw new Error("Dependency map exceeds 2000 files. Choose a narrower entry point.")
      edges.push({
        from: path.relative(root, file),
        to: target ? path.relative(root, target) : item.path,
        kind: item.kind,
        resolution: target ? "local" : relative ? "unresolved" : "external",
      })
    }
  }
  return { files: Array.from(queue, (file) => path.relative(root, file)), edges }
}

export default Runtime.handler(Commands.commands["dependency-map"], (input) =>
  Effect.tryPromise({ try: () => graph(input.entry), catch: (error) => error }).pipe(
    Effect.map((report) => {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n")
    }),
    Effect.catch((error) =>
      Effect.sync(() => {
        process.exitCode = 1
        process.stderr.write(errorMessage(error) + "\n")
      }),
    ),
  ),
)
