import { describe, expect, it } from "vitest";
import { buildCfg, type Cfg } from "@/features/cfg/build-cfg";
import { reconcile } from "@/features/cfg/reconcile";
import { diagramToSvg } from "./export-image";
import { nodeBoxes, routeEdges } from "./geometry";
import { autoLayout, placeIncrementally } from "./layout";
import { checkDiagramQuality } from "./quality";

function audit(source: string, granularity: "block" | "statement" = "statement") {
  const { cfg } = buildCfg(source, granularity);
  const boxes = nodeBoxes(cfg, autoLayout(cfg));
  return checkDiagramQuality(cfg, boxes, routeEdges(cfg, boxes));
}

/** Deterministic random Python-like programs with nested branches, loops and jumps. */
function randomProgram(seed: number): string {
  let state = seed;
  const rand = () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
  const block = (depth: number, inLoop: boolean, indent: string): string[] => {
    const out: string[] = [];
    const count = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++) {
      const r = rand();
      if (depth > 0 && r < 0.25) {
        out.push(`${indent}if c${i}:`, ...block(depth - 1, inLoop, `${indent}    `));
        if (rand() < 0.5) out.push(`${indent}else:`, ...block(depth - 1, inLoop, `${indent}    `));
      } else if (depth > 0 && r < 0.4) {
        out.push(`${indent}while w${i}:`, ...block(depth - 1, true, `${indent}    `));
      } else if (inLoop && r < 0.5) out.push(`${indent}break`);
      else if (r < 0.55) out.push(`${indent}return v${i}`);
      else out.push(`${indent}s${i} = f(${i})`);
    }
    return out;
  };
  return ["def f(a):", ...block(3, false, "    ")].join("\n");
}

describe("routing robustness", () => {
  it("never routes an edge through a node", () => {
    expect(
      audit("if c:\n    if d:\n        a()\n    b()\nelse:\n    for x in xs:\n        e()").edgesThroughNodes,
    ).toEqual([]);
    for (let seed = 1; seed <= 150; seed++) {
      for (const granularity of ["block", "statement"] as const) {
        expect(audit(randomProgram(seed), granularity).edgesThroughNodes).toEqual([]);
      }
    }
  });

  it("keeps unrelated edges off each other's lines", () => {
    expect(
      audit("if a:\n    if b:\n        return\nelse:\n    x()\n    y()\nz()").collinearEdgeOverlaps,
    ).toEqual([]);
  });

  it("finds a label spot clear of other lines", () => {
    expect(audit("if c:\n    for x in xs:\n        s0()", "block").coveredLabels).toEqual([]);
  });

  it("does not report merging edges as unhopped crossings", () => {
    const source = Array.from({ length: 30 }, (_, i) => `def f${i}():\n    if a:\n        return ${i}`).join(
      "\n",
    );
    expect(audit(source).unhoppedCrossings).toEqual([]);
  });
});

const scopeG = (cfg: Cfg) => cfg.nodes.filter((node) => node.line >= 6).map((node) => node.id);

describe("incremental layout robustness", () => {
  it("pushes down only the edited scope", () => {
    let n = 0;
    const id = () => `i${n++}`;
    const before = "def f():\n    a()\n    b()\n    c()\n\ndef g():\n    x()\n    y()\n    z()";
    const after = before.replace("    a()\n", "    a()\n    new()\n");
    const prev = reconcile({ nodes: [], edges: [] }, buildCfg(before, "statement").cfg, id);
    const prevPositions = autoLayout(prev);
    const next = reconcile(prev, buildCfg(after, "statement").cfg, id);
    const positions = placeIncrementally(prev, prevPositions, next);
    for (const nodeId of scopeG(prev)) expect(positions[nodeId]).toEqual(prevPositions[nodeId]);
  });
});

describe("export robustness", () => {
  it("emits well-formed XML for control characters and lone surrogates", () => {
    const { cfg } = buildCfg("a = 1\u000bb\nx = '\u0001'\ny = '\ud800'", "statement");
    const svg = diagramToSvg(cfg, autoLayout(cfg));
    // oxlint-disable-next-line no-control-regex -- asserting that none remain
    expect(svg).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    expect(svg).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
    expect(() => encodeURIComponent(svg)).not.toThrow();
  });

  it("produces a finite viewBox for an empty graph", () => {
    expect(diagramToSvg({ nodes: [], edges: [] }, {})).not.toContain("Infinity");
  });
});
