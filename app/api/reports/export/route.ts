import { NextRequest, NextResponse } from "next/server";
import { GET as hydroReport } from "../export-v5/route";
import { GET as inventory } from "../export-points-eau-v5/route";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

// Conserver les anciennes URL et leur période mensuelle implicite.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const sp = url.searchParams;
  if (sp.get("public") === "1")
    return NextResponse.json({ error: "Connexion autorisée requise pour les rapports." }, { status: 403 });
  if (sp.get("module") === "points_eau") return inventory(req);
  if (!sp.has("periode") && !sp.has("start") && !sp.has("end")) sp.set("periode", "mensuel");
  if (sp.get("audience") === "collectivites") sp.set("brief", "1");
  return hydroReport(new NextRequest(url, { headers: req.headers }));
}
