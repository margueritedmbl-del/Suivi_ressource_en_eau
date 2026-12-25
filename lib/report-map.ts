import type { jsPDF } from "jspdf";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stationMetaByCode, displayStationCode, type HydroModule } from "@/lib/network-registry";
type Hydro = HydroModule;
const HYDRO: Hydro[] = ["pluviometrie", "piezometrie", "limnimetrie"];
const C = {
  navy: "#0B2545",
  blue: "#0877B9",
  cyan: "#37B6D4",
  purple: "#58369A",
  orange: "#D97706",
  green: "#1F9D63",
  red: "#C2413A",
  gray: "#5F6F82",
  line: "#D9E5EF",
};
const t = (v: any) => String(v ?? "").trim();
const n = (v: any): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(String(v).replace(",", "."));
  return Number.isFinite(x) ? x : null;
};
const gps = (r: any) => {
  const la = n(r.latitude),
    lo = n(r.longitude);
  return la !== null && lo !== null && la >= -90 && la <= 90 && lo >= -180 && lo <= 180;
};
const code = (m: Hydro, r: any) => {
  const raw = t(r.code_site || r.code_station || r.code_piezo);
  const meta = stationMetaByCode(m as HydroModule, raw);
  return meta ? displayStationCode(m as HydroModule, meta.code) : raw;
};
const normalize = (v: any) =>
  t(v)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

function rgb(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  const h =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`Couleur PDF invalide : ${hex}`);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function fill(p: jsPDF, c: string) {
  p.setFillColor(...rgb(c));
}
function ink(p: jsPDF, c: string) {
  p.setTextColor(...rgb(c));
}
function stroke(p: jsPDF, c: string) {
  p.setDrawColor(...rgb(c));
}
function rings(g: any) {
  if (!g) return [];
  if (g.type === "Polygon") return g.coordinates || [];
  if (g.type === "MultiPolygon") return (g.coordinates || []).flat();
  return [];
}
function communeFeatures(names: string[]) {
  try {
    const fc: any = JSON.parse(
      readFileSync(join(process.cwd(), "public/data/decisionnel/communes_projet_enabel.geojson"), "utf8"),
    );
    const wanted = names.map(normalize);
    return (fc.features || []).filter(
      (f: any) =>
        !wanted.length ||
        wanted.includes(normalize(f?.properties?.laa || f?.properties?.name || f?.properties?.commune)),
    );
  } catch {
    return [];
  }
}
function mapPoints(rows: any[], m: Hydro) {
  const by = new Map<string, any>();
  for (const r of rows) {
    if (!gps(r) || Math.abs(n(r.latitude)) > 85) continue;
    const k = code(m, r);
    if (!k || by.has(k)) continue;
    by.set(k, { lat: n(r.latitude)!, lon: n(r.longitude)!, label: k, commune: t(r.commune) });
  }
  return [...by.values()];
}
function lonTile(lon: number, z: number) {
  return ((lon + 180) / 360) * 2 ** z;
}
function latTile(lat: number, z: number) {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
}
export async function decisionMap(
  p: jsPDF,
  rows: any[],
  m: Hydro,
  communes: string[],
  basemap: string,
  x: number,
  y: number,
  w: number,
  h: number,
  officialCount: number,
  basin?: any,
) {
  const pts = basin
      ? HYDRO.flatMap((module) =>
          mapPoints(
            rows.filter((r) => r.__module === module),
            module,
          ).map((q) => ({ ...q, module })),
        )
      : mapPoints(rows, m),
    features = basin
      ? [basin]
      : communeFeatures(
          communes.length ? communes : [...new Set(rows.map((r) => t(r.commune)).filter(Boolean))],
        ),
    coords: number[][] = [];
  for (const f of features)
    for (const ring of rings(f.geometry))
      for (const q of ring) if (Array.isArray(q) && q.length >= 2) coords.push(q);
  for (const q of pts) coords.push([q.lon, q.lat]);
  fill(p, "#F7FAFC");
  stroke(p, C.line);
  p.roundedRect(x, y, w, h, 2, 2, "FD");
  ink(p, C.navy);
  p.setFont("helvetica", "bold");
  p.setFontSize(7);
  p.text(
    basin ? "Sous-bassin et stations des trois réseaux" : "Localisation des stations et limites communales",
    x,
    y - 3,
  );
  if (!coords.length) {
    ink(p, C.gray);
    p.setFontSize(5);
    p.text("Aucune géométrie disponible", x + 3, y + 10);
    return;
  }
  let minLon = Math.min(...coords.map((q) => q[0])),
    maxLon = Math.max(...coords.map((q) => q[0])),
    minLat = Math.min(...coords.map((q) => q[1])),
    maxLat = Math.max(...coords.map((q) => q[1]));
  const px = (maxLon - minLon || 0.05) * 0.08,
    py = (maxLat - minLat || 0.05) * 0.08;
  minLon -= px;
  maxLon += px;
  minLat -= py;
  maxLat += py;
  p.saveGraphicsState();
  p.rect(x, y, w, h, null);
  p.clip();
  p.discardPath();
  let z = 11;
  for (; z >= 0; z--) {
    const nx = Math.ceil(lonTile(maxLon, z)) - Math.floor(lonTile(minLon, z)) + 1,
      ny = Math.ceil(latTile(minLat, z)) - Math.floor(latTile(maxLat, z)) + 1;
    if (nx * ny <= 16) break;
  }
  let leftT = lonTile(minLon, z),
    rightT = lonTile(maxLon, z),
    topT = latTile(maxLat, z),
    bottomT = latTile(minLat, z);
  const scale = Math.max((rightT - leftT) / w, (bottomT - topT) / h, 0.000001),
    cx = (leftT + rightT) / 2,
    cy = (topT + bottomT) / 2;
  leftT = cx - (w * scale) / 2;
  rightT = cx + (w * scale) / 2;
  topT = cy - (h * scale) / 2;
  bottomT = cy + (h * scale) / 2;
  const dx = rightT - leftT,
    dy = bottomT - topT,
    ix0 = Math.floor(leftT),
    ix1 = Math.floor(rightT),
    iy0 = Math.floor(topT),
    iy1 = Math.floor(bottomT);
  let tiles = 0;
  const timeout = AbortSignal.timeout(6000);
  for (let ix = ix0; ix <= ix1; ix++)
    for (let iy = iy0; iy <= iy1; iy++) {
      try {
        if (timeout.aborted) continue;
        const url =
            basemap === "satellite"
              ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${iy}/${ix}`
              : `https://tile.openstreetmap.org/${z}/${ix}/${iy}.png`,
          rr = await fetch(url, { signal: timeout, headers: { "User-Agent": "PSORE-PTCS/5.2.2" } });
        if (!rr.ok) continue;
        const tx = x + ((ix - leftT) / dx) * w,
          ty = y + ((iy - topT) / dy) * h,
          tw = w / dx,
          th = h / dy;
        p.addImage(
          new Uint8Array(await rr.arrayBuffer()),
          basemap === "satellite" ? "JPEG" : "PNG",
          tx,
          ty,
          tw + 0.02,
          th + 0.02,
        );
        tiles++;
      } catch {}
    }
  for (const f of features) {
    for (const ring of rings(f.geometry)) {
      let prev: any = null;
      for (const q of ring) {
        if (!Array.isArray(q) || q.length < 2) continue;
        const qx = x + ((lonTile(q[0], z) - leftT) / dx) * w,
          qy = y + ((latTile(q[1], z) - topT) / dy) * h;
        if (prev) {
          stroke(p, C.navy);
          p.setLineWidth(0.45);
          p.line(prev[0], prev[1], qx, qy);
        }
        prev = [qx, qy];
      }
    }
  }
  const labels = new Map<string, number>();
  for (const q of pts) {
    const qx = x + ((lonTile(q.lon, z) - leftT) / dx) * w,
      qy = y + ((latTile(q.lat, z) - topT) / dy) * h;
    fill(p, q.module === "pluviometrie" ? C.blue : q.module === "limnimetrie" ? C.green : C.purple);
    stroke(p, "#FFFFFF");
    p.circle(qx, qy, 1.4, "FD");
    if (pts.length <= 20) {
      ink(p, C.navy);
      p.setFontSize(3.5);
      const key = Math.round(qx / 5) + ":" + Math.round(qy / 3),
        index = labels.get(key) || 0;
      labels.set(key, index + 1);
      const label = q.label.split(" · ")[0].slice(0, 18);
      p.text(
        label,
        Math.min(qx + 1.8, x + w - 1 - p.getTextWidth(label)),
        qy + (qy > y + h / 2 ? -1 : 1) * index * 2.2,
      );
    }
  }
  p.restoreGraphicsState();
  ink(p, C.gray);
  p.setFontSize(4.2);
  p.text(
    tiles
      ? basemap === "satellite"
        ? "Fond Esri World Imagery"
        : "Fond © contributeurs OpenStreetMap"
      : "Fond cartographique indisponible",
    x + 2,
    y + h - 2,
  );
  p.text(
    basin
      ? `Stations : PZ ${pts.filter((q) => q.module === "piezometrie").length} · Pluvio ${pts.filter((q) => q.module === "pluviometrie").length} · Limni ${pts.filter((q) => q.module === "limnimetrie").length}`
      : `Stations cartographiées : ${pts.length} / ${officialCount}`,
    x + w - 62,
    y + h - 2,
  );
}
