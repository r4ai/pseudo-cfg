import { describe, expect, it } from "vitest";
import { edgeKey } from "@/features/diagram/geometry";
import { createWorkspace, isSavedWorkspace, moveNodes } from "./diagram-ops";
import { compileYamlSpec, workspaceToYaml } from "./spec";
import { initWorkspace, workspaceReducer } from "./workspace-state";

const spec = (source: string, layout: string, language = "python") =>
  `language: ${language}\nsource: |\n${source
    .split("\n")
    .map((l) => (l ? `  ${l}` : l))
    .join("\n")}\nlayout:\n${layout}`;

describe("spec robustness", () => {
  it("round-trips sources whose first line is indented deeper than the rest", () => {
    const source = "    int i = 0;\nwhile (i < n) {\n  i++;\n}\n";
    const { workspace } = createWorkspace(source, { language: "cuda", granularity: "block" });
    const moved = moveNodes(workspace, [workspace.cfg.nodes[1]!.id], { dx: 40 }).workspace;
    const back = compileYamlSpec(workspaceToYaml(moved)).workspace;
    expect(back.source).toBe(source);
    expect(back.positions).toEqual(moved.positions);
  });

  it("resolves edge targets whose label ends in brackets", () => {
    const yaml = spec(
      "if c:\n    total = a[i]\nelse:\n    total = 0\n",
      '  edges:\n    "if c -> total = a[i]":\n      from: left\n',
    );
    expect(Object.values(compileYamlSpec(yaml).workspace.edges)).toContainEqual({ source: "left" });
  });

  it("resolves edge sources whose label contains an arrow", () => {
    const yaml = spec(
      "void f(Node* p) {\n  while (p) {\n    p = p->next;\n  }\n}\n",
      '  edges:\n    "p = p->next -> while (p)":\n      from: left\n',
      "cuda",
    );
    expect(Object.keys(compileYamlSpec(yaml).workspace.edges)).toHaveLength(1);
  });

  it("rejects misspelled keys", () => {
    expect(() => compileYamlSpec("source: x = 1\nlangauge: cuda\n")).toThrow(/Unknown key 'langauge'/);
    expect(() => compileYamlSpec(spec("x = 1\n", "  edge: {}\n"))).toThrow(/Unknown key 'edge'/);
    expect(() =>
      compileYamlSpec(spec("x = 1\ny = 2\n", '  nodes:\n    "y = 2": { x: 10, lefOf: "x = 1" }\n')),
    ).toThrow(/Unknown key 'lefOf'/);
  });

  it("rejects numeric selectors that would reorder the overlay", () => {
    expect(() => compileYamlSpec(spec("1\nx = 2\n", '  nodes:\n    "1": { dx: 10 }\n'))).toThrow(
      /numeric selectors/,
    );
  });
});

describe("workspace state robustness", () => {
  const source = "if c:\n    a = 1\n    b = 2\nelse:\n    d = 3\n";

  it("restores every edge override when undoing a granularity switch", () => {
    let state = initWorkspace({ source, granularity: "block", cfg: { nodes: [], edges: [] }, positions: {} });
    for (const edge of state.cfg.edges) {
      state = workspaceReducer(state, {
        type: "shapeEdge",
        key: edgeKey(edge),
        override: { source: "left", target: "top" },
      });
    }
    const overrides = state.edges;
    state = workspaceReducer(state, { type: "setGranularity", granularity: "statement" });
    state = workspaceReducer(state, { type: "undo" });
    expect(state.edges).toEqual(overrides);
  });

  it("clears layout history when a different workspace is loaded", () => {
    const a = compileYamlSpec("source: x = 1\n").workspace;
    const b = compileYamlSpec("source: |\n  if q:\n      y = 2\n").workspace;
    let state = initWorkspace(a);
    state = workspaceReducer(state, { type: "checkpoint" });
    state = workspaceReducer(state, { type: "load", workspace: b });
    expect(workspaceReducer(state, { type: "undo" })).toBe(state);
  });

  it("rejects saved workspaces with malformed nodes or positions", () => {
    const base = { source: "x=1", granularity: "block", cfg: { nodes: [], edges: [] }, positions: {} };
    expect(isSavedWorkspace(base)).toBe(true);
    expect(isSavedWorkspace({ ...base, cfg: { nodes: [null], edges: [] } })).toBe(false);
    expect(isSavedWorkspace({ ...base, positions: { a: { x: "1", y: 2 } } })).toBe(false);
  });
});
