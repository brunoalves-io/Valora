// TypeScript · lib/liquidGlass.ts · refraction at the rim of glass surfaces · SVG filter behind CSS backdrop-filter
//
// CSS can blur what is behind a surface; only a displacement map bends it, the way the rounded edge of
// thick glass does. The browser hands that map to the graphics card again with every frame, so it has to
// stay tiny whatever the size of the surface: it is drawn once per kind of rim, as four corners and a
// one-pixel slice of each side, and the filter stretches the slices to fit. How thick, how blurred and
// how wide the rim is stays in the CSS of each surface.

const SVG = "http://www.w3.org/2000/svg";
const REFRACTIVE_INDEX = 1.5;
const STEPS = 192;

/** Chromium (WebView2 on Windows) applies an SVG filter to the backdrop; elsewhere the plain blur stays. */
const canRefract =
  typeof window !== "undefined" &&
  /Chrom(e|ium)\//.test(navigator.userAgent) &&
  CSS.supports("backdrop-filter", "url(#lens)");

type Rim = { radius: number; rim: number; depth: number };
type RimMap = { pieces: HTMLImageElement[]; corner: number; scale: number };

/** How far light bends at each distance from the edge of a convex rim: Snell's law, seen from above. */
function bendByDistance(rim: number, depth: number) {
  const surface = (t: number) => Math.pow(1 - Math.pow(1 - t, 4), 0.25);
  const bend = new Float32Array(STEPS + 1);

  for (let step = 0; step <= STEPS; step += 1) {
    const t = Math.min(0.998, Math.max(0.004, step / STEPS));
    const slope = (surface(t + 0.001) - surface(t - 0.001)) / 0.002;
    const incoming = Math.atan(slope);
    const inside = Math.asin(Math.sin(incoming) / REFRACTIVE_INDEX);
    bend[step] = (surface(t) * rim + depth) * Math.tan(incoming - inside);
  }

  return bend;
}

/** Red and green tell each pixel where to look (128 = straight down); blue marks where the rim is. */
function drawMap({ radius, rim, depth }: Rim): RimMap | null {
  const corner = Math.ceil(Math.max(radius, rim));
  const size = corner * 2 + 1;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;

  const bend = bendByDistance(rim, depth);
  const strongest = bend.reduce((highest, value) => Math.max(highest, value), 0);
  const image = context.createImageData(size, size);
  const pixels = image.data;
  new Uint32Array(pixels.buffer).fill(0xff008080); // flat in the middle: nothing bends, nothing shines

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const fromCenterX = x + 0.5 - size / 2;
      const fromCenterY = y + 0.5 - size / 2;
      const cornerX = Math.abs(fromCenterX) - (size / 2 - radius);
      const cornerY = Math.abs(fromCenterY) - (size / 2 - radius);
      const inCorner = cornerX > 0 && cornerY > 0;
      const reach = inCorner ? Math.hypot(cornerX, cornerY) : Math.max(cornerX, cornerY);
      const distance = radius - reach;
      if (distance >= rim) continue;

      const outwardX = (inCorner ? cornerX / reach : cornerX > cornerY ? 1 : 0) * Math.sign(fromCenterX);
      const outwardY = (inCorner ? cornerY / reach : cornerX > cornerY ? 0 : 1) * Math.sign(fromCenterY);
      const t = Math.max(0, distance / rim);
      const amount = bend[Math.round(t * STEPS)] / strongest;
      const index = (y * size + x) * 4;
      pixels[index] = 127.5 - 127.5 * outwardX * amount;
      pixels[index + 1] = 127.5 - 127.5 * outwardY * amount;
      pixels[index + 2] = 255 * Math.min(1, 2 - 2 * t);
    }
  }

  // The middle, then the start, then the end, across and down: the order fitPieces() lays them in.
  const spans = [{ from: corner, length: 1 }, { from: 0, length: corner }, { from: corner + 1, length: corner }];
  const pieces = spans.flatMap((across) => spans.map((down) => {
    const canvas = document.createElement("canvas");
    canvas.width = across.length;
    canvas.height = down.length;
    canvas.getContext("2d")?.putImageData(image, -across.from, -down.from);
    const piece = new Image();
    piece.src = canvas.toDataURL();
    return piece;
  }));

  return { pieces, corner, scale: strongest * 2 };
}

const maps = new Map<string, RimMap | null>();

function mapOf(rim: Rim) {
  const key = [rim.radius, rim.rim, rim.depth].join();
  if (!maps.has(key)) maps.set(key, drawMap(rim));
  return maps.get(key) ?? null;
}

/** Corners go last and over the ends of the stretched slices, so no seam opens between two pieces. */
function fitPieces({ pieces, corner }: RimMap, width: number, height: number) {
  const fit = (length: number) => [
    { at: corner - 1, size: length - 2 * corner + 2 },
    { at: 0, size: corner },
    { at: length - corner, size: corner },
  ];

  const images = fit(width).flatMap((across) => fit(height).map((down) => ({ across, down }))).map(
    ({ across, down }, index) =>
      `<feImage href="${pieces[index].src}" x="${across.at}" y="${down.at}" width="${across.size}" height="${down.size}" preserveAspectRatio="none" result="piece-${index}"/>`,
  );
  const nodes = pieces.map((_, index) => `<feMergeNode in="piece-${index}"/>`);
  return `${images.join("")}<feMerge result="map">${nodes.join("")}</feMerge>`;
}

let filters: SVGSVGElement | null = null;
let created = 0;

function buildFilter(map: RimMap, width: number, height: number, frost: number, color: number) {
  if (!filters?.isConnected) {
    filters = document.createElementNS(SVG, "svg");
    filters.setAttribute("width", "0");
    filters.setAttribute("height", "0");
    filters.setAttribute("aria-hidden", "true");
    filters.style.position = "absolute";
    document.body.append(filters);
  }

  const filter = document.createElementNS(SVG, "filter");
  filter.id = `lens-${(created += 1)}`;
  for (const [name, value] of Object.entries({ x: "0", y: "0", width: "100%", height: "100%" })) {
    filter.setAttribute(name, value);
  }
  filter.setAttribute("color-interpolation-filters", "sRGB");
  // The rim bends a clear image; the rest is frosted, so whatever is written on the glass stays readable.
  filter.innerHTML = `
    ${fitPieces(map, width, height)}
    <feDisplacementMap in="SourceGraphic" in2="map" scale="${map.scale}" xChannelSelector="R" yChannelSelector="G" result="bent"/>
    <feGaussianBlur in="bent" stdDeviation=".6" result="soft"/>
    <feColorMatrix in="map" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 0" result="rim"/>
    <feComposite in="soft" in2="rim" operator="in" result="edge"/>
    <feGaussianBlur in="SourceGraphic" stdDeviation="${frost}" result="frost"/>
    <feMerge result="glass"><feMergeNode in="frost"/><feMergeNode in="edge"/></feMerge>
    <feColorMatrix in="glass" type="saturate" values="${color}"/>`;
  filters.append(filter);
  return filter;
}

function setting(style: CSSStyleDeclaration, name: string, fallback: number) {
  const value = parseFloat(style.getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}

/** Ref for a glass surface. Without it, or where it cannot work, the surface keeps the blur of its CSS. */
export function lens(element: HTMLElement | null) {
  if (!element || !canRefract) return undefined;

  let current: SVGFilterElement | null = null;
  let drawn = "";
  let released = false;

  const draw = () => {
    const width = Math.round(element.offsetWidth);
    const height = Math.round(element.offsetHeight);
    if (width < 8 || height < 8) return;

    const style = getComputedStyle(element);
    const half = Math.min(width, height) / 2;
    const rim = {
      radius: Math.min(parseFloat(style.borderTopLeftRadius) || 0, half),
      rim: Math.min(setting(style, "--lens-rim", 14), half),
      depth: setting(style, "--lens-depth", 28),
    };
    const frost = setting(style, "--lens-frost", 12);
    const color = setting(style, "--lens-color", 1.4);
    const key = [width, height, ...Object.values(rim), frost, color].join();
    if (key === drawn) return;
    drawn = key;

    const map = mapOf(rim);
    if (!map) return;
    const next = buildFilter(map, width, height, frost, color);

    // The old lens stays until the new one can be drawn, so resizing never blinks.
    void Promise.all(map.pieces.map((piece) => piece.decode())).catch(() => undefined).then(() => {
      if (released || key !== drawn) {
        next.remove();
        return;
      }
      element.style.setProperty("--glass-filter", `url(#${next.id})`);
      current?.remove();
      current = next;
    });
  };

  const resized = new ResizeObserver(draw);
  resized.observe(element);

  return () => {
    released = true;
    resized.disconnect();
    current?.remove();
    element.style.removeProperty("--glass-filter");
  };
}
