import { describe, expect, it } from "vitest";
import { buildCfg } from "./build-cfg";

const labels = (source: string, language: "python" | "cuda" = "python") =>
  buildCfg(source, "statement", language).cfg.nodes.map((n) => n.label);
const messages = (source: string, language: "python" | "cuda" = "python") =>
  buildCfg(source, "statement", language).diagnostics.map((d) => d.message);

describe("parser robustness", () => {
  it("recovers from an unclosed bracket instead of swallowing the file", () => {
    const source = "x = f(\nif a:\n    b\nc";
    expect(labels(source)).toEqual(expect.arrayContaining(["x = f(", "if a", "b", "c"]));
    expect(messages(source)).toContain("Unclosed bracket");
  });

  it("keeps except and finally reachable when the try body returns", () => {
    const python =
      "def f():\n    try:\n        return g()\n    except E:\n        h()\n    finally:\n        k()";
    expect(messages(python)).not.toContain("Unreachable code");
    const cuda = "int f() { try { return 1; } catch (E e) { g(); } }";
    expect(messages(cuda, "cuda")).not.toContain("Unreachable code");
  });

  it("keeps finally reachable without any except", () => {
    expect(messages("def f():\n    try:\n        return 1\n    finally:\n        k()")).not.toContain(
      "Unreachable code",
    );
  });

  it("accepts try / except / else", () => {
    const source = "try:\n    a()\nexcept E:\n    b()\nelse:\n    c()";
    expect(labels(source)).toContain("c()");
    expect(messages(source).filter((m) => m.includes("without a matching"))).toEqual([]);
  });

  it("does not split headers at the walrus operator", () => {
    const { cfg, diagnostics } = buildCfg("while chunk := read():\n    use(chunk)", "statement");
    expect(cfg.nodes.map((n) => n.label)).toContain("while chunk := read()");
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("understands async def and async for", () => {
    const def = buildCfg("async def g():\n    return 1\nx = 2", "statement");
    expect(def.cfg.nodes.map((n) => n.label)).toContain("async def g()");
    const loop = "def f():\n    async for x in it:\n        if x:\n            break";
    expect(labels(loop)).toContain("async for x in it");
    expect(messages(loop)).not.toContain("'break' outside loop");
  });

  it("treats while 1 and while (True) as infinite loops", () => {
    for (const cond of ["1", "(True)", "True"]) {
      const { cfg } = buildCfg(`while ${cond}:\n    a()`, "statement");
      expect(cfg.edges.some((e) => e.label === "False")).toBe(false);
    }
  });

  it("reports a stray closing brace and keeps parsing (CUDA)", () => {
    const source = "void f() { a; } }\nvoid g() { b; }";
    expect(labels(source, "cuda")).toEqual(expect.arrayContaining(["void f()", "void g()", "b"]));
    expect(messages(source, "cuda")).toContain("Unmatched '}'");
  });

  it("reads a conditional expression inside a case label (CUDA)", () => {
    expect(labels("switch (x) { case y ? 1 : 2: a; }", "cuda")).toContain("case y ? 1 : 2");
  });

  it("continues preprocessor lines across CRLF line endings (CUDA)", () => {
    expect(labels("#define X \\\r\n  if (a) b;\r\nc;", "cuda")).not.toContain("if (a)");
  });
});
