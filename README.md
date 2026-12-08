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

- `commun.js` remplace les services de Claude des anciennes pages (`window.claude` : `db` → fonction Edge,
  `downloads` → téléchargement du navigateur) et `fetch('base.json')` → `ouvrirBase()` (lien signé 5 min, gzip).
- Export du suivi vers les bases SQLite : lire `commercial_suivi` (base, fiche_id, donnees) dans le projet AdminTool.
