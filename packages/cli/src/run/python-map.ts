import { execFile } from "node:child_process"
import { promisify } from "node:util"
import path from "node:path"
import { access } from "node:fs/promises"

// Use the standard grammar in isolated mode. Never load project modules or site hooks.
const scanner = String.raw`
import ast, json, sys
from pathlib import Path
root = Path.cwd().resolve()
def resolve(file):
    for candidate in (file.with_suffix(".py"), file / "__init__.py"):
        if candidate.is_symlink(): continue
        target = candidate.resolve()
        if target.is_relative_to(root) and target.is_file(): return target

entry = Path(sys.argv[1])
first = entry.resolve() if entry.is_file() and not entry.is_symlink() and entry.resolve().is_relative_to(root) else None
if not first or entry.suffix != ".py": sys.exit("Choose a local Python file")
files = [first]
seen = {first}
edges = []
size = 0
def label(file): return str(file.relative_to(root))
def add(file, name, level, base, target):
    if target and target not in seen:
        if len(files) >= 2000: sys.exit("Limit of 2000 files exceeded")
        seen.add(target)
        files.append(target)
    status = "local" if target else "unresolved" if level or (base / name.split(".")[0]).is_dir() else "external"
    edges.append(dict(kind="python-import", resolution=status, **{"from":label(file),"to":label(target) if target else "." * level + name}))
for file in files:
    size += file.stat().st_size
    if size > 33554432: sys.exit("Limit of 32 MiB exceeded")
    for node in ast.walk(ast.parse(file.read_bytes())):
        if isinstance(node, ast.Import):
            for item in node.names:
                add(file, item.name, 0, root, resolve(first.parent.joinpath(*item.name.split("."))) or resolve(root.joinpath(*item.name.split("."))))
        elif isinstance(node, ast.ImportFrom):
            base = file.parent if node.level else root
            for _ in range(node.level - 1): base = base.parent
            module = base.joinpath(*(node.module or "").split("."))
            if not node.level:
                sibling = first.parent.joinpath(*(node.module or "").split("."))
                if resolve(sibling): module = sibling
            parent = resolve(module) if node.module else None
            if parent: add(file, node.module, node.level, base, parent)
            for item in node.names:
                child = resolve(module / item.name) if item.name != "*" else None
                if child or not parent:
                    name = ".".join(filter(None, (node.module, item.name)))
                    add(file, name, node.level, base, child)
print(json.dumps(dict(files=list(map(label, files)), edges=edges)))
`

export async function pythonMap(entry: string) {
  const exe = process.platform === "win32" ? "python.exe" : "python3"
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir) || path.resolve(dir) === process.cwd()) continue
    const python = path.join(dir, exe)
    if (
      !(await access(python).then(
        () => true,
        () => false,
      ))
    )
      continue
    const result = await promisify(execFile)(python, ["-I", "-S", "-c", scanner, entry], {
      timeout: 30000,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    })
    return JSON.parse(result.stdout)
  }
  throw new Error("Python 3.9 or later is required for Python dependency maps")
}
