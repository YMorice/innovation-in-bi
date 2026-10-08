// Pont entre la page (isolée, sans Node) et le processus principal : uniquement ce dont le
// poste de perçage a besoin. Le dossier surveillé est choisi par une boîte de dialogue du
// système ; la page ne peut lire aucun autre fichier.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("poste", {
  version: () => ipcRenderer.invoke("poste:version"),
  choisirDossier: () => ipcRenderer.invoke("poste:choisir-dossier"),
  surveiller: (opts) => ipcRenderer.invoke("poste:surveiller", opts || {}),
  arreter: () => ipcRenderer.invoke("poste:arreter"),
  // rappel pour chaque fichier écrit par la perceuse : { nom, chemin, octets, sha256, taille, recu_le } ou { erreur }
  surFichier: (rappel) => {
    const f = (_e, msg) => rappel(msg);
    ipcRenderer.on("poste:fichier", f);
    return () => ipcRenderer.removeListener("poste:fichier", f);
  },
});
