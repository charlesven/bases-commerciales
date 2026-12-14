# Bases commerciales

Minisite https://charlesven.github.io/bases-commerciales/ : bases prospects de Ceramist, de Predisport et de Toiture
(couvreurs), consultables hors de Claude (remplace les artefacts « Base céramistes » et « Base prospects Predisport », supprimés le 07/12/2026).

- **Ce dépôt est public et ne contient que du code.** Les fiches sont dans le seau privé `bases-commerciales` du projet
  Supabase AdminTool ; le suivi (statut, notes, prochaine action) dans la table `commercial_suivi`
  (`AdminTool/supabase/sql/0011_bases_commerciales.sql`). Tout passe par la fonction Edge `bases-commerciales`
  (`AdminTool/supabase/functions/bases-commerciales`), qui exige une session AdminTool inscrite dans `admins`.
- Connexion : adresse e-mail, puis code à 6 chiffres (même compte que l'app AdminTool). Le service d'e-mail intégré de
  Supabase n'envoie que 2 codes par heure ; la session reste ouverte ensuite (renouvelée automatiquement).
- Les pages `ceramist/`, `predisport/` et `toiture/` sont **générées** depuis les projets (`ceramist_commercial/page/`,
  `predisport_commercial/artefact/`, `toiture_commercial/page/`) : ne pas les éditer ici. Après une reconstruction
  d'une base :

      python3 -I bases-commerciales/outils/publier.py [ceramist|predisport|toiture]

- **Format commun d'une base** : `index.html` + `base.json` dans le projet. `base.json` est une liste de fiches à
  plat (champs vides omis), chacune avec un `id` stable qui sert de clé au suivi ; la page lit `fetch('base.json')`
  et les services `window.claude` (`db`, `downloads`), que `publier.py` branche sur `commun.js`. Ajouter une base :
  une ligne dans `BASES` de `publier.py`, une carte dans `index.html`, son nom dans la fonction Edge et dans la
  contrainte de `commercial_suivi` (AdminTool).
- **En local, sans connexion** (app « Serveurs », port 8201) : `python3 -I outils/serveur_local.py`. Il sert les
  mêmes pages, lit les fiches directement dans les projets et tient le suivi (même table `commercial_suivi`, clé de
  service gardée dans le processus, jamais envoyée au navigateur). `commun.js` le reconnaît à `/local/etat` ; un
  simple `python3 -m http.server` redemanderait un code par e-mail. Il n'écoute que sur la boucle locale et refuse
  toute requête dont l'en-tête Host ou Origin n'est pas localhost.
- **Toiture, en ligne depuis le 08/12/2026** (accord de Charles le même jour) : fonction Edge redéployée avec
  `toiture` dans `BASES`, migration `AdminTool/supabase/sql/0012_bases_commerciales_toiture.sql` appliquée (le suivi
  d'une fiche Toiture s'enregistre), `toiture.json.gz` envoyé au seau privé. Ajouter une base = ces trois gestes, plus
  une ligne dans `BASES` de `outils/publier.py` et une carte dans `index.html`.

- **Cyber, en ligne depuis le 14/12/2026** (accord de Charles) : migration `AdminTool/supabase/sql/0014_bases_commerciales_cyber.sql` appliquée, fonction Edge redéployée avec `cyber` dans `BASES`, `cyber.json.gz` envoyé au seau privé. Base source : `Developer/cyber_commercial/entreprises.sqlite`.

- `commun.js` remplace les services de Claude des anciennes pages (`window.claude` : `db` → fonction Edge,
  `downloads` → téléchargement du navigateur) et `fetch('base.json')` → `ouvrirBase()` (lien signé 5 min, gzip).
- Export du suivi et du journal vers les bases SQLite : `python3 -I outils/journal.py synchroniser` (ci-dessous).

## Actions et relances (depuis le 09/12/2026)

Tout ce qui est fait auprès d'une fiche (e-mail, appel, message, réponse reçue, note) se consigne, avec la relance
qu'il appelle. Rien n'est envoyé d'ici : on note ce qui a été fait.

- **Où c'est rangé** : tables `commercial_actions` (une ligne par action) et `commercial_campagnes` du projet
  Supabase AdminTool (`AdminTool/supabase/sql/0013_bases_commerciales_journal.sql`), réservées au serveur. La
  fonction Edge `bases-commerciales` les sert à la page ; `outils/journal.py` les lit et les écrit depuis le Mac.
- **Une relance** = une action dont la date de suite (`date_suite`) est posée et que rien n'a encore réglée
  (`suite_faite_le` vide). Noter une nouvelle action sur la fiche règle ses relances en attente.
- **Dans la page** (`journal.js`, commun aux trois bases, branché par `publier.py`) : dans la fiche, le bloc
  « Actions et relances » (noter une action, relance à traiter, reporter, classer, historique) ; dans la barre, les
  boutons « Relances » (ce qui est en retard, du jour, des 7 jours) et « Journal » (tout ce qui a été fait, les
  campagnes et leur bilan, une action notée d'un coup pour les fiches de la liste filtrée) ; deux filtres de plus
  (« Actions et relances », « Campagne »).
- **Depuis une session de travail** : `python3 -I outils/journal.py …` (`chercher`, `noter`, `importer` un lot en
  CSV, `relances`, `journal`, `fait`, `reporter`, `supprimer`, `campagne`, `campagnes`, `synchroniser` ; exemples en
  tête du script). Les actions notées par Claude portent l'auteur « claude », celles de la page le début de
  l'adresse de connexion.
- **Statut** : un message sortant fait passer une fiche « à contacter » à « contacté » ; les résultats
  `interesse`, `essai`, `client`, `refus` proposent le statut correspondant ; `desinscription` vaut opposition :
  « Ne pas contacter », relances réglées, et `synchroniser` ajoute la ligne à `data/opposition.csv` du projet
  (Ceramist, Toiture).
- **Dans les bases SQLite** : `journal.py synchroniser [base]` recopie tout dans `interactions`, `campagnes`,
  `suivi_crm` (`suivi` pour Predisport) et la vue `relances` de chaque projet, et dans `data/interactions.csv` /
  `data/campagnes.csv` (Ceramist, Toiture ; les lignes tapées à la main y sont gardées). Les constructions des
  projets le lancent toutes seules.
- En local (app « Serveurs »), le serveur doit avoir été relancé après le 09/12/2026 pour connaître le journal
  (`/local/journal/<base>`).
