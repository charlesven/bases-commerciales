// Connexion et données des bases commerciales, hors de Claude.
// Compte : ceux du projet Supabase AdminTool inscrits dans `admins` (code à 6 chiffres reçu par e-mail).
// Fiches : seau privé `bases-commerciales` (lien signé 5 min) ; suivi : table `commercial_suivi`, par la fonction
// Edge `bases-commerciales`. Remplace les services de la page Claude (window.claude : 'db' et 'downloads').
// Journal des actions et relances : window.journalApi (même fonction Edge), affiché par journal.js.
(() => {
  const PROJET = 'https://ngkqxnjbzyutbnralfss.supabase.co';
  const CLE = 'sb_publishable_pu-nK7FYgka3jOcGX5BWjA_ho2IzMFH';
  const FONCTION = PROJET + '/functions/v1/bases-commerciales';
  const BASE = document.documentElement.dataset.base;
  const MEMO = 'bases-commerciales.session';
  // Sur le Mac de Charles, le minisite est servi par outils/serveur_local.py (app « Serveurs ») : il lit les fiches
  // dans les projets et tient le suivi lui-même, sans connexion. Un simple serveur de fichiers en local, ou le site
  // en ligne, ne répond pas à /local/etat : la connexion par code reste alors la règle.
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    ? fetch('/local/etat').then(r => r.ok ? r.json() : null).then(j => !!(j && j.local)).catch(() => false)
    : Promise.resolve(false);
  async function apiLocale(chemin, options = {}) {
    const r = await fetch('/local/' + chemin, { ...options, headers: { 'content-type': 'application/json' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('Erreur ' + r.status));
    return j;
  }
  let session = null;
  try { session = JSON.parse(localStorage.getItem(MEMO) || 'null'); } catch (e) { session = null; }
  const garder = s => { session = s; if (s) localStorage.setItem(MEMO, JSON.stringify(s)); else localStorage.removeItem(MEMO); };

  async function auth(chemin, corps) {
    const r = await fetch(PROJET + '/auth/v1/' + chemin, { method: 'POST', headers: { apikey: CLE, 'content-type': 'application/json' }, body: JSON.stringify(corps) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.msg || j.error_description || j.message || ('Erreur ' + r.status));
    return j;
  }
  const avecEcheance = s => ({ ...s, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600) });

  let enCours = null;
  function connexion() {
    if (enCours) return enCours;
    enCours = new Promise(ok => {
      const st = document.createElement('style');
      st.textContent = `#bc-voile{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:20px;background:rgba(8,16,26,.72);backdrop-filter:blur(6px);font:15px/1.45 Inter,system-ui,sans-serif}
#bc-voile form{width:min(380px,100%);background:Canvas;color:CanvasText;border-radius:14px;padding:26px 24px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
#bc-voile h2{margin:0 0 6px;font-size:19px}#bc-voile p{margin:0 0 16px;opacity:.75}
#bc-voile label{display:block;font-weight:600;margin-bottom:6px}
#bc-voile input{width:100%;box-sizing:border-box;font:inherit;padding:11px 12px;border:1px solid color-mix(in srgb,CanvasText 25%,transparent);border-radius:9px;background:Canvas;color:CanvasText}
#bc-voile button{margin-top:14px;width:100%;font:inherit;font-weight:600;padding:11px;border:0;border-radius:9px;background:light-dark(#16233B,#EBB32A);color:light-dark(#fff,#16233B);cursor:pointer}
#bc-voile button:disabled{opacity:.6;cursor:wait}#bc-voile .bc-err{color:#c0392b;margin-top:10px;min-height:1.2em}
#bc-voile .bc-lien{background:none;color:inherit;text-decoration:underline;padding:4px;margin-top:8px;font-weight:500}`;
      document.head.appendChild(st);
      const v = document.createElement('div');
      v.id = 'bc-voile';
      v.innerHTML = `<form novalidate><h2>Bases commerciales</h2><p>Accès réservé aux comptes d'AdminTool. Un code à 6 chiffres arrive par e-mail.</p>
<div class="bc-e1"><label for="bc-mail">Adresse e-mail</label><input id="bc-mail" type="email" autocomplete="email" required></div>
<div class="bc-e2" hidden><label for="bc-code">Code reçu</label><input id="bc-code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" pattern="[0-9]*"></div>
<button type="submit">Recevoir le code</button><button type="button" class="bc-lien" hidden>Changer d'adresse</button><div class="bc-err" role="alert"></div></form>`;
      document.body.appendChild(v);
      const f = v.querySelector('form'), mail = v.querySelector('#bc-mail'), code = v.querySelector('#bc-code');
      const btn = v.querySelector('button[type=submit]'), autre = v.querySelector('.bc-lien'), err = v.querySelector('.bc-err');
      let etape = 1;
      mail.value = localStorage.getItem(MEMO + '.mail') || '';
      mail.focus();
      autre.onclick = () => { etape = 1; v.querySelector('.bc-e2').hidden = true; v.querySelector('.bc-e1').hidden = false; autre.hidden = true; btn.textContent = 'Recevoir le code'; err.textContent = ''; mail.focus(); };
      f.onsubmit = async e => {
        e.preventDefault(); err.textContent = ''; btn.disabled = true;
        try {
          if (etape === 1) {
            const m = mail.value.trim();
            if (!/^\S+@\S+\.\S+$/.test(m)) throw new Error('Adresse e-mail invalide.');
            await auth('otp', { email: m, create_user: false });
            localStorage.setItem(MEMO + '.mail', m);
            etape = 2; v.querySelector('.bc-e1').hidden = true; v.querySelector('.bc-e2').hidden = false; autre.hidden = false;
            btn.textContent = 'Se connecter'; code.focus();
          } else {
            const s = await auth('verify', { type: 'email', email: mail.value.trim(), token: code.value.trim() });
            garder(avecEcheance(s)); v.remove(); st.remove(); enCours = null; ok(session.access_token);
          }
        } catch (x) {
          err.textContent = /rate|limit/i.test(x.message) ? 'Trop de codes demandés : réessaie dans une heure.'
            : /expired|invalid/i.test(x.message) ? 'Code faux ou expiré.'
            : /signups|not allowed|not found/i.test(x.message) ? 'Cette adresse n\'a pas de compte AdminTool.' : x.message;
        } finally { btn.disabled = false; }
      };
    });
    return enCours;
  }

  async function jeton() {
    if (session && session.expires_at * 1000 > Date.now() + 60000) return session.access_token;
    if (session && session.refresh_token) {
      try { garder(avecEcheance(await auth('token?grant_type=refresh_token', { refresh_token: session.refresh_token }))); return session.access_token; }
      catch (e) { garder(null); }
    }
    return connexion();
  }

  async function api(requete, options = {}, reprise = true) {
    const r = await fetch(FONCTION + requete, { ...options, headers: { apikey: CLE, Authorization: 'Bearer ' + await jeton(), 'content-type': 'application/json' } });
    if (r.status === 401 && reprise) { garder(null); return api(requete, options, false); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('Erreur ' + r.status));
    return j;
  }

  window.ouvrirBase = async () => {
    if (await local) {
      const r = await fetch('/local/base/' + BASE + '.json');
      if (!r.ok) throw new Error('Base indisponible');
      return r;
    }
    const { url } = await api('?base=' + BASE + '&quoi=fichier');
    const r = await fetch(url);
    if (!r.ok) throw new Error('Base indisponible');
    return new Response(r.body.pipeThrough(new DecompressionStream('gzip')));
  };

  const db = {
    collection: () => ({
      onSnapshot(ok, ko) {
        const lire = () => local.then(l => l ? apiLocale('suivi/' + BASE) : api('?base=' + BASE + '&quoi=suivi'))
          .then(({ suivi }) => ok({ metadata: { fromCache: false }, docs: Object.entries(suivi).map(([id, d]) => ({ id, exists: true, data: () => d })) }))
          .catch(e => ko && ko(e));
        lire();
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lire(); });
        setInterval(() => { if (document.visibilityState === 'visible') lire(); }, 120000);
        return () => {};
      },
      doc: id => ({ set: async donnees => {
        const corps = { method: 'POST', body: JSON.stringify({ base: BASE, id, donnees }) };
        return await local ? apiLocale('suivi', corps) : api('', corps);
      } }),
    }),
  };
  // Journal des actions, relances et campagnes (tables commercial_actions et commercial_campagnes) : lu et écrit par
  // journal.js, la partie « Actions et relances » commune aux trois pages.
  window.journalApi = {
    lire: async () => await local ? apiLocale('journal/' + BASE) : api('?base=' + BASE + '&quoi=journal'),
    fiche: async id => await local ? apiLocale('journal/' + BASE + '?fiche=' + encodeURIComponent(id))
      : api('?base=' + BASE + '&quoi=actions&fiche=' + encodeURIComponent(id)),
    ecrire: async corps => {
      const o = { method: 'POST', body: JSON.stringify({ base: BASE, ...corps }) };
      return await local ? apiLocale('journal', o) : api('', o);
    },
  };
  const telechargements = {
    save: async ({ filename, data }) => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  };
  window.claude = { use: async nom => nom === 'db' ? db : nom === 'downloads' ? telechargements : Promise.reject(new Error(nom)) };

  window.addEventListener('DOMContentLoaded', async () => {
    if (await local) return; // pas de session en local, donc rien à fermer
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Se déconnecter';
    b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:50;font:12px Inter,system-ui,sans-serif;padding:6px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:Canvas;color:CanvasText;opacity:.8;cursor:pointer';
    b.onclick = () => { garder(null); location.href = '../'; };
    document.body.appendChild(b);
  });
})();
