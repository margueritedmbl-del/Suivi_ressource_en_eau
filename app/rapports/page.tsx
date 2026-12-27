export const dynamic = "force-dynamic";
import DashboardShell from "@/components/DashboardShell";
import ReportsPanel from "@/components/reports/ReportsPanel";
import RequireAuth from "@/components/auth/RequireAuth";
import { ROLE_DNH, ROLE_ADMIN, ROLE_SUPER_ADMIN } from "@/lib/permissions";
export default function Page() {
  return (
    <RequireAuth allowedRoles={[ROLE_DNH, ROLE_ADMIN, ROLE_SUPER_ADMIN]}>
      <DashboardShell
        title="Rapports et exports"
        subtitle="Rapports techniques institutionnels PDF, Word, Excel et CSV"
      >
        <ReportsPanel />
        <div className="panel" style={{ marginTop: 18 }}>
          <h2>Lire les résultats</h2>
          <p>
            Une remontée de la nappe correspond à une diminution de la profondeur du niveau statique. Il faut
            au moins deux mesures exploitables par station pour calculer une évolution. Le taux ne peut pas
            être calculé si la profondeur initiale est nulle.
          </p>
          <p>
            La moyenne des taux communaux donne le même poids à chaque commune. Le taux global pondère chaque
            station par son nombre de relevés exploitables.
          </p>
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
