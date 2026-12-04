"use client";
import { useEffect, useState } from "react";
import { authFetch } from "@/lib/auth-client";

type Overview = {
  data: { statut: string; date_sync: string }[];
  missingParents: { module: string; count: number | null }[];
};

export default function SyncOverview() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    authFetch("/api/admin/sync-logs").then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (active) setOverview(result);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  return <section className="panel"><h2>Surveillance des données</h2>
    {overview ? <>
      <p>{overview.data.length ? `Dernier journal : ${overview.data[0].date_sync}. Échecs sur les ${overview.data.length} dernières opérations : ${overview.data.filter(row => row.statut === "error").length}.` : "Aucune synchronisation enregistrée."}</p>
      <p>Observations sans lien direct avec une fiche parente</p>
      <ul>{overview.missingParents.map(row => <li key={row.module}>{row.module} : {row.count ?? "indisponible"}</li>)}</ul>
    </> : <p>{error ? "Surveillance indisponible." : "Chargement des indicateurs…"}</p>}
  </section>;
}
