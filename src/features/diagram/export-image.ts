import type { Cfg } from "@/features/cfg/build-cfg";
import { arrowhead, LABEL_HEIGHT, roundedPath, shortLabel, toneOf } from "./edge-route";
import { type EdgeOverrides, nodeBoxes, routeEdges } from "./geometry";
import { displayLines, type Positions } from "./layout";
import { shapeOf } from "./shapes";

const PADDING = 24;
const PIXEL_RATIO = 2;
const FONT = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";

/** Exports always use a light palette so images read well in documents and slides. */
const COLORS = {
  background: "#ffffff",
  text: "#171717",
  stroke: "#7a7a7a",
  edge: "#5c5c5c",
  label: { yes: "#1d7a46", no: "#b4441f", plain: "#737373" },
  fill: { start: "#f2f2f2", end: "#f2f2f2", block: "#ffffff", branch: "#fdf6e3", loop: "#eef4fd" },
} as const;

/**
 * Renders the diagram as a standalone SVG document straight from the model,
 * independent of the on-screen DOM, theme, zoom and selection.
 */
export function diagramToSvg(cfg: Cfg, positions: Positions, edgeOverrides: EdgeOverrides = {}): string {
  const boxes = nodeBoxes(cfg, positions);
  const routed = routeEdges(cfg, boxes, edgeOverrides);
  // Back edges run outside the nodes, so the bounds include every edge point and label.
  const all = [
    ...boxes.values(),
    ...routed.flatMap(({ geometry }) => [
      ...geometry.points.map((p) => ({ ...p, width: 0, height: 0 })),
      {
        x: geometry.labelAt.x - 24,
        y: geometry.labelAt.y - LABEL_HEIGHT / 2,
        width: 48,
        height: LABEL_HEIGHT,
      },
    ]),
  ];
  // An empty graph still yields a valid (padding-only) document instead of an Infinity viewBox.
  if (all.length === 0) all.push({ x: 0, y: 0, width: 0, height: 0 });
  const minX = Math.min(...all.map((b) => b.x)) - PADDING;
  const minY = Math.min(...all.map((b) => b.y)) - PADDING;
  const width = Math.max(...all.map((b) => b.x + b.width)) + PADDING - minX;
  const height = Math.max(...all.map((b) => b.y + b.height)) + PADDING - minY;

  const edges = routed.map(({ geometry, back }) => {
    const { line, head } = arrowhead(geometry.points);
    const dash = back ? ` stroke-dasharray="6 5"` : "";
    return `<path d="${roundedPath(line, 8, geometry.hops)}" fill="none" stroke="${COLORS.edge}" stroke-width="2"${dash}/><polygon points="${head}" fill="${COLORS.edge}"/>`;
  });
  // Labels go on top of every edge, as they do on screen.
  const labels = routed.flatMap(({ geometry, label }) => {
    if (!label) return [];
    const { x, y } = geometry.labelAt;
    // A halo in the background color keeps the text clear of lines, as on screen.
    return [
      `<text x="${x}" y="${y}" fill="${COLORS.label[toneOf(label)]}" stroke="${COLORS.background}" stroke-width="3" paint-order="stroke" font-size="12" font-weight="700" text-anchor="middle" dominant-baseline="central">${escapeXml(shortLabel(label))}</text>`,
    ];
  });

  const nodes = cfg.nodes.map((node) => {
    const box = boxes.get(node.id);
    if (!box) return "";
    const lines = displayLines(node.label);
    const shape = shapeOf(node.kind, box.width, box.height, lines.length > 1);
    const paint = `fill="${COLORS.fill[node.kind]}" stroke="${COLORS.stroke}" stroke-width="1.5"`;
    const outline =
      shape.type === "rect"
        ? `<rect width="${box.width}" height="${box.height}" rx="${shape.rx}" ${paint}/>`
        : `<polygon points="${shape.points}" ${paint}/>`;
    const tspans = lines
      .map(
        (line, i) =>
          `<tspan x="${box.width / 2}" y="${box.height / 2 + (i - (lines.length - 1) / 2) * 20}">${escapeXml(line)}</tspan>`,
      )
      .join("");
    const text = `<text fill="${COLORS.text}" font-size="13" text-anchor="middle" dominant-baseline="central" xml:space="preserve">${tspans}</text>`;
    return `<g transform="translate(${box.x} ${box.y})">${outline}${text}</g>`;
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${minX} ${minY} ${width} ${height}" font-family="${FONT}">`,
    `<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="${COLORS.background}"/>`,
    ...edges,
    ...nodes,
    ...labels,
    "</svg>",
  ].join("");
}

/**
 * Rasterises an SVG document at twice its size for crisp pasting, scaling down
 * for diagrams too large for a canvas.
 */
export async function svgToPng(svg: string): Promise<Blob> {
  const image = new Image();
  // A data URL (not a blob URL) keeps Safari from tainting the canvas. `escapeXml` has removed
  // lone surrogates, on which `encodeURIComponent` would throw.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  const ratio = pixelRatio(image.naturalWidth, image.naturalHeight);
  canvas.width = Math.round(image.naturalWidth * ratio);
  canvas.height = Math.round(image.naturalHeight * ratio);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not encode PNG"))), "image/png"),
  );
}

/** Browsers refuse canvases beyond about 16k pixels a side or 268M pixels in total. */
const MAX_SIDE = 16_384;
const MAX_AREA = 100_000_000;

export function pixelRatio(width: number, height: number): number {
  return Math.min(PIXEL_RATIO, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
}

/** Writes a PNG to the clipboard. The blob is passed as a promise so Safari keeps the user gesture. */
export async function copyPng(png: Promise<Blob>): Promise<void> {
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Escapes markup characters and replaces characters XML 1.0 forbids (control characters,
 * U+FFFE/U+FFFF and lone surrogates) with U+FFFD, so the document always parses.
 */
function escapeXml(text: string): string {
  return text
    .replace(
      // oxlint-disable-next-line no-control-regex -- matching forbidden control characters is the point
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
      "\ufffd",
    )
    .replace(/[<>&"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}
