import type { HydroModule } from "@/lib/network-registry";
import type { HydroRow } from "@/lib/hydro-data";
import references from "@/public/data/referentiels/piezometres_reference.json";

const fields = { piezometrie: "niveau_statique", pluviometrie: "pluie_24h_mm", limnimetrie: "hauteur_eau" };
const depth = new Map(references.map((r) => [r.code, r.profondeur_totale_m]));
const text = (v: unknown) => String(v ?? "").trim();
const norm = (v: unknown) =>
  text(v)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const site = (r: HydroRow) => text(r.code_site || r.code_station || r.code_piezo);
const day = (r: HydroRow) => text(r.date_observation).slice(0, 10);
function number(v: unknown) {
  const x = text(v).replace(",", ".");
  return x && Number.isFinite(Number(x)) ? Number(x) : null;
}
export function readingTime(r: HydroRow) {
  const raw = text(
    r.heure_observation || r.heure_mesure || r.heure_lecture || r.heure || r.time || r.periode || r.timestamp,
  );
  const m = raw.match(/(?:^|T|\s)(\d{1,2}:\d{2})(?::(\d{2}))?/);
  return m ? m[1].padStart(5, "0") + ":" + (m[2] || "00") : norm(r.periode);
}
function calendarDate(v: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  );
}
export function reportParams(input: URLSearchParams, now = new Date()) {
  const p = new URLSearchParams(input),
    preset = p.get("periode");
  if (!p.get("start") && !p.get("end") && ["mensuel", "trimestriel", "annuel"].includes(preset)) {
    const m = now.getUTCMonth(),
      month = preset === "annuel" ? 0 : preset === "trimestriel" ? Math.floor(m / 3) * 3 : m;
    p.set("start", new Date(Date.UTC(now.getUTCFullYear(), month, 1)).toISOString().slice(0, 10));
    p.set("end", now.toISOString().slice(0, 10));
  }
  return p;
}
export function invalidPeriod(p: URLSearchParams) {
  const start = p.get("start"),
    end = p.get("end");
  return Boolean(
    (start && !calendarDate(start)) || (end && !calendarDate(end)) || (start && end && start > end),
  );
}
export function reportRows(rows: HydroRow[], p: URLSearchParams) {
  const list = (...keys: string[]) =>
    keys.flatMap((k) =>
      norm(p.get(k))
        .split(",")
        .map((x) => x.trim())
        .filter((x) => x && x !== "all"),
    );
  const communes = list("communes", "commune"),
    stations = list("stations", "station", "site"),
    places = list("localites", "localite");
  const start = p.get("start"),
    end = p.get("end"),
    alert = p.get("alerte");
  return rows.filter((r) => {
    const warning = Boolean(
      r.alerte_valeur || r.alerte_gps || r.alerte_donnee || r.alerte_secheresse || r.alerte_crue,
    );
    return (
      (!start || day(r) >= start) &&
      (!end || day(r) <= end) &&
      (!communes.length || communes.includes(norm(r.commune))) &&
      (!stations.length || stations.includes(norm(site(r))) || stations.includes(norm(r.code_court))) &&
      (!places.length || places.includes(norm(r.nom_site || r.localite || r.village))) &&
      (alert === "yes" ? warning : alert === "no" ? !warning : true)
    );
  });
}

// Un seul exemplaire d'une mesure identique. Des valeurs contradictoires
// au même instant restent visibles dans la source, sans choisir arbitrairement.
export function quality(rows: HydroRow[], module: HydroModule): HydroRow[] {
  const slots = new Map<string, Set<number>>(),
    seen = new Set<string>();
  const today = new Date().toISOString().slice(0, 10);
  const input = rows.map((r) => {
    const code = site(r),
      date = day(r),
      hour = readingTime(r),
      slot = [code, date, hour].join("|");
    const value = number(r[fields[module]] ?? r.valeur_observee);
    const lat = number(r.latitude),
      lon = number(r.longitude);
    const gpsBad = lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180;
    const future = calendarDate(date) && date > today;
    const invalid = !code || !calendarDate(date) || future || value === null;
    const limit = module === "piezometrie" ? depth.get(r.code_court || code) : null;
    const outside =
      value !== null && ((module !== "limnimetrie" && value < 0) || (limit > 0 && value > limit));
    const key = slot + "|" + value,
      duplicate = !invalid && seen.has(key);
    if (!invalid) {
      seen.add(key);
      if (!slots.has(slot)) slots.set(slot, new Set());
      slots.get(slot).add(value);
    }
    return { r, code, hour, slot, value, gpsBad, future, invalid, outside, duplicate };
  });
  const series = new Map<string, number[]>();
  if (module === "piezometrie")
    for (const v of input) {
      if (v.invalid || v.outside || v.duplicate || slots.get(v.slot)?.size > 1) continue;
      if (!series.has(v.code)) series.set(v.code, []);
      series.get(v.code).push(v.value);
    }
  const bounds = new Map<string, [number, number]>();
  for (const [code, x] of series) {
    if (x.length < 4) continue;
    x.sort((a, b) => a - b);
    const q = (p: number) => {
      const i = (x.length - 1) * p,
        j = Math.floor(i);
      return x[j] + (x[Math.ceil(i)] - x[j]) * (i - j);
    };
    const lo = q(0.25),
      hi = q(0.75),
      margin = 1.5 * (hi - lo);
    if (margin > 0) bounds.set(code, [lo - margin, hi + margin]);
  }
  return input.map(({ r, code, hour, slot, value, gpsBad, future, invalid, outside, duplicate }) => {
    const range = bounds.get(code),
      conflict = slots.get(slot)?.size > 1;
    const atypical = outside || Boolean(range && value !== null && (value < range[0] || value > range[1]));
    const status = invalid
      ? "Rejetée"
      : duplicate
        ? "Doublon"
        : conflict || atypical
          ? "À vérifier"
          : "Validée";
    return {
      ...r,
      [fields[module]]: value,
      __rawValue: r[fields[module]] ?? r.valeur_observee,
      __status: status,
      __usable: status === "Validée",
      __duplicate: duplicate,
      __conflict: conflict,
      __atypical: atypical,
      __future: future,
      __gpsBad: gpsBad,
      __fewDailyMeasurements: module === "limnimetrie" && !hour && conflict,
    };
  });
}

export function stationChange(first: number, last: number, count: number) {
  const delta = count >= 2 && first != null && last != null ? first - last : null;
  return { delta, rate: delta !== null && first !== 0 ? (delta / first) * 100 : null };
}

export function piezoSummary(rows: HydroRow[]) {
  const bySite = new Map<string, HydroRow[]>();
  for (const row of rows.filter((r) => r.__usable)) {
    const id = site(row);
    if (!bySite.has(id)) bySite.set(id, []);
    bySite.get(id).push(row);
  }
  const stations = [...bySite].map(([code, a]) => {
    a.sort((x, y) => (day(x) + readingTime(x)).localeCompare(day(y) + readingTime(y)));
    const first = a[0],
      last = a.at(-1),
      initial = first.niveau_statique,
      final = last.niveau_statique;
    const { delta, rate } = stationChange(initial, final, a.length);
    return {
      code,
      commune: text(first.commune) || "Non renseignée",
      localite: text(first.nom_site || first.localite || first.village),
      initial,
      final,
      evolution: delta,
      taux: rate,
      mesures: a.length,
      date_initiale: day(first),
      date_finale: day(last),
      eligible: rate !== null,
    };
  });
  const weighted = (a: typeof stations, key: "taux" | "evolution") => {
    const valid = a.filter((s) => Number.isFinite(s[key]));
    return valid.length
      ? valid.reduce((z, s) => z + s[key] * s.mesures, 0) / valid.reduce((z, s) => z + s.mesures, 0)
      : null;
  };
  const comparable = stations.filter((s) => s.evolution !== null);
  const communes = [...new Set(comparable.map((s) => s.commune))].sort().map((commune) => {
    const a = comparable.filter((s) => s.commune === commune);
    return {
      commune,
      stations: a.length,
      mesures: a.reduce((z, s) => z + s.mesures, 0),
      evolution: weighted(a, "evolution"),
      taux: weighted(a, "taux"),
    };
  });
  const mean = (values: number[]) => {
    const xs = values.filter(Number.isFinite);
    return xs.length ? xs.reduce((z, x) => z + x, 0) / xs.length : null;
  };
  return {
    stations,
    communes,
    evolution: weighted(stations, "evolution"),
    taux: weighted(stations, "taux"),
    moyenneCommunes: mean(communes.map((c) => c.taux)),
    deltaCommunes: mean(communes.map((c) => c.evolution)),
    niveauMoyen: mean(rows.filter((r) => r.__usable).map((r) => r.niveau_statique)),
  };
}

export function rainSummary(rows: HydroRow[]) {
  const all = rows.filter((r) => r.__usable);
  const totals = new Map<
    string,
    {
      code: string;
      localite: string;
      commune: string;
      cumul: number;
      max: number;
      observations: number;
      wet: Set<string>;
      days: Set<string>;
    }
  >();
  const months = new Map<string, Map<string, number>>(),
    wet = new Set<string>();
  for (const r of all) {
    const date = day(r),
      m = date.slice(0, 7),
      code = site(r),
      v = r.pluie_24h_mm;
    if (!totals.has(code))
      totals.set(code, {
        code,
        commune: text(r.commune),
        localite: text(r.nom_site || r.localite || r.village),
        cumul: 0,
        max: 0,
        observations: 0,
        wet: new Set(),
        days: new Set(),
      });
    const s = totals.get(code);
    s.cumul += v;
    s.observations++;
    s.max = Math.max(s.max, v);
    s.days.add(date);
    if (v >= 0.1) {
      s.wet.add(date);
      wet.add(date);
    }
    if (!months.has(m)) months.set(m, new Map());
    const bucket = months.get(m);
    bucket.set(code, (bucket.get(code) || 0) + v);
  }
  const stations = [...totals.values()].map(({ days, wet, observations, ...s }) => ({
    ...s,
    moyenne: s.cumul / observations,
    jours_observes: days.size,
    jours_pluvieux: wet.size,
  }));
  const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const communes = [...new Set(stations.map((s) => s.commune))].map((label) => {
    const a = stations
      .filter((s) => s.commune === label)
      .map((s) => s.cumul)
      .sort((a, b) => a - b);
    return { label, value: (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2 };
  });
  const xs = all.map((r) => r.pluie_24h_mm);
  return {
    stations,
    communes,
    total: mean(stations.map((s) => s.cumul)),
    average: mean(xs),
    rainyDays: wet.size,
    min: xs.length ? Math.min(...xs) : null,
    max: xs.length ? Math.max(...xs) : null,
    monthly: [...months]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, b]) => ({ label, value: mean([...b.values()]) })),
  };
}

export function qualityNote(rows: HydroRow[]) {
  const count = (status: string) => rows.filter((r) => r.__status === status).length;
  return `Mesures retenues : ${count("Validée")} sur ${rows.length}   /   Doublons : ${count("Doublon")}   /   À vérifier : ${count("À vérifier")}   /   Rejetées : ${count("Rejetée")}`;
}
