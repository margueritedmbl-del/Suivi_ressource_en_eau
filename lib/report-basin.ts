import clipping, { type MultiPolygon, type Ring, type Pair } from "polygon-clipping";

function polygons(g: any): MultiPolygon {
  return g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : [];
}
function inRing([x, y]: Pair, ring: Ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i],
      [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
export function inside(point: Pair, g: any) {
  return polygons(g).some(
    ([shell, ...holes]) => inRing(point, shell) && !holes.some((h) => inRing(point, h)),
  );
}

// Proportion de la surface déclarée, calculée après intersection des polygones.
// L'intégrale sphérique tient compte des latitudes et des anneaux intérieurs.
function area(geometry: MultiPolygon) {
  const rad = Math.PI / 180;
  return geometry.reduce(
    (total, poly) =>
      total +
      poly.reduce((sum, ring, i) => {
        let s = 0;
        for (let j = 1; j < ring.length; j++) {
          const [x, y] = ring[j - 1],
            [a, b] = ring[j];
          s += (a - x) * (Math.sin(y * rad) + Math.sin(b * rad));
        }
        return sum + (i === 0 ? 1 : -1) * Math.abs(s);
      }, 0),
    0,
  );
}
export function restorationShare(geometry: any, basin: any) {
  const rings = polygons(geometry),
    mask = polygons(basin);
  if (!rings.length || !mask.length) return 0;
  const points = rings.flat(2),
    xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    bottom = Math.min(...ys),
    top = Math.max(...ys);
  // Une parcelle dont l'emprise ne rencontre aucune limite est entièrement
  // à l'intérieur ou à l'extérieur. Les autres sont découpées exactement.
  const crosses = mask.some((poly) =>
    poly.some((ring) =>
      ring.some(([x, y], i) => {
        if (!i) return false;
        const [a, b] = ring[i - 1];
        return (
          Math.min(x, a) <= right &&
          Math.max(x, a) >= left &&
          Math.min(y, b) <= top &&
          Math.max(y, b) >= bottom
        );
      }),
    ),
  );
  if (!crosses) return inside(points[0], basin) ? 1 : 0;
  const size = area(rings);
  return size ? Math.min(1, area(clipping.intersection(rings, mask)) / size) : 0;
}
