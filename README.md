# Bases commerciales

Minisite https://charlesven.github.io/bases-commerciales/ : bases prospects de Ceramist et de Predisport, consultables
hors de Claude (remplace les artefacts « Base céramistes » et « Base prospects Predisport », supprimés le 07/12/2026).

- **Ce dépôt est public et ne contient que du code.** Les fiches sont dans le seau privé `bases-commerciales` du projet
  Supabase AdminTool ; le suivi (statut, notes, prochaine action) dans la table `commercial_suivi`
  (`AdminTool/supabase/sql/0011_bases_commerciales.sql`). Tout passe par la fonction Edge `bases-commerciales`
  (`AdminTool/supabase/functions/bases-commerciales`), qui exige une session AdminTool inscrite dans `admins`.
- Connexion : adresse e-mail, puis code à 6 chiffres (même compte que l'app AdminTool). Le service d'e-mail intégré de
  Supabase n'envoie que 2 codes par heure ; la session reste ouverte ensuite (renouvelée automatiquement).
- Les pages `ceramist/` et `predisport/` sont **générées** depuis les projets (`ceramist_commercial/page/`,
  `predisport_commercial/artefact/`) : ne pas les éditer ici. Après une reconstruction d'une base :

      python3 -I bases-commerciales/outils/publier.py [ceramist|predisport]

- `commun.js` remplace les services de Claude des anciennes pages (`window.claude` : `db` → fonction Edge,
  `downloads` → téléchargement du navigateur) et `fetch('base.json')` → `ouvrirBase()` (lien signé 5 min, gzip).
- Export du suivi vers les bases SQLite : lire `commercial_suivi` (base, fiche_id, donnees) dans le projet AdminTool.
