#!/usr/bin/env python3
"""Sert le minisite des bases commerciales EN LOCAL, sans connexion (app « Serveurs », port 8201).

En ligne, chaque page demande un code reçu par e-mail (2 codes par heure au plus) et une session par adresse :
ouvrir http://localhost:8201/ redemandait donc un code, même déjà connecté sur le site. Ici, sur ce Mac :
  - les pages sont celles du dépôt (mêmes fichiers que le site) ;
  - les fiches sont lues directement dans les projets (…_commercial/page/base.json), jamais envoyées ailleurs ;
  - le suivi commercial (statut, notes, prochaine action) et le journal des actions, des relances et des campagnes
    restent ceux du site : tables `commercial_suivi`, `commercial_actions` et `commercial_campagnes` du projet
    Supabase AdminTool, lues et écrites avec la clé de service obtenue par le jeton de la CLI (~/.supabase/access-token).
    La clé reste dans ce processus, elle ne part jamais vers le navigateur. Sans réseau ou sans jeton, les bases
    s'ouvrent quand même, le suivi est signalé indisponible.

N'écoute que sur la boucle locale (127.0.0.1 et ::1) et refuse toute requête dont l'en-tête Host ou Origin n'est
pas localhost : une page d'un autre site ouverte dans le navigateur ne peut ni lire ni écrire ici.

    python3 -I outils/serveur_local.py [--port 8201]

Python standard seulement.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import argparse
import functools
import http.server
import json
import shutil
import socket
import threading
import urllib.error
import urllib.parse
import urllib.request

import journal
from journal import cle
from publier import BASES, PROJET, SITE


def supabase(methode: str, requete: str, corps: bytes | None = None, entetes: dict | None = None) -> bytes:
    k = cle()
    req = urllib.request.Request(f"https://{PROJET}.supabase.co/rest/v1/{requete}", data=corps, method=methode,
                                 headers={"apikey": k, "Authorization": "Bearer " + k, "User-Agent": "bases-commerciales",
                                          "Content-Type": "application/json", **(entetes or {})})
    return urllib.request.urlopen(req, timeout=30).read()


class Requete(http.server.SimpleHTTPRequestHandler):
    hotes: frozenset[str] = frozenset()

    def end_headers(self) -> None:  # jamais de page gardée en cache : le dépôt est la source
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _permis(self) -> bool:
        hote = (self.headers.get("Host") or "").lower()
        origine = (self.headers.get("Origin") or "").lower()
        return hote in self.hotes and (not origine or origine in {"http://" + h for h in self.hotes})

    def _json(self, code: int, corps: object) -> None:
        donnees = json.dumps(corps, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(donnees)))
        self.end_headers()
        self.wfile.write(donnees)

    def do_GET(self) -> None:
        if not self._permis():
            return self._json(403, {"error": "Requête refusée"})
        chemin = urllib.parse.urlsplit(self.path).path
        if not chemin.startswith("/local/"):
            return super().do_GET()
        morceaux = chemin.strip("/").split("/")
        if morceaux == ["local", "etat"]:
            return self._json(200, {"local": True, "bases": [b for b, d in BASES.items() if (d / "base.json").exists()]})
        if len(morceaux) == 3 and morceaux[1] == "base" and morceaux[2].removesuffix(".json") in BASES:
            fichier = BASES[morceaux[2].removesuffix(".json")] / "base.json"
            if not fichier.exists():
                return self._json(404, {"error": "Base absente : lancer l'export de page du projet"})
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(fichier.stat().st_size))
            self.end_headers()
            with fichier.open("rb") as f:
                shutil.copyfileobj(f, self.wfile)
            return None
        if len(morceaux) == 3 and morceaux[1] == "suivi" and morceaux[2] in BASES:
            try:
                suivi: dict[str, object] = {}
                debut = 0
                while True:
                    lot = json.loads(supabase(
                        "GET", f"commercial_suivi?select=fiche_id,donnees&base=eq.{morceaux[2]}&order=fiche_id",
                        entetes={"Range": f"{debut}-{debut + 999}"}))
                    for x in lot:
                        suivi[x["fiche_id"]] = x["donnees"]
                    if len(lot) < 1000:
                        break
                    debut += 1000
                return self._json(200, {"suivi": suivi})
            except Exception as e:  # pas de réseau, pas de jeton : la base s'ouvre quand même
                return self._json(503, {"error": f"Suivi indisponible ({type(e).__name__})"})
        if len(morceaux) == 3 and morceaux[1] == "journal" and morceaux[2] in BASES:
            fiche = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("fiche", [None])[0]
            try:
                return self._json(200, journal.lire(morceaux[2], fiche))
            except Exception as e:
                return self._json(503, {"error": f"Journal indisponible ({type(e).__name__})"})
        return self._json(404, {"error": "Inconnu"})

    def do_POST(self) -> None:
        if not self._permis() or not self.headers.get("Origin"):
            return self._json(403, {"error": "Requête refusée"})
        chemin = urllib.parse.urlsplit(self.path).path
        if chemin not in ("/local/suivi", "/local/journal"):
            return self._json(404, {"error": "Inconnu"})
        try:
            taille = int(self.headers.get("Content-Length") or 0)
            if taille > (100_000 if chemin == "/local/suivi" else 4_000_000):
                return self._json(413, {"error": "Requête trop grosse"})
            corps = json.loads(self.rfile.read(taille))
        except (ValueError, json.JSONDecodeError):
            corps = None
        if chemin == "/local/journal":
            try:
                return self._json(200, journal.ecrire(corps, auteur="charles"))
            except journal.Refus as e:
                return self._json(400, {"error": str(e)})
            except urllib.error.HTTPError as e:
                return self._json(502, {"error": f"Enregistrement refusé par la base ({e.code})"})
            except Exception as e:
                return self._json(503, {"error": f"Enregistrement impossible ({type(e).__name__})"})
        if not isinstance(corps, dict) or corps.get("base") not in BASES or not isinstance(corps.get("id"), str) \
                or not corps["id"] or len(corps["id"]) > 200 or not isinstance(corps.get("donnees"), dict) \
                or len(json.dumps(corps["donnees"])) > 20_000:
            return self._json(400, {"error": "Requête invalide"})
        try:
            supabase("POST", "commercial_suivi?on_conflict=base,fiche_id",
                     json.dumps({"base": corps["base"], "fiche_id": corps["id"], "donnees": corps["donnees"]}).encode(),
                     {"Prefer": "resolution=merge-duplicates,return=minimal"})
            return self._json(200, {"ok": True})
        except urllib.error.HTTPError as e:
            return self._json(502, {"error": f"Enregistrement refusé par la base ({e.code})"})
        except Exception as e:
            return self._json(503, {"error": f"Enregistrement impossible ({type(e).__name__})"})

    def log_message(self, format: str, *args) -> None:  # journal court, lu dans l'app Serveurs
        if "/local/" in (args[0] if args else "") or (len(args) > 1 and str(args[1]) != "200"):
            super().log_message(format, *args)


class ServeurV6(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--port", type=int, default=8201)
    port = a.parse_args().port
    Requete.hotes = frozenset({f"localhost:{port}", f"127.0.0.1:{port}", f"[::1]:{port}"})
    fabrique = functools.partial(Requete, directory=str(SITE))
    serveur = http.server.ThreadingHTTPServer(("127.0.0.1", port), fabrique)
    try:  # « localhost » se résout d'abord en ::1 dans Safari : on y écoute aussi, pour ne pas attendre le repli
        v6 = ServeurV6(("::1", port), fabrique)
        threading.Thread(target=v6.serve_forever, daemon=True).start()
    except OSError:
        pass
    print(f"Bases commerciales en local, sans connexion : http://localhost:{port}/", flush=True)
    for nom, dossier in BASES.items():
        f = dossier / "base.json"
        print(f"  {nom} : " + (f"{f.stat().st_size / 1e6:.0f} Mo, {f}" if f.exists() else "base.json absent"), flush=True)
    serveur.serve_forever()


if __name__ == "__main__":
    main()
