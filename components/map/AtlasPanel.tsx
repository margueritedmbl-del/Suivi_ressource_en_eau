"use client";
import { useEffect, useState } from "react";
import { authFetch } from "@/lib/auth-client";
import { useRole } from "@/components/auth/useRole";
import { canAccessPrivateMap } from "@/lib/permissions";

function Viewer(){
  const [revision,refresh]=useState(0);
  const [html,setHtml]=useState("");
  const [error,setError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    setHtml("");setError(false);
    authFetch("/api/map/atlas",{signal:controller.signal}).then(async res=>{
      if(!res.ok) throw Error();
      const content=await res.text();
      if(!content.startsWith("<!DOCTYPE html>")) throw Error();
      if(!controller.signal.aborted)setHtml(content);
    }).catch(()=>{if(!controller.signal.aborted)setError(true)});
    return ()=>controller.abort();
  },[revision]);
  return <>
    <button className="btn btn-soft" onClick={()=>refresh(x=>x+1)}>Actualiser les observations</button>
    {html?<iframe title="Atlas de Koulikoro" sandbox="allow-scripts allow-downloads allow-modals"
      referrerPolicy="no-referrer" srcDoc={html} style={{display:"block",width:"100%",border:0,height:"82vh",minHeight:620,marginTop:12}}/>:
      <p role="status">{error?"Atlas indisponible. Vérifiez votre session ou réessayez.":"Chargement de l’atlas et des observations…"}</p>}
  </>;
}
export default function AtlasPanel(){
  const [open,toggle]=useState(false);
  const {role,loading}=useRole();
  if(loading||!canAccessPrivateMap(role))return null;
  return <section style={{marginBottom:16}}>
    <button aria-expanded={open} className="btn btn-primary" onClick={()=>toggle(!open)}>
      {open?"Fermer l’atlas":"Ouvrir l’atlas de Koulikoro"}
    </button>
    {open && <Viewer key={role}/>}
  </section>
}
