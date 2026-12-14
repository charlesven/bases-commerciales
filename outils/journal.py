#!/usr/bin/env python3
"""Journal des actions commerciales, relances et campagnes des bases Ceramist, Predisport, Toiture et Cyber.

Ce que la page du minisite montre (fiche › « Actions et relances », boutons « Relances » et « Journal ») se lit et
s'écrit aussi d'ici, pour noter ce qui est fait pendant une session de travail et le retrouver dans les bases SQLite.
La référence est en ligne : tables `commercial_actions` et `commercial_campagnes` du projet Supabase AdminTool
(migration AdminTool/supabase/sql/0013). Ce script n'envoie rien à personne : il consigne.

    python3 -I outils/journal.py chercher toiture "dupont rennes"          # retrouver l'identifiant d'une fiche
    python3 -I outils/journal.py noter toiture 123456789 --canal email --objet "Présentation" \
            --resultat envoye --relance +7 --suite "Relancer si pas de réponse" --campagne 2026-12-bretagne
    python3 -I outils/journal.py importer toiture envoi.csv --campagne 2026-12-bretagne --relance +7
    python3 -I outils/journal.py relances                                  # ce qui est à relancer, toutes bases
    python3 -I outils/journal.py journal toiture --depuis 2026-12-01
    python3 -I outils/journal.py fait toiture 3f2a91c4                      # relance traitée (début de l'identifiant)
    python3 -I outils/journal.py reporter toiture 3f2a91c4 +5
    python3 -I outils/journal.py campagne toiture 2026-12-bretagne --nom "Couvreurs de Bretagne" --canal email
    python3 -I outils/journal.py campagnes
    python3 -I outils/journal.py synchroniser                              # recopie dans les trois bases SQLite

Une relance = une action dont `date_suite` est posée et que rien n'a encore soldée. Noter une nouvelle action sur
une fiche solde ses relances en attente (sauf --garder-relances). Un résultat « desinscription » vaut opposition :
la fiche passe en « Ne pas contacter » et `synchroniser` l'inscrit dans `data/opposition.csv` du projet.

Jeton : ~/.supabase/access-token (CLI Supabase connectée), comme publier.py. Python standard seulement.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import argparse
import csv
import datetime as dt
import json
import os
import re
import sqlite3
import threading
import urllib.error
import urllib.parse
import urllib.request

from publier import BASES, DEV, PROJET, cle_service

CANAUX = {"email": "E-mail", "telephone": "Appel", "sms": "SMS", "instagram": "Instagram", "facebook": "Facebook",
          "linkedin": "LinkedIn", "courrier": "Courrier", "rencontre": "Rencontre", "note": "Note", "autre": "Autre"}
SENS = {"sortant": "envoyé", "entrant": "reçu", "interne": "note"}
RESULTATS = {"": "", "envoye": "Envoyé", "sans_reponse": "Sans réponse", "rebond": "Adresse en erreur",
             "reponse": "Réponse reçue", "interesse": "Intéressé", "rendez_vous": "Rendez-vous pris", "essai": "Essai",
             "client": "Client", "refus": "Refus", "desinscription": "Ne veut plus être contacté"}
STATUTS_CAMPAGNE = ("brouillon", "validee", "en_cours", "terminee")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
JOUR = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ID_CAMPAGNE = re.compile(r"^[a-z0-9][a-z0-9-]{1,78}$")
TEXTES_ACTION = {"fiche_id": 200, "fiche_nom": 300, "canal": 30, "campagne": 80, "adresse": 200, "objet": 300,
                 "contenu": 20000, "resultat": 40, "suite": 500, "auteur": 60}
TEXTES_CAMPAGNE = {"nom": 200, "canal": 30, "objet": 300, "message": 20000, "cible": 1000, "notes": 4000}
COLONNES_LISTE = ("id,base,fiche_id,fiche_nom,fait_le,canal,sens,campagne,adresse,objet,resultat,suite,date_suite,"
                  "suite_faite_le,auteur")
LOT = 500

# Où chaque base range ses fiches : la table qui les porte, et le dossier des fichiers saisis (quand il existe).
PROJETS = {
    "ceramist": {"sqlite": DEV / "ceramist_commercial/ceramistes.sqlite", "table": "fiches",
                 "data": DEV / "ceramist_commercial/data", "suivi": "suivi_crm"},
    "predisport": {"sqlite": DEV / "predisport_commercial/prospects.sqlite", "table": "acteurs",
                   "data": None, "suivi": "suivi"},
    "toiture": {"sqlite": DEV / "toiture_commercial/couvreurs.sqlite", "table": "fiches",
                "data": DEV / "toiture_commercial/data", "suivi": "suivi_crm"},
    "cyber": {"sqlite": DEV / "cyber_commercial/entreprises.sqlite", "table": "fiches",
              "data": DEV / "cyber_commercial/data", "suivi": "suivi_crm"},
}
COLONNES_INTERACTIONS = ["id", "date", "fiche", "canal", "sens", "campagne", "adresse", "objet", "resultat", "suite",
                         "date_suite", "suite_faite", "auteur", "contenu", "horodatage", "fiche_nom"]
COLONNES_CAMPAGNES_EN_LIGNE = ["id", "nom", "date_debut", "date_fin", "canal", "objet", "message", "cible", "statut",
                               "notes"]


class Refus(ValueError):
    """Requête mal formée : le message est montré tel quel."""


# ---------------------------------------------------------------- accès à la base en ligne

_cle: str | None = None
_verrou = threading.Lock()


def cle() -> str:
    global _cle
    with _verrou:
        if _cle is None:
            _cle = cle_service()
        return _cle


def rest(methode: str, requete: str, corps: object = None, entetes: dict | None = None):
    k = cle()
    req = urllib.request.Request(
        f"https://{PROJET}.supabase.co/rest/v1/{requete}", method=methode,
        data=None if corps is None else json.dumps(corps).encode("utf-8"),
        headers={"apikey": k, "Authorization": "Bearer " + k, "User-Agent": "bases-commerciales",
                 "Content-Type": "application/json", **(entetes or {})})
    brut = urllib.request.urlopen(req, timeout=60).read()
    return json.loads(brut) if brut else None


def tout(requete: str) -> list[dict]:
    lignes, debut = [], 0
    while True:
        lot = rest("GET", requete, entetes={"Range": f"{debut}-{debut + 999}"})
        lignes += lot
        if len(lot) < 1000:
            return lignes
        debut += 1000


def q(valeur: str) -> str:
    return urllib.parse.quote(valeur, safe="")


def liste_in(valeurs) -> str:
    return q("(" + ",".join('"' + v.replace("\\", "\\\\").replace('"', '\\"') + '"' for v in valeurs) + ")")


# ---------------------------------------------------------------- contrôle de ce qui entre

def _texte(v, maxi: int, champ: str) -> str:
    if v is None:
        return ""
    if not isinstance(v, str):
        raise Refus(f"{champ} : texte attendu")
    v = v.strip()
    if len(v) > maxi:
        raise Refus(f"{champ} : {maxi} caractères au plus")
    return v


def _instant(v, champ: str) -> str | None:
    """Date (AAAA-MM-JJ, posée à midi) ou instant ISO → instant ISO avec fuseau."""
    if v in (None, ""):
        return None
    if not isinstance(v, str):
        raise Refus(f"{champ} : date attendue")
    try:
        if JOUR.match(v):
            d = dt.datetime.combine(dt.date.fromisoformat(v), dt.time(12)).astimezone()
        else:
            d = dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
            if d.tzinfo is None:
                d = d.astimezone()
    except ValueError:
        raise Refus(f"{champ} : date illisible") from None
    return d.isoformat(timespec="seconds")


def _jour(v, champ: str) -> str | None:
    if v in (None, ""):
        return None
    if not isinstance(v, str) or not JOUR.match(v):
        raise Refus(f"{champ} : date AAAA-MM-JJ attendue")
    try:
        dt.date.fromisoformat(v)
    except ValueError:
        raise Refus(f"{champ} : date impossible") from None
    return v


def action_propre(a: object, *, partiel: bool = False) -> dict:
    """Ne garde que les champs connus, bornés. `partiel` : correction d'une action (seuls les champs donnés)."""
    if not isinstance(a, dict):
        raise Refus("action : objet attendu")
    r: dict = {}
    for k, maxi in TEXTES_ACTION.items():
        if k in a or not partiel:
            r[k] = _texte(a.get(k), maxi, k)
    if partiel:
        r.pop("fiche_id", None)  # une action ne change pas de fiche
    elif not r["fiche_id"]:
        raise Refus("fiche_id manquant")
    if "canal" in r and not re.fullmatch(r"[a-z_]{1,30}", r["canal"] or "email"):
        raise Refus("canal inconnu")
    if "canal" in r and not r["canal"]:
        r["canal"] = "email"
    if "resultat" in r and not re.fullmatch(r"[a-z_]{0,40}", r["resultat"]):
        raise Refus("résultat inconnu")
    if "campagne" in r and r["campagne"] and not ID_CAMPAGNE.match(r["campagne"]):
        raise Refus("campagne : identifiant en minuscules, chiffres et tirets")
    if "sens" in a or not partiel:
        r["sens"] = a.get("sens") or "sortant"
        if r["sens"] not in SENS:
            raise Refus("sens : sortant, entrant ou interne")
    if "fait_le" in a or not partiel:
        r["fait_le"] = _instant(a.get("fait_le"), "fait_le") or dt.datetime.now().astimezone().isoformat(timespec="seconds")
    if "date_suite" in a or not partiel:
        r["date_suite"] = _jour(a.get("date_suite"), "date_suite")
    if "suite_faite_le" in a or not partiel:
        r["suite_faite_le"] = _instant(a.get("suite_faite_le"), "suite_faite_le")
    return r


def campagne_propre(c: object) -> dict:
    if not isinstance(c, dict):
        raise Refus("campagne : objet attendu")
    ident = c.get("id")
    if not isinstance(ident, str) or not ID_CAMPAGNE.match(ident):
        raise Refus("campagne : identifiant en minuscules, chiffres et tirets (2 à 79 caractères)")
    r = {"id": ident}
    for k, maxi in TEXTES_CAMPAGNE.items():
        r[k] = _texte(c.get(k), maxi, k)
    if not r["nom"]:
        raise Refus("campagne : nom manquant")
    r["statut"] = c.get("statut") or "brouillon"
    if r["statut"] not in STATUTS_CAMPAGNE:
        raise Refus("campagne : statut inconnu")
    r["date_debut"] = _jour(c.get("date_debut"), "date_debut")
    r["date_fin"] = _jour(c.get("date_fin"), "date_fin")
    return r


def _uuids(v, champ: str) -> list[str]:
    if not isinstance(v, list) or len(v) > LOT or not all(isinstance(x, str) and UUID.match(x) for x in v):
        raise Refus(f"{champ} : liste d'identifiants attendue ({LOT} au plus)")
    return v


# ---------------------------------------------------------------- lire et écrire (même contrat que la fonction Edge)

def lire(base: str, fiche: str | None = None, *, complet: bool = False) -> dict:
    """Sans `fiche` : toutes les actions de la base (sans le contenu des messages, sauf `complet`) et les campagnes.
    Avec `fiche` : les actions de cette fiche, contenu compris."""
    if base not in BASES:
        raise Refus("Base inconnue")
    if fiche is not None:
        return {"actions": tout(f"commercial_actions?select=*&base=eq.{base}&fiche_id=eq.{q(fiche)}&order=fait_le.desc")}
    colonnes = "*" if complet else COLONNES_LISTE
    return {"actions": tout(f"commercial_actions?select={colonnes}&base=eq.{base}&order=fait_le.desc,id"),
            "campagnes": tout(f"commercial_campagnes?select=*&base=eq.{base}&order=cree_le.desc")}


def ecrire(corps: object, *, auteur: str = "", cree_par: str | None = None) -> dict:
    """{base, solder?:[ids], actions?:[…]} | {base, action:{id,…}} | {base, supprimer_action:id} | {base, campagne:{…}}"""
    if not isinstance(corps, dict) or corps.get("base") not in BASES:
        raise Refus("Base inconnue")
    base = corps["base"]
    maintenant = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    if "campagne" in corps:
        c = campagne_propre(corps["campagne"])
        lignes = rest("POST", "commercial_campagnes?on_conflict=base,id", {**c, "base": base, "maj_le": maintenant},
                      {"Prefer": "resolution=merge-duplicates,return=representation"})
        return {"campagne": lignes[0]}
    if "supprimer_action" in corps:
        ident = corps["supprimer_action"]
        if not isinstance(ident, str) or not UUID.match(ident):
            raise Refus("Identifiant d'action invalide")
        rest("DELETE", f"commercial_actions?id=eq.{ident}&base=eq.{base}")
        return {"ok": True}
    if "action" in corps:
        a = corps["action"]
        if not isinstance(a, dict) or not isinstance(a.get("id"), str) or not UUID.match(a["id"]):
            raise Refus("Identifiant d'action invalide")
        champs = action_propre(a, partiel=True)
        if not champs:
            raise Refus("Rien à corriger")
        lignes = rest("PATCH", f"commercial_actions?id=eq.{a['id']}&base=eq.{base}", {**champs, "maj_le": maintenant},
                      {"Prefer": "return=representation"})
        if not lignes:
            raise Refus("Action introuvable")
        return {"action": lignes[0]}
    if "solder" not in corps and "actions" not in corps:
        raise Refus("Requête invalide")
    rep: dict = {"ok": True}
    # Tout est contrôlé avant la première écriture : une requête refusée ne solde rien.
    a_solder = _uuids(corps.get("solder", []), "solder")
    brutes = corps.get("actions", [])
    if not isinstance(brutes, list) or len(brutes) > LOT:
        raise Refus(f"actions : liste attendue ({LOT} au plus)")
    lignes = []
    for a in brutes:
        p = action_propre(a)
        p["auteur"] = p["auteur"] or auteur
        lignes.append({**p, "base": base, "cree_par": cree_par})
    if a_solder:
        rest("PATCH", f"commercial_actions?id=in.({','.join(a_solder)})&base=eq.{base}&suite_faite_le=is.null",
             {"suite_faite_le": maintenant, "maj_le": maintenant}, {"Prefer": "return=minimal"})
    if lignes:
        rep["actions"] = rest("POST", "commercial_actions", lignes, {"Prefer": "return=representation"})
    return rep


# ---------------------------------------------------------------- fiches des projets (bases SQLite)

def ouvrir_sqlite(base: str, *, ecriture: bool = False) -> sqlite3.Connection:
    chemin = PROJETS[base]["sqlite"]
    if not chemin.exists():
        raise SystemExit(f"{base} : {chemin} absent (reconstruire la base du projet)")
    cx = sqlite3.connect(chemin, timeout=30) if ecriture else sqlite3.connect(chemin.as_uri() + "?mode=ro", uri=True)
    cx.row_factory = sqlite3.Row
    return cx


def fiche_locale(base: str, ident: str) -> dict | None:
    cx = ouvrir_sqlite(base)
    try:
        colonnes = {r[1] for r in cx.execute(f"PRAGMA table_info({PROJETS[base]['table']})")}
        voulu = [c for c in ("id", "nom", "email", "telephone", "siren", "commune") if c in colonnes]
        r = cx.execute(f"SELECT {', '.join(voulu)} FROM {PROJETS[base]['table']} WHERE id = ?", (ident,)).fetchone()
        return dict(r) if r else None
    finally:
        cx.close()


def chercher(base: str, texte: str, limite: int = 20) -> list[dict]:
    cx = ouvrir_sqlite(base)
    try:
        table = PROJETS[base]["table"]
        colonnes = {r[1] for r in cx.execute(f"PRAGMA table_info({table})")}
        dans = [c for c in ("id", "nom", "email", "commune", "siren", "telephone", "site_web") if c in colonnes]
        mots = [m for m in texte.lower().split() if m]
        ou = " || ' ' || ".join(f"lower(coalesce({c}, ''))" for c in dans)
        sql = (f"SELECT {', '.join(c for c in ('id', 'nom', 'commune', 'email', 'telephone') if c in colonnes)} FROM {table} "
               f"WHERE {' AND '.join(f'({ou}) LIKE ?' for _ in mots) or '1'} "
               f"ORDER BY {'score DESC' if 'score' in colonnes else 'nom'} LIMIT ?")
        return [dict(r) for r in cx.execute(sql, [f"%{m}%" for m in mots] + [limite])]
    finally:
        cx.close()


# ---------------------------------------------------------------- recopie dans les bases SQLite des projets

def jour_local(instant: str | None) -> str:
    if not instant:
        return ""
    return dt.datetime.fromisoformat(instant.replace("Z", "+00:00")).astimezone().date().isoformat()


def interaction(a: dict) -> dict:
    """Une action en ligne, sous les noms de colonnes de la table `interactions` des bases SQLite."""
    return {"id": a["id"], "date": jour_local(a["fait_le"]), "fiche": a["fiche_id"], "canal": a["canal"],
            "sens": a["sens"], "campagne": a["campagne"], "adresse": a["adresse"], "objet": a["objet"],
            "resultat": a["resultat"], "suite": a["suite"], "date_suite": a["date_suite"] or "",
            "suite_faite": jour_local(a["suite_faite_le"]), "auteur": a["auteur"], "contenu": a.get("contenu", ""),
            "horodatage": a["fait_le"], "fiche_nom": a["fiche_nom"]}


def etat_fiches(actions: list[dict], suivi: dict[str, dict]) -> dict[str, dict]:
    """Où en est chaque fiche touchée : ce que la page a enregistré (suivi), complété par ce que disent les actions.
    Un message parti fait passer « à qualifier » ou « à contacter » à « contacté » ; une désinscription ferme la fiche."""
    etat: dict[str, dict] = {}
    for ident, d in suivi.items():
        etat[ident] = {"statut": d.get("statut") or "", "date_dernier_contact": d.get("date_dernier_contact") or "",
                       "prochaine_action": d.get("prochaine_action") or "", "notes": d.get("notes") or "",
                       "maj": d.get("_maj") or ""}
    for a in sorted(actions, key=lambda x: x["fait_le"]):
        e = etat.setdefault(a["fiche_id"], {"statut": "", "date_dernier_contact": "", "prochaine_action": "", "notes": "", "maj": ""})
        jour = jour_local(a["fait_le"])
        if a["sens"] != "interne" and jour > e["date_dernier_contact"]:
            e["date_dernier_contact"] = jour
        if a["sens"] == "sortant" and e["statut"] in ("", "a_qualifier", "a_contacter"):
            e["statut"] = "contacte"
        if a["resultat"] == "desinscription":
            e["statut"] = "ne_pas_contacter"
        e["maj"] = max(e["maj"], a.get("maj_le") or a["fait_le"])
    ouvertes: dict[str, dict] = {}
    for a in actions:
        if a["date_suite"] and not a["suite_faite_le"]:
            if a["fiche_id"] not in ouvertes or a["date_suite"] < ouvertes[a["fiche_id"]]["date_suite"]:
                ouvertes[a["fiche_id"]] = a
    for ident, a in ouvertes.items():
        if etat[ident]["statut"] == "ne_pas_contacter":
            continue  # plus rien à relancer chez qui ne veut plus être contacté
        etat[ident]["prochaine_action"] = f"{a['date_suite']} : {a['suite'] or 'relancer'}"
    return etat


def lire_csv(chemin: Path) -> tuple[list[str], list[dict]]:
    if not chemin.exists():
        return [], []
    with chemin.open(encoding="utf-8", newline="") as f:
        lecteur = csv.DictReader(f)
        return list(lecteur.fieldnames or []), list(lecteur)


def ecrire_csv(chemin: Path, colonnes: list[str], lignes: list[dict]) -> None:
    provisoire = chemin.with_name(chemin.name + ".tmp")  # écrit à côté puis remplacé : jamais de fichier à moitié écrit
    with provisoire.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=colonnes, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        for ligne in lignes:
            w.writerow({c: ligne.get(c, "") or "" for c in colonnes})
    os.replace(provisoire, chemin)


def _table(cx: sqlite3.Connection, nom: str, colonnes: list[str]) -> list[str]:
    """Crée la table si elle manque, ajoute les colonnes qui manquent ; rend ses colonnes."""
    cx.execute(f"CREATE TABLE IF NOT EXISTS {nom} ({', '.join(c + ' TEXT' for c in colonnes)})")
    la = [r[1] for r in cx.execute(f"PRAGMA table_info({nom})")]
    for c in colonnes:
        if c not in la:
            cx.execute(f"ALTER TABLE {nom} ADD COLUMN {c} TEXT DEFAULT ''")
            la.append(c)
    return la


def _remplir(cx: sqlite3.Connection, nom: str, colonnes: list[str], lignes: list[dict]) -> None:
    cx.execute(f"DELETE FROM {nom}")
    cx.executemany(f"INSERT INTO {nom} ({', '.join(colonnes)}) VALUES ({', '.join('?' * len(colonnes))})",
                   [[("" if l.get(c) is None else l.get(c)) for c in colonnes] for l in lignes])


def synchroniser(base: str) -> str:
    """Recopie actions, campagnes et suivi en ligne dans la base SQLite du projet (et ses fichiers saisis)."""
    p = PROJETS[base]
    j = lire(base, complet=True)
    suivi = {x["fiche_id"]: {**(x["donnees"] or {}), "_maj": x["maj_le"]}
             for x in tout(f"commercial_suivi?select=fiche_id,donnees,maj_le&base=eq.{base}")}
    interactions = [interaction(a) for a in sorted(j["actions"], key=lambda a: (a["fait_le"], a["id"]))]
    campagnes = [{**c, "date_debut": c["date_debut"] or "", "date_fin": c["date_fin"] or ""} for c in j["campagnes"]]
    colonnes_campagnes = list(COLONNES_CAMPAGNES_EN_LIGNE)
    nouvelles_oppositions = 0
    if p["data"]:
        # Les fichiers saisis du projet restent la source de sa reconstruction : on y recopie ce qui vient d'en
        # ligne (identifiant = UUID) sans toucher aux lignes tapées à la main.
        entete, anciennes = lire_csv(p["data"] / "interactions.csv")
        a_la_main = [l for l in anciennes if not UUID.match(l.get("id") or "")]
        interactions = a_la_main + interactions
        ecrire_csv(p["data"] / "interactions.csv",
                   COLONNES_INTERACTIONS + [c for c in entete if c not in COLONNES_INTERACTIONS], interactions)
        entete, anciennes = lire_csv(p["data"] / "campagnes.csv")
        en_ligne = {c["id"] for c in campagnes}
        campagnes = [l for l in anciennes if l.get("id") not in en_ligne] + campagnes
        colonnes_campagnes = entete + [c for c in COLONNES_CAMPAGNES_EN_LIGNE if c not in entete]
        ecrire_csv(p["data"] / "campagnes.csv", colonnes_campagnes, campagnes)
    etat = etat_fiches(j["actions"], suivi)
    if p["data"]:
        nouvelles_oppositions = inscrire_oppositions(base, j["actions"], etat)
    cx = ouvrir_sqlite(base, ecriture=True)
    try:
        with cx:
            _remplir(cx, "interactions", _table(cx, "interactions", COLONNES_INTERACTIONS), interactions)
            _remplir(cx, "campagnes", _table(cx, "campagnes", colonnes_campagnes), campagnes)
            cols = _table(cx, p["suivi"], ["id", "statut", "date_dernier_contact", "prochaine_action", "notes", "maj"])
            _remplir(cx, p["suivi"], cols, [{"id": k, **v, "statut": v["statut"] or None} for k, v in etat.items()])
            cx.execute("DROP VIEW IF EXISTS relances")
            cx.execute(f"""CREATE VIEW relances AS
  SELECT i.date_suite, i.suite, i.fiche, coalesce(f.nom, i.fiche_nom) AS nom, f.email, f.telephone, i.campagne,
         i.canal, i.objet, i.date AS date_action, i.resultat, i.id AS interaction,
         CASE WHEN i.date_suite < date('now', 'localtime') THEN 'en retard'
              WHEN i.date_suite = date('now', 'localtime') THEN 'aujourd''hui' ELSE 'à venir' END AS echeance
  FROM interactions i LEFT JOIN {p['table']} f ON f.id = i.fiche
  WHERE i.date_suite <> '' AND coalesce(i.suite_faite, '') = '' ORDER BY i.date_suite""")
    finally:
        cx.close()
    ouvertes = sum(1 for a in j["actions"] if a["date_suite"] and not a["suite_faite_le"])
    return (f"{base} : {len(j['actions'])} action(s), {len(j['campagnes'])} campagne(s), {ouvertes} relance(s) en attente, "
            f"{len(etat)} fiche(s) suivie(s) → {p['sqlite'].name}"
            + (f" ; {nouvelles_oppositions} opposition(s) ajoutée(s) à data/opposition.csv" if nouvelles_oppositions else ""))


def inscrire_oppositions(base: str, actions: list[dict], etat: dict[str, dict]) -> int:
    """« Ne veut plus être contacté » (résultat d'une action) ou statut « Ne pas contacter » posé dans la page : la
    fiche entre dans data/opposition.csv, que la reconstruction du projet applique à tous ses exports. Une ligne n'en
    est jamais retirée d'ici : un statut posé par erreur se corrige dans la page ET dans ce fichier."""
    refus = [a for a in actions if a["resultat"] == "desinscription"]
    deja = {a["fiche_id"] for a in refus}
    refus += [{"fiche_id": k, "fiche_nom": "", "adresse": "", "canal": "statut posé dans la page", "fait_le": e["maj"] or None}
              for k, e in etat.items() if e["statut"] == "ne_pas_contacter" and k not in deja]
    if not refus:
        return 0
    chemin = PROJETS[base]["data"] / "opposition.csv"
    entete, lignes = lire_csv(chemin)
    if not entete:
        return 0
    connus = {(l.get("siren") or "", (l.get("email") or "").lower(), l.get("telephone") or "") for l in lignes}
    ajouts = 0
    for a in refus:
        f = fiche_locale(base, a["fiche_id"]) or {}
        adresse = a["adresse"].strip()
        ligne = {"siren": f.get("siren") or "", "email": (adresse if "@" in adresse else f.get("email") or "").lower(),
                 "telephone": (adresse if adresse and "@" not in adresse else f.get("telephone") or "") if "telephone" in entete else "",
                 "date_demande": jour_local(a["fait_le"]) or dt.date.today().isoformat(), "canal": a["canal"],
                 "notes": f"journal des actions, fiche {a['fiche_id']} ({a['fiche_nom'] or f.get('nom') or ''})"}
        cle_ligne = (ligne["siren"], ligne["email"], ligne["telephone"])
        if cle_ligne in connus or not any(cle_ligne):
            continue
        connus.add(cle_ligne)
        lignes.append(ligne)
        ajouts += 1
    if ajouts:
        ecrire_csv(chemin, entete, lignes)
    return ajouts


# ---------------------------------------------------------------- ligne de commande

def date_arg(v: str | None) -> str | None:
    """AAAA-MM-JJ, ou +N (dans N jours)."""
    if not v:
        return None
    if re.fullmatch(r"\+\d{1,3}", v):
        return (dt.date.today() + dt.timedelta(days=int(v))).isoformat()
    if not JOUR.match(v):
        raise SystemExit(f"date attendue : AAAA-MM-JJ ou +N jours (reçu « {v} »)")
    return v


def fr(jour: str | None) -> str:
    return f"{jour[8:10]}/{jour[5:7]}/{jour[:4]}" if jour else ""


def trouver_action(base: str, debut: str, actions: list[dict]) -> dict:
    proches = [a for a in actions if a["id"].startswith(debut.lower())]
    if len(proches) != 1:
        raise SystemExit(f"{base} : {len(proches)} action(s) dont l'identifiant commence par « {debut} »")
    return proches[0]


def ligne_action(a: dict) -> str:
    morceaux = [fr(jour_local(a["fait_le"])), a["id"][:8], CANAUX.get(a["canal"], a["canal"]), SENS[a["sens"]],
                a["fiche_nom"] or a["fiche_id"]]
    if a["objet"]:
        morceaux.append("« " + a["objet"] + " »")
    if a["resultat"]:
        morceaux.append(RESULTATS.get(a["resultat"], a["resultat"]).lower())
    if a["campagne"]:
        morceaux.append("campagne " + a["campagne"])
    if a["date_suite"]:
        morceaux.append(("relance faite" if a["suite_faite_le"] else "à relancer le " + fr(a["date_suite"]))
                        + (f" ({a['suite']})" if a["suite"] else ""))
    return " · ".join(morceaux)


def options_action(p: argparse.ArgumentParser) -> None:
    p.add_argument("--canal", default="email", choices=list(CANAUX))
    p.add_argument("--sens", default="sortant", choices=list(SENS))
    p.add_argument("--objet", default="")
    p.add_argument("--contenu", default="", help="texte du message ou compte rendu")
    p.add_argument("--contenu-fichier", type=Path, help="le même, lu dans un fichier")
    p.add_argument("--resultat", default="", choices=list(RESULTATS))
    p.add_argument("--campagne", default="")
    p.add_argument("--adresse", default="", help="e-mail ou numéro utilisé")
    p.add_argument("--date", help="jour de l'action (défaut : maintenant)")
    p.add_argument("--relance", help="date de la relance : AAAA-MM-JJ ou +N jours")
    p.add_argument("--suite", default="", help="ce qu'il faudra faire à la relance")
    p.add_argument("--auteur", default="claude")
    p.add_argument("--garder-relances", action="store_true", help="ne pas solder les relances en attente de la fiche")


def action_depuis(args, fiche_id: str, fiche_nom: str, surcharge: dict | None = None) -> dict:
    s = surcharge or {}
    contenu = args.contenu_fichier.read_text(encoding="utf-8") if args.contenu_fichier else args.contenu
    return {"fiche_id": fiche_id, "fiche_nom": fiche_nom, "canal": s.get("canal") or args.canal,
            "sens": s.get("sens") or args.sens, "objet": s.get("objet") or args.objet,
            "contenu": s.get("contenu") or contenu, "resultat": s.get("resultat") or args.resultat,
            "campagne": s.get("campagne") or args.campagne, "adresse": s.get("adresse") or args.adresse,
            "fait_le": date_arg(s.get("date") or args.date), "date_suite": date_arg(s.get("date_suite") or args.relance),
            "suite": s.get("suite") or args.suite, "auteur": s.get("auteur") or args.auteur}


def verifier_campagne(base: str, ident: str) -> None:
    if ident and not rest("GET", f"commercial_campagnes?select=id&base=eq.{base}&id=eq.{q(ident)}"):
        raise SystemExit(f"{base} : campagne « {ident} » inconnue (la créer d'abord : journal.py campagne {base} {ident} --nom …)")


def relances_ouvertes(base: str, fiches: list[str]) -> list[str]:
    ids: list[str] = []
    for i in range(0, len(fiches), 200):
        ids += [x["id"] for x in tout(f"commercial_actions?select=id&base=eq.{base}&fiche_id=in.{liste_in(fiches[i:i + 200])}"
                                      "&date_suite=not.is.null&suite_faite_le=is.null")]
    return ids


def enregistrer(base: str, actions: list[dict], *, garder_relances: bool) -> list[dict]:
    # Une désinscription solde toujours ce qui attendait sur la fiche : on ne relance pas qui a dit non.
    fiches = {a["fiche_id"] for a in actions if not garder_relances or a.get("resultat") == "desinscription"}
    a_solder = relances_ouvertes(base, sorted(fiches)) if fiches else []
    for i in range(0, len(a_solder), LOT):
        ecrire({"base": base, "solder": a_solder[i:i + LOT]})
    faites: list[dict] = []
    for i in range(0, len(actions), LOT):
        faites += ecrire({"base": base, "actions": actions[i:i + LOT]})["actions"]
    return faites


def main() -> None:
    a = argparse.ArgumentParser(description="Journal des actions commerciales, relances et campagnes.")
    sous = a.add_subparsers(dest="commande", required=True)
    p = sous.add_parser("chercher", help="retrouver une fiche (nom, commune, e-mail, SIREN)")
    p.add_argument("base", choices=list(BASES)); p.add_argument("texte")
    p = sous.add_parser("noter", help="consigner une action sur une fiche")
    p.add_argument("base", choices=list(BASES)); p.add_argument("fiche"); options_action(p)
    p = sous.add_parser("importer", help="consigner un lot (CSV avec une colonne fiche ou email)")
    p.add_argument("base", choices=list(BASES)); p.add_argument("fichier", type=Path); options_action(p)
    p.add_argument("--essai", action="store_true", help="contrôler le fichier sans rien écrire")
    p = sous.add_parser("relances", help="ce qui est à relancer")
    p.add_argument("base", nargs="?", choices=list(BASES)); p.add_argument("--jusqua", help="échéance limite (défaut : toutes)")
    p = sous.add_parser("journal", help="les dernières actions")
    p.add_argument("base", nargs="?", choices=list(BASES)); p.add_argument("--fiche"); p.add_argument("--campagne")
    p.add_argument("--depuis"); p.add_argument("--limite", type=int, default=40)
    p = sous.add_parser("fait", help="relance traitée, sans nouvelle action")
    p.add_argument("base", choices=list(BASES)); p.add_argument("actions", nargs="+")
    p = sous.add_parser("reporter", help="déplacer une relance")
    p.add_argument("base", choices=list(BASES)); p.add_argument("action"); p.add_argument("date")
    p = sous.add_parser("supprimer", help="retirer une action notée par erreur")
    p.add_argument("base", choices=list(BASES)); p.add_argument("action")
    p = sous.add_parser("campagne", help="créer ou corriger une campagne")
    p.add_argument("base", choices=list(BASES)); p.add_argument("id")
    for o in ("nom", "canal", "objet", "message", "cible", "notes", "debut", "fin"):
        p.add_argument("--" + o)
    p.add_argument("--message-fichier", type=Path); p.add_argument("--statut", choices=STATUTS_CAMPAGNE)
    p = sous.add_parser("campagnes", help="les campagnes et leurs résultats")
    p.add_argument("base", nargs="?", choices=list(BASES))
    p = sous.add_parser("synchroniser", help="recopier le journal dans les bases SQLite des projets")
    p.add_argument("base", nargs="?", choices=list(BASES))
    args = a.parse_args()
    bases = [args.base] if getattr(args, "base", None) else list(BASES)
    try:
        commande(args, bases)
    except Refus as e:
        raise SystemExit(f"Refusé : {e}") from None
    except urllib.error.HTTPError as e:
        raise SystemExit(f"La base en ligne a refusé ({e.code}) : {e.read().decode('utf-8', 'replace')[:300]}") from None


def commande(args, bases: list[str]) -> None:
    aujourd_hui = dt.date.today().isoformat()
    if args.commande == "chercher":
        for f in chercher(args.base, args.texte):
            print(" · ".join(str(v) for v in f.values() if v))
    elif args.commande == "noter":
        f = fiche_locale(args.base, args.fiche)
        if not f:
            raise SystemExit(f"{args.base} : fiche « {args.fiche} » inconnue (journal.py chercher {args.base} …)")
        verifier_campagne(args.base, args.campagne)
        for x in enregistrer(args.base, [action_depuis(args, f["id"], f["nom"])], garder_relances=args.garder_relances):
            print("Noté :", ligne_action(x))
    elif args.commande == "importer":
        verifier_campagne(args.base, args.campagne)
        with args.fichier.open(encoding="utf-8-sig", newline="") as fichier:
            debut = fichier.read(4096); fichier.seek(0)
            lignes = list(csv.DictReader(fichier, delimiter=";" if debut.count(";") > debut.count(",") else ","))
        cx = ouvrir_sqlite(args.base)
        table = PROJETS[args.base]["table"]
        actions, inconnues = [], []
        for n, l in enumerate(lignes, 2):
            ident, mail = (l.get("fiche") or l.get("id") or "").strip(), (l.get("email") or "").strip().lower()
            r = cx.execute(f"SELECT id, nom FROM {table} WHERE id = ?", (ident,)).fetchone() if ident else \
                cx.execute(f"SELECT id, nom FROM {table} WHERE lower(email) = ? ORDER BY score DESC", (mail,)).fetchone() if mail else None
            if not r:
                inconnues.append(f"ligne {n} : {ident or mail or 'ni fiche ni email'}")
                continue
            actions.append(action_depuis(args, r["id"], r["nom"], {**l, "adresse": l.get("adresse") or mail}))
        cx.close()
        if inconnues:
            raise SystemExit(f"{len(inconnues)} ligne(s) sans fiche retrouvée, rien n'est écrit :\n  " + "\n  ".join(inconnues[:20]))
        for x in actions:
            action_propre(x)
        if args.essai:
            print(f"{len(actions)} action(s) prête(s), rien d'écrit (--essai). Première : {actions[0] if actions else '—'}")
            return
        faites = enregistrer(args.base, actions, garder_relances=args.garder_relances)
        print(f"{len(faites)} action(s) notée(s) dans {args.base}" + (f", relance le {fr(faites[0]['date_suite'])}" if faites and faites[0]["date_suite"] else ""))
    elif args.commande == "relances":
        limite = date_arg(args.jusqua)
        for b in bases:
            ouvertes = sorted((x for x in lire(b)["actions"] if x["date_suite"] and not x["suite_faite_le"]
                               and (not limite or x["date_suite"] <= limite)), key=lambda x: x["date_suite"])
            retard = sum(1 for x in ouvertes if x["date_suite"] < aujourd_hui)
            print(f"{b} : {len(ouvertes)} relance(s) en attente, dont {retard} en retard")
            for x in ouvertes:
                quand = "EN RETARD" if x["date_suite"] < aujourd_hui else "aujourd'hui" if x["date_suite"] == aujourd_hui else "à venir"
                print(f"  {fr(x['date_suite'])} {quand:<11} {x['id'][:8]} · {x['fiche_nom'] or x['fiche_id']} ({x['fiche_id']}) · "
                      f"{x['suite'] or 'relancer'} · après {CANAUX.get(x['canal'], x['canal']).lower()} du {fr(jour_local(x['fait_le']))}"
                      + (f" · campagne {x['campagne']}" if x["campagne"] else ""))
    elif args.commande == "journal":
        depuis = date_arg(args.depuis)
        for b in bases:
            actions = lire(b, args.fiche)["actions"] if args.fiche else lire(b)["actions"]
            actions = [x for x in actions if (not args.campagne or x["campagne"] == args.campagne)
                       and (not depuis or jour_local(x["fait_le"]) >= depuis)]
            print(f"{b} : {len(actions)} action(s)" + (f", les {args.limite} dernières" if len(actions) > args.limite else ""))
            for x in actions[:args.limite]:
                print("  " + ligne_action(x))
                if args.fiche and x.get("contenu"):
                    print("      " + x["contenu"].replace("\n", "\n      "))
    elif args.commande == "fait":
        actions = lire(args.base)["actions"]
        ecrire({"base": args.base, "solder": [trouver_action(args.base, d, actions)["id"] for d in args.actions]})
        print(f"{len(args.actions)} relance(s) soldée(s)")
    elif args.commande == "reporter":
        x = trouver_action(args.base, args.action, lire(args.base)["actions"])
        r = ecrire({"base": args.base, "action": {"id": x["id"], "date_suite": date_arg(args.date), "suite_faite_le": None}})["action"]
        print("Reportée :", ligne_action(r))
    elif args.commande == "supprimer":
        x = trouver_action(args.base, args.action, lire(args.base)["actions"])
        ecrire({"base": args.base, "supprimer_action": x["id"]})
        print("Supprimée :", ligne_action(x))
    elif args.commande == "campagne":
        existante = rest("GET", f"commercial_campagnes?select=*&base=eq.{args.base}&id=eq.{q(args.id)}")
        c = dict(existante[0]) if existante else {"id": args.id}
        for o in ("nom", "canal", "objet", "message", "cible", "notes", "statut"):
            if getattr(args, o) is not None:
                c[o] = getattr(args, o)
        if args.message_fichier:
            c["message"] = args.message_fichier.read_text(encoding="utf-8")
        if args.debut:
            c["date_debut"] = date_arg(args.debut)
        if args.fin:
            c["date_fin"] = date_arg(args.fin)
        r = ecrire({"base": args.base, "campagne": c})["campagne"]
        print(f"Campagne {'corrigée' if existante else 'créée'} : {r['id']} · {r['nom']} · {r['statut']}")
    elif args.commande == "campagnes":
        for b in bases:
            j = lire(b)
            print(f"{b} : {len(j['campagnes'])} campagne(s)")
            for c in j["campagnes"]:
                siennes = [x for x in j["actions"] if x["campagne"] == c["id"]]
                parties = {x["fiche_id"] for x in siennes if x["sens"] == "sortant"}
                reponses = {x["fiche_id"] for x in siennes if x["sens"] == "entrant"}
                attente = sum(1 for x in siennes if x["date_suite"] and not x["suite_faite_le"])
                print(f"  {c['id']} · {c['nom']} · {c['statut']} · {len(parties)} fiche(s) contactée(s), "
                      f"{len(reponses)} réponse(s), {attente} relance(s) en attente")
    elif args.commande == "synchroniser":
        for b in bases:
            print(synchroniser(b))


if __name__ == "__main__":
    main()
