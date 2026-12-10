import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseCliArgs } from "./args";
import { runCli } from "./run";

function createRunner(cwd: string) {
  return async (argv: string[], stdin?: string) => {
    let stdout = "";
    let stderr = "";
    const code = await runCli(argv, {
      cwd,
      stdinIsTTY: stdin === undefined,
      readStdin: async () => stdin ?? "",
      writeStdout: (chunk) => {
        stdout += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      },
      writeStderr: (chunk) => {
        stderr += chunk;
      },
    });
    return { code, stdout, stderr };
  };
}

const SPEC = `language: python
source: |
  if x > 0:
      y = 1
  z = 2
`;

describe("CLI robustness", () => {
  let dir = "";
  let run: ReturnType<typeof createRunner>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "pseudo-cfg-robust-"));
    run = createRunner(dir);
    await writeFile(join(dir, "prog.py"), "if x > 0:\n    y = 1\nz = 2\n", "utf8");
    const init = await run(["init", "prog.py", "-o", "ws.json"]);
    if (init.code !== 0) throw new Error(`init failed: ${init.stderr}`);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("rejects unknown batch ops without touching the workspace", async () => {
    const before = await readFile(join(dir, "ws.json"), "utf8");
    const res = await run(["apply", "ws.json", "--ops", '[{"op":"move","nodes":["n2"]}]']);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("unknown op 'move'");
    expect(await readFile(join(dir, "ws.json"), "utf8")).toBe(before);
  });

  it("rejects batch ops with missing or mistyped fields", async () => {
    const missing = await run(["apply", "ws.json", "--ops", '[{"op":"source"}]']);
    expect(missing.stderr).toContain("missing required field 'code'");
    const typo = await run(["apply", "ws.json", "--ops", '[{"op":"node.move","id":"n2","dxx":4}]']);
    expect(typo.stderr).toContain("unknown field 'dxx'");
    const wrongType = await run(["apply", "ws.json", "--ops", '[{"op":"node.move","id":"n2","dx":"4"}]']);
    expect(wrongType.stderr).toContain("field 'dx' must be a finite number");
  });

  it("refuses to treat broken or foreign JSON as pseudocode", async () => {
    const full = await readFile(join(dir, "ws.json"), "utf8");
    await writeFile(join(dir, "trunc.json"), full.slice(0, 50), "utf8");
    await writeFile(join(dir, "other.json"), '{"source":"x=1"}', "utf8");
    expect((await run(["check", "trunc.json"])).code).toBe(1);
    const other = await run(["check", "other.json"]);
    expect(other.code).toBe(1);
    expect(other.stderr).toContain("not a valid pseudo-cfg workspace");
  });

  it("errors on empty stdin instead of passing an empty diagram", async () => {
    const res = await run(["check"], "  \n");
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("empty");
  });

  it("compiles a YAML spec piped to init", async () => {
    const res = await run(["init", "-", "-o", "from-stdin.json", "--json"], SPEC);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).diagnostics).toEqual([]);
  });

  it("refuses to overwrite its own input", async () => {
    await writeFile(join(dir, "s.yaml"), SPEC, "utf8");
    const res = await run(["init", "s.yaml", "-o", "s.yaml"]);
    expect(res.code).toBe(1);
    expect(await readFile(join(dir, "s.yaml"), "utf8")).toBe(SPEC);
  });

  it("honours --json=true for error output", async () => {
    const res = await run(["inspect", "missing.py", "--json=true"]);
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout)).toMatchObject({ ok: false });
  });

  it("documents the to-yaml alias", async () => {
    expect((await run(["help", "to-yaml"])).code).toBe(0);
  });
});

describe("parseCliArgs", () => {
  const schema = { x: { type: "number" }, via: { type: "string" } } as const;

  it("treats negative points and exponents as positionals", () => {
    expect(parseCliArgs(["-20,100", "-1e1"], schema).positionals).toEqual(["-20,100", "-1e1"]);
  });

  it("rejects empty, whitespace and hex numbers", () => {
    for (const raw of ["", " ", "0x40"]) {
      expect(() => parseCliArgs(["--x", raw], schema)).toThrow(/finite number/);
    }
    expect(parseCliArgs(["--x", "-1.5e2"], schema).values.x).toBe(-150);
  });
});
