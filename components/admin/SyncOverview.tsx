"use client";
import { useEffect, useState } from "react";
import { authFetch } from "@/lib/auth-client";
import type { surveillance } from "@/services/surveillance";

type Report = Awaited<ReturnType<typeof surveillance>>
const labels:Record<string,string>={pluviometrie:"Pluviométrie",piezometrie:"Piézométrie",limnimetrie:"Limnimétrie",points_eau:"Points d’eau"}
export default function SyncOverview(){
  const [report,setReport]=useState<Report|null>(null)
  const [error,setError]=useState(false)
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    let active=true, timer:ReturnType<typeof setTimeout>
    async function load(){
      try{
        const res=await authFetch("/api/admin/surveillance")
        if(!res.ok) throw Error()
        const data=await res.json()
        if(active){setReport(data);setError(false)}
      }catch{if(active)setError(true)}
      finally{if(active)timer=setTimeout(load,300000)}
    }
    load()
    return ()=>{active=false;clearTimeout(timer)}
  },[refresh])
  return <section className="panel"><h2>Surveillance des données</h2>
    <button onClick={()=>setRefresh(x=>x+1)}>Actualiser les contrôles</button>
    {error && <p role="alert">Lecture impossible. Les résultats précédents peuvent être périmés.</p>}
    {!report && !error && <p>Chargement des indicateurs…</p>}
    {report && <>
      <div style={{overflowX:"auto"}}><table><thead><tr>
        {["Module","Epicollect5","Base","Accueil","Sans parent","Dernière tentative (UTC)","Contrôle"].map(h=><th key={h}>{h}</th>)}
      </tr></thead><tbody>{report.map(({module,audit:a,last,status,displayed,sourceCount})=>
        <tr key={module}><th>{labels[module]}</th><td>{sourceCount??"—"}</td><td>{a?.total??"—"}</td><td>{displayed??"—"}</td>
        <td>{module==="points_eau"?"Sans objet":a?.orphan??"—"}</td>
        <td>{last?new Date(last).toISOString().slice(0,16).replace("T"," "):"—"} {status==="error"?"Échec":status==="success"?"Réussie":""}</td>
        <td>{!a?"Indisponible":status==="error"||!last||Date.now()-Date.parse(last)>36*3600000?"Synchronisation à vérifier":
          a.extremes||a.orphan||a.mismatch||a.unknown||a.missingId||a.dates||a.values||a.duplicates||a.stations.some(s=>s.received<s.expected)?"À examiner":
          sourceCount==null||displayed==null?"Comparaison incomplète":sourceCount!==a.total||displayed!==a.total?"Écart de volume":"Volumes concordants"}</td></tr>)}</tbody></table></div>
      <p>Epicollect5 indique le dernier volume journalisé si la dernière tentative était complète et réussie. Un tiret indique une donnée indisponible. Les filtres de publication peuvent réduire le volume affiché.</p>
      {report.map(({module,audit:a,sourceCount,displayed})=>a && <details key={module}>
        <summary>{labels[module]} · {a.duplicates} doublons possibles {a.stations.length>0 && "· "+a.stations.filter(x=>!x.last).length+" station(s) sans mesure datée rattachée"}</summary>
        <p>Source moins base {sourceCount==null?"—":sourceCount-a.total} · Base moins accueil {displayed==null?"—":a.total-displayed}</p>
        <p>Dates invalides ou futures {a.dates} · Valeurs ou créneaux à contrôler {a.values} · Identifiants absents {a.missingId} · Liens incohérents {a.mismatch} · Codes inconnus {a.unknown}</p>
        <p>Valeurs extrêmes potentielles {a.extremes} · Au-delà de trois écarts interquartiles hors des quartiles par station, dès 20 valeurs et hors pluies nulles. Aucun rejet automatique.</p>
        {!!a.alerts.length && <details><summary>Fiches à examiner (100 premiers signalements)</summary>
          <ul>{a.alerts.map((x,i)=><li key={i}>{x.reason} · <code>{x.id}</code></li>)}</ul></details>}
        {!!a.stations.length && <><p>Couverture des 30 jours complets depuis le {a.start}. Une observation par jour, deux périodes distinctes en limnimétrie. Vérifier les jours sans collecte prévue avant interprétation.</p>
        <table><thead><tr><th>Station</th><th>Dernière observation</th><th>Créneaux reçus</th><th>Couverture</th></tr></thead><tbody>
          {a.stations.map(s=><tr key={s.code}><td>{s.code}</td><td>{s.last||"Aucune"}</td><td>{s.received}/{s.expected}</td><td>{Math.round(100*s.received/s.expected)} %</td></tr>)}
        </tbody></table></>}
      </details>)}
    </>}
    <Review/>
  </section>
}

function Review(){
  const [health,setHealth]=useState<{project:string|null,registry:string}|null>(null)
  useEffect(()=>{
    authFetch("/api/admin/reviews").then(r=>r.ok?r.json():null).then(setHealth).catch(()=>setHealth(null))
  },[])
  const [module,setModule]=useState("pluviometrie")
  const [id,setId]=useState("")
  const [record,setRecord]=useState<any>(null)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState("")
  async function request(action:string,values:object={}){
    const response=await authFetch("/api/admin/reviews",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({module,source_id:id.trim(),action,...values})})
    const data=await response.json()
    if(!response.ok)throw Error(data.error||"Lecture impossible.")
    return data
  }
  async function processReview(values?:object){
    setBusy(true);setMessage("")
    try{
      if(values)await request("save",{...values,previous_id:record.previous_id,original:record.original})
      setRecord(await request("read"))
      if(values)setMessage("Décision enregistrée.")
    }catch(e){
      if(e instanceof Error && e.message.includes("Registre indisponible"))setHealth(h=>h?{...h,registry:"indisponible"}:h)
      setRecord(null);setMessage(e instanceof Error?e.message:"Erreur de traitement.")}
    finally{setBusy(false)}
  }
  return <details><summary>Validation et historique des corrections</summary>
    <p>Projet Supabase · {health?.project||"non identifié"} · Registre · {health?.registry||"état inconnu"}</p>
    {health && health.registry!=="accessible" && <p role="alert">Validation suspendue. Vérifier la disponibilité du registre dans le projet de production.</p>}
    <p>Les décisions et propositions restent dans le registre. Elles ne changent ni la source ni les statistiques publiées.</p>
    <fieldset disabled={busy}>
      <label>Module <select value={module} onChange={e=>{setModule(e.target.value);setRecord(null);setMessage("")}}>{Object.entries(labels).map(([m,n])=><option key={m} value={m}>{n}</option>)}</select></label>
      <label> Identifiant de la fiche Epicollect5 <input value={id} onChange={e=>{setId(e.target.value);setRecord(null);setMessage("")}}/></label>
      <button type="button" disabled={!id.trim()||health?.registry!=="accessible"} onClick={()=>processReview()}>Consulter</button>
      <p role="status">{message}</p>
      {record && <form key={record.previous_id||"initial"} onSubmit={e=>{e.preventDefault();processReview(Object.fromEntries(new FormData(e.currentTarget)))}}>
        <p>{JSON.stringify(record.original)}</p>
        <p>Dernière décision enregistrée · {record.history[0]?.status||"Provisoire par défaut"}</p>
        <label>Statut <select name="status" defaultValue={record.history[0]?.status||"Provisoire"}>{["Provisoire","Validé","À vérifier","Rejeté"].map(v=><option key={v}>{v}</option>)}</select></label>
        <label> Correction proposée <input name="proposal" maxLength={500}/></label>
        <label> Justification <textarea required name="reason" maxLength={1000}/></label>
        <button type="submit">Enregistrer la décision</button>
        <details><summary>100 dernières décisions</summary>{record.history.map((h:any)=><p key={h.id}>{h.reviewed_at} · {h.author_id} · {h.status} · {h.reason} · {h.proposal} · {JSON.stringify(h.original)}</p>)}</details>
      </form>}
    </fieldset>
  </details>
}
