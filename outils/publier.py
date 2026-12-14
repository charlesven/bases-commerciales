#!/usr/bin/env python3
"""Publie les bases commerciales sur le minisite https://charlesven.github.io/bases-commerciales/.

Les pages viennent des projets (sources de vérité, à ne pas éditer ici) :
  Ceramist   : ceramist_commercial/page/index.html + base.json
  Predisport : predisport_commercial/artefact/index.html + base.json
  Toiture    : toiture_commercial/page/index.html + base.json (python3 -I toiture_commercial/scripts/exporter_page.py)
  Cyber      : cyber_commercial/page/index.html + base.json (python3 -I cyber_commercial/scripts/exporter_page.py)
Le script :
  1. recopie chaque page dans <base>/index.html en la branchant sur commun.js (connexion AdminTool, suivi partagé)
     et sur journal.js (« Actions et relances » : journal des actions, relances, campagnes) ;
  2. compresse base.json et l'envoie dans le seau PRIVÉ `bases-commerciales` du projet Supabase AdminTool
     (jamais dans le dépôt GitHub, qui est public : il ne contient que du code) ;
  3. commite et pousse le site (sauf --sans-git).

Usage (depuis n'importe où) :
  python3 -I bases-commerciales/outils/publier.py                 # toutes les bases
  python3 -I bases-commerciales/outils/publier.py predisport      # une seule
  python3 -I bases-commerciales/outils/publier.py --sans-envoi    # pages seulement, sans toucher aux données
Jeton : ~/.supabase/access-token (CLI Supabase connectée). Python standard seulement.
"""

import argparse
import gzip
import hashlib
import json
import pathlib
import subprocess
import sys
import urllib.request

SITE = pathlib.Path(__file__).resolve().parents[1]
DEV = SITE.parent
PROJET = "ngkqxnjbzyutbnralfss"  # AdminTool
SEAU = "bases-commerciales"
BASES = {
    "ceramist": DEV / "ceramist_commercial/page",
    "predisport": DEV / "predisport_commercial/artefact",
    "toiture": DEV / "toiture_commercial/page",
    "cyber": DEV / "cyber_commercial/page",
}


def page(nom: str, dossier: pathlib.Path) -> None:
    html = (dossier / "index.html").read_text(encoding="utf-8")
    # L'empreinte de commun.js dans son adresse : un navigateur qui garde l'ancien en mémoire le recharge dès qu'il
    # change (sans elle, la page restait sur l'ancienne connexion par code après une mise à jour, le 08/12/2026).
    version = hashlib.sha256((SITE / "commun.js").read_bytes()).hexdigest()[:10]
    journal = hashlib.sha256((SITE / "journal.js").read_bytes()).hexdigest()[:10]
    remplacements = [
        ('<html lang="fr">', f'<html lang="fr" data-base="{nom}">'),
        ('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="robots" content="noindex, nofollow">'),
        ("fetch('base.json')", "ouvrirBase()"),
        ("<script>", f'<script src="../commun.js?v={version}"></script>\n<script src="../journal.js?v={journal}"></script>\n<script>'),
    ]
    for avant, apres in remplacements:
        if html.count(avant) != 1:
            sys.exit(f"{nom} : « {avant} » doit apparaître une seule fois dans {dossier / 'index.html'} (trouvé {html.count(avant)})")
        html = html.replace(avant, apres)
    (SITE / nom).mkdir(exist_ok=True)
    (SITE / nom / "index.html").write_text(html, encoding="utf-8")
    print(f"{nom} : page recopiée")


def cle_service() -> str:
    jeton = pathlib.Path.home().joinpath(".supabase/access-token").read_text().strip()
    req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{PROJET}/api-keys?reveal=true",
                                 headers={"Authorization": "Bearer " + jeton, "User-Agent": "bases-commerciales"})
    cles = json.load(urllib.request.urlopen(req, timeout=30))
    return next(c["api_key"] for c in cles if c.get("name") == "service_role")


def envoyer(nom: str, dossier: pathlib.Path, cle: str) -> None:
    brut = (dossier / "base.json").read_bytes()
    json.loads(brut)  # refuse un fichier abîmé
    donnees = gzip.compress(brut, 9)
    req = urllib.request.Request(
        f"https://{PROJET}.supabase.co/storage/v1/object/{SEAU}/{nom}.json.gz", data=donnees, method="POST",
        headers={"apikey": cle, "Authorization": "Bearer " + cle, "Content-Type": "application/gzip",
                 "x-upsert": "true", "Cache-Control": "no-cache", "User-Agent": "bases-commerciales"})
    urllib.request.urlopen(req, timeout=300).read()
    print(f"{nom} : {len(brut) / 1e6:.1f} Mo → {len(donnees) / 1e6:.1f} Mo envoyés (seau privé)")


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("bases", nargs="*", help="ceramist, predisport, toiture, cyber (défaut : toutes)")
    a.add_argument("--sans-envoi", action="store_true")
    a.add_argument("--sans-git", action="store_true")
    args = a.parse_args()
    choix = args.bases or list(BASES)
    if set(choix) - set(BASES):
        a.error("bases possibles : " + ", ".join(BASES))
    cle = None if args.sans_envoi else cle_service()
    for nom in choix:
        page(nom, BASES[nom])
        if cle:
            envoyer(nom, BASES[nom], cle)
    if not args.sans_git:
        git = lambda *c: subprocess.run(["git", "-C", str(SITE), *c], check=True, capture_output=True, text=True).stdout
        git("add", "-A")
        if git("status", "--porcelain").strip():
            git("commit", "-m", "Pages des bases commerciales mises à jour")
            git("push")
            print("site poussé : https://charlesven.github.io/bases-commerciales/ (en ligne sous une minute)")
        else:
            print("site inchangé")


if __name__ == "__main__":
    main()
