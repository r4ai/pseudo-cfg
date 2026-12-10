import { describe, expect, it } from "vitest";
import { parseYaml, yamlBlockString, yamlScalar } from "@/features/workspace/yaml";

describe("parseYaml", () => {
  it("parses nested mappings, sequences, block scalars, flow collections, and comments", () => {
    const doc = parseYaml(`---
# Top comment
language: python
granularity: block
source: |
  def f(x):
      if x > 0:
          return 1
      return -1

layout:
  snap: true
  nodes:
    "if x > 0":
      dx: -40
      dy: 12.5
  edges:
    "if x > 0 -> return 1 [T]":
      from: left
      to: top
      via:
        - [-60, 120]
        - { x: -60, y: 240 }
      shift:
        - segment: 1
          at: -80 # inline comment
`);

    expect(doc).toEqual({
      language: "python",
      granularity: "block",
      source: "def f(x):\n    if x > 0:\n        return 1\n    return -1\n",
      layout: {
        snap: true,
        nodes: {
          "if x > 0": { dx: -40, dy: 12.5 },
        },
        edges: {
          "if x > 0 -> return 1 [T]": {
            from: "left",
            to: "top",
            via: [[-60, 120], { x: -60, y: 240 }],
            shift: [{ segment: 1, at: -80 }],
          },
        },
      },
    });
  });

  it("handles chomp indicators (|-, |+, >-) and single/double quotes", () => {
    const doc = parseYaml(`
strip: |-
  line 1
  line 2
single: 'it''s ok: here'
double: "a\\nb"
empty: null
flag: false
list: [1, -2.5, "three", true]
`);
    expect(doc).toEqual({
      strip: "line 1\nline 2",
      single: "it's ok: here",
      double: "a\nb",
      empty: null,
      flag: false,
      list: [1, -2.5, "three", true],
    });
  });

  it("throws line-numbered errors on malformed YAML", () => {
    expect(() => parseYaml("a: [1, 2\n")).toThrow(/line 1/i);
    expect(() => parseYaml('a: "unterminated\n')).toThrow(/line 1/i);
  });

  it("formats scalars and block strings safely", () => {
    expect(yamlScalar("n4")).toBe("n4");
    expect(yamlScalar("n2>n4:False")).toBe('"n2>n4:False"');
    expect(yamlBlockString("a()\nb()\n")).toBe("|\n  a()\n  b()");
  });
});

function roundTrip(value: string) {
  return parseYaml(`source: ${yamlBlockString(value, 2)}\nnext: 1\n`);
}

describe("YAML round-trip robustness", () => {
  it.each([
    ["first line more indented", "    int i = 0;\nwhile (i < n) {\n  i++;\n}\n"],
    ["uniform leading indent", "    if x > 0:\n        y = 1\n"],
    ["trailing blank lines", "a\n\n\n"],
    ["only a newline", "\n"],
    ["only newlines", "\n\n"],
    ["empty", ""],
    ["no trailing newline", "a\nb"],
    ["whitespace-only line", "a\n   \nb\n"],
    ["leading blank line", "\n  x\n"],
    ["carriage returns", "a\r\nb\r\n"],
    ["yaml-looking lines", "key: value\n- item\n# comment\n"],
  ])("preserves %s", (_label, value) => {
    expect(roundTrip(value)).toEqual({ source: value, next: 1 });
  });

  it("round-trips random source text", () => {
    const alphabet = ["a", " ", "  ", "\n", "\n\n", ":", "#", "-", "\t", "x = 1", "'", '"'];
    let seed = 42;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    for (let n = 0; n < 500; n++) {
      let value = "";
      const len = Math.floor(rand() * 12);
      for (let i = 0; i < len; i++) value += alphabet[Math.floor(rand() * alphabet.length)];
      expect(roundTrip(value)).toEqual({ source: value, next: 1 });
    }
  });

  it("quotes number-like and reserved scalars", () => {
    for (const value of ["1", "-1", "1.5", "1e3", "true", "null", ""]) {
      expect(parseYaml(`k: ${yamlScalar(value)}`)).toEqual({ k: value });
    }
  });

  it("rejects duplicate keys and never touches the prototype", () => {
    expect(() => parseYaml("a: 1\na: 2")).toThrow(/Duplicate mapping key 'a'/);
    const parsed = parseYaml("__proto__: {polluted: 1}") as Record<string, unknown>;
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.keys(parsed)).toEqual(["__proto__"]);
  });

  it("decodes YAML double-quoted escapes and literal tabs", () => {
    expect(parseYaml('k: "a\tb \\x41 \\u00e9 \\U0001F600 \\e"')).toEqual({ k: "a\tb A é 😀 \u001b" });
    expect(() => parseYaml('k: "\\q"')).toThrow(/Invalid escape/);
  });
});
