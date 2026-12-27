import Link from "next/link";

export default function PublicReportsPanel() {
  return (
    <section className="panel">
      <h2>Consulter les données de suivi</h2>
      <p>
        Les statistiques publiques sont disponibles sur la page d’accueil. Les rapports détaillés sont
        réservés aux comptes autorisés.
      </p>
      <div className="report-grid">
        <Link className="btn btn-soft" href="/">
          Statistiques publiques
        </Link>
        <Link className="btn btn-primary" href="/rapports">
          Accéder aux rapports
        </Link>
      </div>
    </section>
  );
}
