// « Actions et relances » des bases commerciales : la partie commune aux trois pages (Ceramist, Predisport, Toiture).
// Chaque page garde ses filtres, sa liste et sa fiche ; elle appelle ici :
//   Journal.brancher({ vus, ouvrir, rafraichir, statuts, statutDe, noterSuivi })   une fois, au chargement
//   Journal.garde(f)        dans son filtre (listes « Actions et relances » et « Campagne » ajoutées sous le statut)
//   Journal.statut(id, s)   statut affiché : un message parti vaut « contacté », une désinscription ferme la fiche
//   Journal.etiquettes(id)  dans une ligne de la liste (relance prévue, nombre d'actions)
//   Journal.fiche(f)        après avoir écrit la fiche : remplit <div id="j-fiche">
//   Journal.raz()           avec « Tout effacer »
// Données : window.journalApi de commun.js (tables commercial_actions et commercial_campagnes d'AdminTool).
// Une relance = une action dont date_suite est posée et suite_faite_le encore vide. Rien ne part d'ici : on consigne.
(() => {
  const api = window.journalApi;
  if (!api) return;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const CANAUX = { email: 'E-mail', telephone: 'Appel', sms: 'SMS', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', courrier: 'Courrier', rencontre: 'Rencontre', note: 'Note', autre: 'Autre' };
  const RESULTATS = { '': 'Pas encore de résultat', envoye: 'Envoyé', sans_reponse: 'Sans réponse', rebond: 'Adresse en erreur', reponse: 'Réponse reçue', interesse: 'Intéressé', rendez_vous: 'Rendez-vous pris', essai: 'Essai', client: 'Client', refus: 'Refus', desinscription: 'Ne veut plus être contacté' };
  const ETATS = { brouillon: 'Brouillon', validee: 'Validée', en_cours: 'En cours', terminee: 'Terminée' };
  const FILTRES = { a_relancer: 'À relancer maintenant', prevue: 'Relance prévue plus tard', reponse: 'Réponse reçue', avec: 'Au moins une action', sans: 'Aucune action' };
  const ADRESSE = { email: 'email', telephone: 'telephone', sms: 'telephone', instagram: 'instagram' };
  const LOT = 500, PLAFOND_LOT = 5000;

  let hote = null, actions = [], campagnes = [], parFiche = new Map(), pret = false, panne = '';
  let courante = null, formulaire = null, detail = new Map();
  const F = { suivi: '', campagne: '' };
  const D = { onglet: 'relances', campRel: '', q: '', canal: '', camp: '', page: 200, vue: '', edition: null };

  // ---- dates
  const auj = () => new Date().toLocaleDateString('fr-CA');
  const jourDe = iso => iso ? new Date(iso).toLocaleDateString('fr-CA') : '';
  const plus = (n, depuis) => { const d = depuis ? new Date(depuis + 'T12:00:00') : new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('fr-CA'); };
  const fr = j => j ? `${j.slice(8, 10)}/${j.slice(5, 7)}${j.slice(0, 4) === auj().slice(0, 4) ? '' : '/' + j.slice(0, 4)}` : '';
  const ecart = j => Math.round((new Date(j + 'T12:00:00') - new Date(auj() + 'T12:00:00')) / 864e5);
  const echeance = j => { const n = ecart(j); return n < -1 ? `en retard de ${-n} jours` : n === -1 ? 'depuis hier' : n === 0 ? 'aujourd\'hui' : n === 1 ? 'demain' : `dans ${n} jours`; };
  const instant = j => j === auj() ? new Date().toISOString() : new Date(j + 'T12:00:00').toISOString();
  const ouverte = a => a.date_suite && !a.suite_faite_le;
  const libelle = a => a.sens === 'interne' || a.canal === 'note' ? (a.canal === 'note' ? 'Note' : CANAUX[a.canal] || a.canal)
    : a.canal === 'telephone' ? (a.sens === 'entrant' ? 'Appel reçu' : 'Appel passé')
    : a.canal === 'rencontre' ? 'Rencontre'
    : (['instagram', 'facebook', 'linkedin'].includes(a.canal) ? 'Message ' + CANAUX[a.canal] : CANAUX[a.canal] || a.canal) + (a.sens === 'entrant' ? ' reçu' : ' envoyé');
  const nomCampagne = id => (campagnes.find(c => c.id === id) || {}).nom || id;
  const pluriel = (n, mot, mots) => `${n.toLocaleString('fr-FR')} ${n > 1 ? (mots || mot + 's') : mot}`;

  function indexer() {
    parFiche = new Map();
    for (const a of actions) {
      let e = parFiche.get(a.fiche_id);
      if (!e) parFiche.set(a.fiche_id, e = { n: 0, dernier: '', sortant: false, entrant: false, oppose: false, relance: '', campagnes: new Set() });
      e.n++;
      if (a.fait_le > e.dernier) e.dernier = a.fait_le;
      if (a.sens === 'sortant') e.sortant = true;
      if (a.sens === 'entrant') e.entrant = true;
      if (a.resultat === 'desinscription') e.oppose = true;
      if (a.campagne) e.campagnes.add(a.campagne);
      if (ouverte(a) && (!e.relance || a.date_suite < e.relance)) e.relance = a.date_suite;
    }
  }
  const relances = () => actions.filter(ouverte).sort((a, b) => a.date_suite.localeCompare(b.date_suite) || a.fiche_nom.localeCompare(b.fiche_nom, 'fr'));
  const dues = () => actions.filter(a => ouverte(a) && a.date_suite <= auj()).length;

  async function charger(silencieux) {
    try {
      const j = await api.lire();
      actions = j.actions || []; campagnes = j.campagnes || []; pret = true; panne = '';
    } catch (e) { if (!pret || !silencieux) panne = 'Le journal des actions n\'a pas pu être lu.'; }
    indexer(); detail = new Map(); peindre(silencieux);
  }
  function peindre(silencieux) {
    barre(); filtres();
    if (hote) hote.rafraichir();
    if (courante && !(silencieux && formulaire)) Journal.fiche(courante);
    if ($('#j-dlg') && $('#j-dlg').open && !(silencieux && D.vue)) corps();
  }

  // ---- style : variables de la page (accent --cobalt ou --sea, alerte --fire ou --buoy)
  const CSS = `
:root{--j-accent:var(--cobalt,var(--sea,#2f5f8f));--j-alerte:var(--fire,var(--buoy,#c4532a))}
.tag.j-due{background:var(--j-alerte);color:#fff}
.j-pastille{display:inline-block;min-width:1.5em;margin-left:6px;padding:0 6px;border-radius:999px;background:var(--j-alerte);color:#fff;font-size:12.5px;font-weight:600;text-align:center}
.j-rappel{border:1px solid var(--line);border-left:4px solid var(--j-alerte);border-radius:8px;padding:10px 12px;margin:8px 0}
.j-rappel.j-plus-tard{border-left-color:var(--j-accent)}
.j-rappel strong{display:block}.j-rappel p{margin:2px 0 8px;font-size:14px}
.j-outils{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.j-mini{border:1px solid var(--line);background:var(--bg);border-radius:7px;padding:5px 10px;cursor:pointer;font-size:13px;min-height:32px}
.j-mini:hover{border-color:var(--j-accent)}.j-mini.j-danger:hover{border-color:var(--j-alerte);color:var(--j-alerte)}
.j-lien{border:0;background:none;padding:0;color:var(--j-accent);cursor:pointer;font-weight:600;text-align:left;text-decoration:underline;text-decoration-color:transparent}
.j-lien:hover{text-decoration-color:currentColor}
.j-frise{list-style:none;margin:12px 0 0;padding:0}
.j-frise li{position:relative;padding:0 0 16px 22px;border-left:2px solid var(--line);margin-left:6px}
.j-frise li:last-child{border-left-color:transparent;padding-bottom:4px}
.j-frise li::before{content:"";position:absolute;left:-7px;top:3px;width:12px;height:12px;border-radius:50%;background:var(--j-accent);box-shadow:0 0 0 3px var(--panel)}
.j-frise li.j-entrant::before{background:var(--panel);border:3px solid var(--j-accent)}
.j-frise li.j-interne::before{background:var(--mute)}
.j-quand{font-size:13px;color:var(--mute)}.j-quoi{font-weight:600}
.j-texte{white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;margin:6px 0;padding:8px 10px;background:var(--soft);border-radius:8px;max-height:9.5em;overflow:hidden}
.j-texte.j-tout{max-height:none}
.j-form{border:1px solid var(--line);border-radius:10px;padding:4px 12px 12px;margin:10px 0;background:var(--bg)}
.j-form input,.j-form select,.j-form textarea{background:var(--panel)}
.j-form textarea{min-height:110px}
.j-deux{display:grid;grid-template-columns:1fr 1fr;gap:0 10px}
.j-coche{display:flex;gap:8px;align-items:center;margin-top:12px;font-size:14px}.j-coche input{width:18px;height:18px;min-height:0}
#j-dlg{width:min(1040px,96vw);height:min(820px,90vh);padding:0;border:1px solid var(--line);border-radius:14px;background:var(--panel);color:var(--ink);box-shadow:0 24px 70px rgba(0,0,0,.35)}
#j-dlg[open]{display:flex;flex-direction:column}
#j-dlg::backdrop{background:rgba(8,16,26,.55)}
.j-tete{display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
.j-tete h2{margin:0 auto 0 0;font-size:20px}
.j-onglets{display:flex;gap:4px;background:var(--soft);border-radius:10px;padding:4px}
.j-onglets button{border:0;background:none;border-radius:7px;padding:7px 14px;cursor:pointer;font-weight:500;min-height:36px}
.j-onglets button[aria-selected=true]{background:var(--panel);box-shadow:0 1px 3px rgba(0,0,0,.15);font-weight:600}
.j-corps{flex:1;overflow-y:auto;padding:14px 16px 20px}
.j-barre{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.j-barre select,.j-barre input{width:auto;flex:0 1 220px}.j-barre .j-compte{margin-right:auto;font-weight:600}
.j-groupe{font-size:14px;margin:18px 0 6px;color:var(--mute)}.j-groupe.j-retard{color:var(--j-alerte)}
.j-ligne{display:grid;grid-template-columns:88px minmax(0,1.2fr) minmax(0,1fr) auto;gap:4px 14px;align-items:start;padding:10px 0;border-top:1px solid var(--line);font-size:14px}
.j-ligne .j-date{font-weight:600;font-variant-numeric:tabular-nums}.j-ligne .j-sous{color:var(--mute);font-size:13px;overflow-wrap:anywhere}
.j-etat{display:inline-block;font-size:12px;padding:2px 8px;border-radius:5px;background:var(--soft);color:var(--mute);white-space:nowrap}
.j-etat.j-vif{background:color-mix(in srgb,var(--j-accent) 16%,transparent);color:var(--j-accent)}
.j-vide{padding:36px 10px;text-align:center;color:var(--mute)}
@media(max-width:700px){.j-ligne{grid-template-columns:70px minmax(0,1fr)}.j-ligne>:nth-child(n+3){grid-column:2}.j-deux{grid-template-columns:1fr}}
@media(prefers-reduced-motion:no-preference){.j-mini,.j-lien{transition:border-color .15s ease-out,text-decoration-color .15s ease-out}}`;

  // ---- la page : boutons de la barre, filtres sous le statut
  function barre() {
    const b = $('.bar'), avant = $('#cpmail') || $('#csv');
    if (!b || !avant) return;
    if (!$('#j-b-rel')) {
      avant.insertAdjacentHTML('beforebegin', '<button class="btn" id="j-b-rel" type="button"></button><button class="btn" id="j-b-jour" type="button">Journal</button>');
      $('#j-b-rel').onclick = () => ouvrir('relances');
      $('#j-b-jour').onclick = () => ouvrir('journal');
    }
    const n = dues();
    $('#j-b-rel').innerHTML = 'Relances' + (n ? `<span class="j-pastille" aria-label="${n} à faire maintenant">${n}</span>` : '');
  }
  function filtres() {
    const s = $('#statut');
    if (!s) return;
    if (!$('#j-f-suivi')) {
      s.insertAdjacentHTML('afterend', `<label class="f" for="j-f-suivi">Actions et relances</label><select id="j-f-suivi"></select>
<label class="f" for="j-f-camp" id="j-l-camp">Campagne</label><select id="j-f-camp"></select>`);
      $('#j-f-suivi').innerHTML = '<option value="">Toutes</option>' + Object.entries(FILTRES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('');
      $('#j-f-suivi').onchange = e => { F.suivi = e.target.value; hote && hote.rafraichir(true); };
      $('#j-f-camp').onchange = e => { F.campagne = e.target.value; hote && hote.rafraichir(true); };
    }
    $('#j-f-camp').innerHTML = '<option value="">Toutes</option>' + campagnes.map(c => `<option value="${esc(c.id)}">${esc(c.nom)}</option>`).join('');
    $('#j-f-camp').value = F.campagne; $('#j-f-suivi').value = F.suivi;
    $('#j-f-camp').hidden = $('#j-l-camp').hidden = !campagnes.length;
  }
  function poserFiltre(suivi, campagne) {
    F.suivi = suivi; F.campagne = campagne; filtres();
    $('#j-dlg').close(); hote.rafraichir(true);
  }

  // ---- formulaire d'une action (dans la fiche)
  const options = (obj, choisi) => Object.entries(obj).map(([k, l]) => `<option value="${esc(k)}"${k === choisi ? ' selected' : ''}>${esc(l)}</option>`).join('');
  function suggestion(statut, sens, resultat) {
    const s = resultat === 'desinscription' ? 'ne_pas_contacter' : resultat === 'refus' ? 'perdu' : resultat === 'client' ? 'client' : resultat === 'essai' ? 'essai'
      : ['interesse', 'rendez_vous', 'reponse'].includes(resultat) && ['a_qualifier', 'a_contacter', 'contacte'].includes(statut) ? 'en_discussion'
      : sens === 'sortant' && ['a_qualifier', 'a_contacter'].includes(statut) ? 'contacte' : statut;
    return hote.statuts[s] ? s : statut;
  }
  function champsRelance(date, suite, p = 'j') {
    const jours = n => `<button type="button" class="j-mini" data-j="jours" data-pour="${p}" data-n="${n}">${n ? 'Dans ' + n + ' jours' : 'Pas de relance'}</button>`;
    return `<label class="f" for="${p}-relance">Relancer le</label>
<div class="j-outils"><input type="date" id="${p}-relance" value="${esc(date || '')}" style="width:auto;flex:0 0 auto">${[3, 7, 14, 0].map(jours).join('')}</div>
<label class="f" for="${p}-suite">À faire à la relance</label><input type="text" id="${p}-suite" maxlength="500" value="${esc(suite || '')}" placeholder="Relancer si pas de réponse">`;
  }
  function poserJours(b) { const p = b.dataset.pour, n = +b.dataset.n; $('#' + p + '-relance').value = n ? plus(n, $('#' + p + '-date').value) : ''; }
  function formAction(f, a) {
    const neuf = !a, enAttente = actions.filter(x => x.fiche_id === f.id && ouverte(x) && (!a || x.id !== a.id));
    a = a || { canal: 'email', sens: 'sortant', campagne: '', adresse: f.email || '', objet: '', contenu: '', resultat: '', suite: '', date_suite: '' };
    const actives = campagnes.filter(c => c.statut !== 'terminee' || c.id === a.campagne);
    return `<form class="j-form" id="j-form" novalidate>
<div class="j-deux"><div><label class="f" for="j-canal">Type d'action</label><select id="j-canal">${options(CANAUX, a.canal)}</select></div>
<div><label class="f" for="j-sens">Sens</label><select id="j-sens">${options({ sortant: 'Envoyé ou passé par nous', entrant: 'Reçu', interne: 'Note pour nous' }, a.sens)}</select></div></div>
<div class="j-deux"><div><label class="f" for="j-date">Date</label><input type="date" id="j-date" value="${esc(jourDe(a.fait_le) || auj())}" max="${auj()}"></div>
<div><label class="f" for="j-adresse">Adresse ou numéro utilisé</label><input type="text" id="j-adresse" maxlength="200" value="${esc(a.adresse)}"></div></div>
${actives.length ? `<label class="f" for="j-camp">Campagne</label><select id="j-camp"><option value="">Aucune</option>${actives.map(c => `<option value="${esc(c.id)}"${c.id === a.campagne ? ' selected' : ''}>${esc(c.nom)}</option>`).join('')}</select>` : ''}
<label class="f" for="j-objet">Objet</label><input type="text" id="j-objet" maxlength="300" value="${esc(a.objet)}">
<label class="f" for="j-contenu">Message ou compte rendu</label><textarea id="j-contenu" maxlength="20000">${esc(a.contenu || '')}</textarea>
<label class="f" for="j-resultat">Résultat</label><select id="j-resultat">${options(RESULTATS, a.resultat)}</select>
${champsRelance(neuf ? '' : (a.suite_faite_le ? '' : a.date_suite), a.suite)}
${neuf ? `<label class="f" for="j-statut">Statut de la fiche après cette action</label><select id="j-statut">${options(hote.statuts, suggestion(hote.statutDe(f), 'sortant', ''))}</select>` : ''}
${neuf && enAttente.length ? `<label class="j-coche"><input type="checkbox" id="j-solde" checked> Cette action règle la relance prévue le ${esc(fr(enAttente[0].date_suite))}</label>` : ''}
<div class="save"><button class="btn p" type="submit">${neuf ? 'Enregistrer l\'action' : 'Enregistrer la correction'}</button><button class="btn" type="button" data-j="annuler">Annuler</button><span class="msg" id="j-msg" role="status"></span></div></form>`;
  }
  function brancherForm(f, a) {
    const z = $('#j-form'); if (!z) return;
    let statutTouche = false;
    const maj = () => {
      const canal = $('#j-canal').value;
      if (canal === 'note') $('#j-sens').value = 'interne';
      if (!a && $('#j-statut') && !statutTouche) $('#j-statut').value = suggestion(hote.statutDe(f), $('#j-sens').value, $('#j-resultat').value);
    };
    $('#j-canal').onchange = () => { const k = ADRESSE[$('#j-canal').value]; if (!a) $('#j-adresse').value = k && f[k] ? f[k] : ''; maj(); };
    $('#j-sens').onchange = maj; $('#j-resultat').onchange = maj;
    if ($('#j-statut')) $('#j-statut').onchange = () => { statutTouche = true; };
    z.onsubmit = async e => {
      e.preventDefault();
      const msg = $('#j-msg'), bouton = z.querySelector('[type=submit]');
      const v = { canal: $('#j-canal').value, sens: $('#j-sens').value, adresse: $('#j-adresse').value.trim(), campagne: $('#j-camp') ? $('#j-camp').value : (a ? a.campagne : ''),
        objet: $('#j-objet').value.trim(), contenu: $('#j-contenu').value.trim(), resultat: $('#j-resultat').value, date_suite: $('#j-relance').value || null, suite: $('#j-suite').value.trim() };
      const jour = $('#j-date').value || auj();
      if (jour > auj()) { msg.textContent = 'La date d\'une action faite ne peut pas être dans le futur : la suite se note dans « Relancer le ».'; return; }
      if (v.date_suite && v.date_suite < jour) { msg.textContent = 'La relance tombe avant l\'action : corriger la date.'; return; }
      if (!v.objet && !v.contenu && v.canal === 'note') { msg.textContent = 'Une note a besoin d\'un texte.'; return; }
      if (!a || jour !== jourDe(a.fait_le)) v.fait_le = instant(jour);
      bouton.disabled = true; msg.textContent = 'Enregistrement…';
      try {
        if (a) {
          if (a.suite_faite_le && !v.date_suite) delete v.date_suite; else if (v.date_suite !== a.date_suite) v.suite_faite_le = null;
          const { action } = await api.ecrire({ action: { id: a.id, ...v } });
          actions = actions.map(x => x.id === a.id ? action : x);
        } else {
          // Une désinscription règle toujours ce qui attendait : on ne relance pas qui a dit non.
          const solder = ($('#j-solde') && $('#j-solde').checked) || v.resultat === 'desinscription' ? actions.filter(x => x.fiche_id === f.id && ouverte(x)).map(x => x.id) : [];
          if (v.resultat === 'desinscription') { v.date_suite = null; v.suite = ''; }
          const rep = await api.ecrire({ solder, actions: [{ ...v, fiche_id: f.id, fiche_nom: f.nom }] });
          const quand = new Date().toISOString();
          actions = rep.actions.concat(actions.map(x => solder.includes(x.id) ? { ...x, suite_faite_le: quand } : x));
          const statut = $('#j-statut').value;
          try { await hote.noterSuivi(f, { statut, ...(v.sens !== 'interne' ? { date_dernier_contact: jour } : {}) }); } catch (_) { /* le journal fait foi */ }
          if ($('#s-statut')) $('#s-statut').value = statut;
          if ($('#s-date') && v.sens !== 'interne') $('#s-date').value = jour;
        }
        actions.sort((x, y) => y.fait_le.localeCompare(x.fait_le));
        formulaire = null; detail.delete(f.id); indexer(); peindre();
      } catch (x) { msg.textContent = 'Échec de l\'enregistrement : ' + (x.message || 'réessayer.'); bouton.disabled = false; }
    };
  }

  // ---- dans la fiche
  function rappel(a) {
    const due = a.date_suite <= auj();
    return `<div class="j-rappel${due ? '' : ' j-plus-tard'}" data-id="${a.id}"><strong>${due ? 'À relancer' : 'Relance prévue'} le ${esc(fr(a.date_suite))} <span class="msg">(${esc(echeance(a.date_suite))})</span></strong>
<p>${esc(a.suite || 'Relancer')} <span class="msg">après ${esc(libelle(a).toLowerCase())} du ${esc(fr(jourDe(a.fait_le)))}</span></p>
<div class="j-outils"><button type="button" class="j-mini" data-j="noter">Noter ce qui est fait</button><button type="button" class="j-mini" data-j="reporter" data-n="3">Reporter de 3 jours</button><button type="button" class="j-mini" data-j="reporter" data-n="7">Reporter de 7 jours</button><button type="button" class="j-mini" data-j="classer">Classer sans suite</button></div></div>`;
  }
  function element(a) {
    const texte = a.contenu || '';
    return `<li class="j-${a.sens}" data-id="${a.id}"><div class="j-quand">${esc(fr(jourDe(a.fait_le)))}${a.auteur ? ' · ' + esc(a.auteur) : ''}</div>
<div class="j-quoi">${esc(libelle(a))}${a.resultat ? ` <span class="j-etat j-vif">${esc(RESULTATS[a.resultat] || a.resultat)}</span>` : ''}</div>
${a.objet ? `<div>${esc(a.objet)}</div>` : ''}
${a.campagne || a.adresse ? `<div class="j-quand">${esc([a.campagne && 'Campagne ' + nomCampagne(a.campagne), a.adresse].filter(Boolean).join(' · '))}</div>` : ''}
${texte ? `<div class="j-texte">${esc(texte)}</div>${texte.length > 280 || texte.split('\n').length > 6 ? '<button type="button" class="j-mini" data-j="deplier">Tout afficher</button> ' : ''}` : ''}
${a.date_suite ? `<div class="j-quand">${a.suite_faite_le ? 'Relance du ' + esc(fr(a.date_suite)) + ' réglée le ' + esc(fr(jourDe(a.suite_faite_le))) : 'Relance prévue le ' + esc(fr(a.date_suite))}${a.suite ? ' : ' + esc(a.suite) : ''}</div>` : ''}
<div class="j-outils" style="margin-top:6px"><button type="button" class="j-mini" data-j="corriger">Corriger</button><button type="button" class="j-mini j-danger" data-j="supprimer">Supprimer</button></div></li>`;
  }
  async function agir(e) {
    const b = e.target.closest('[data-j]'); if (!b) return;
    const f = courante, porteur = b.closest('[data-id]'), id = porteur && porteur.dataset.id, quoi = b.dataset.j;
    const a = id && (detail.get(f.id) || []).concat(actions).find(x => x.id === id);
    if (quoi === 'jours') return poserJours(b);
    if (quoi === 'deplier') { b.previousElementSibling.classList.add('j-tout'); b.remove(); return; }
    if (quoi === 'ouvrir' || quoi === 'noter') { formulaire = { mode: 'nouveau' }; return Journal.fiche(f); }
    if (quoi === 'annuler') { formulaire = null; return Journal.fiche(f); }
    if (quoi === 'corriger') { formulaire = { mode: 'corriger', action: a }; return Journal.fiche(f); }
    if (quoi === 'recharger') return charger();
    try {
      b.disabled = true;
      if (quoi === 'supprimer') {
        if (!confirm(`Supprimer « ${libelle(a)} » du ${fr(jourDe(a.fait_le))} ? L'action disparaît du journal.`)) { b.disabled = false; return; }
        await api.ecrire({ supprimer_action: id }); actions = actions.filter(x => x.id !== id);
      } else if (quoi === 'classer') {
        await api.ecrire({ solder: [id] }); const quand = new Date().toISOString();
        actions = actions.map(x => x.id === id ? { ...x, suite_faite_le: quand } : x);
      } else if (quoi === 'reporter') {
        const { action } = await api.ecrire({ action: { id, date_suite: plus(+b.dataset.n, a.date_suite > auj() ? a.date_suite : auj()) } });
        actions = actions.map(x => x.id === id ? { ...x, ...action, contenu: undefined } : x);
      }
      detail.delete(f.id); indexer(); peindre();
    } catch (x) { b.disabled = false; b.textContent = 'Échec, réessayer'; }
  }

  // ---- fenêtre Relances / Journal / Campagnes
  function ouvrir(onglet) {
    let d = $('#j-dlg');
    if (!d) {
      document.body.insertAdjacentHTML('beforeend', `<dialog id="j-dlg" aria-labelledby="j-titre"><header class="j-tete"><h2 id="j-titre">Actions et relances</h2>
<div class="j-onglets" role="tablist"><button type="button" role="tab" data-onglet="relances">Relances</button><button type="button" role="tab" data-onglet="journal">Journal</button><button type="button" role="tab" data-onglet="campagnes">Campagnes</button></div>
<button type="button" class="btn" data-d="fermer">Fermer</button></header><div class="j-corps" id="j-corps" role="tabpanel"></div></dialog>`);
      d = $('#j-dlg');
      d.addEventListener('click', clicFenetre);
      d.addEventListener('input', e => {
        const k = e.target.dataset.filtre; if (!k) return;
        D[k] = e.target.value; D.page = 200;
        if (k === 'q') { clearTimeout(ouvrir.t); ouvrir.t = setTimeout(() => { corps(); const q = $('[data-filtre=q]'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 200); } else corps();
      });
    }
    D.onglet = onglet; D.vue = ''; D.edition = null;
    if (!d.open) d.showModal();
    corps();
  }
  function corps() {
    for (const b of document.querySelectorAll('#j-dlg [role=tab]')) b.setAttribute('aria-selected', b.dataset.onglet === D.onglet);
    const z = $('#j-corps');
    if (panne) { z.innerHTML = `<div class="j-vide">${esc(panne)} <button type="button" class="j-mini" data-d="recharger">Réessayer</button></div>`; return; }
    z.innerHTML = D.vue === 'campagne' ? vueCampagne() : D.vue === 'lot' ? vueLot() : D.onglet === 'relances' ? vueRelances() : D.onglet === 'journal' ? vueJournal() : vueCampagnes();
    if (D.vue === 'campagne') brancherCampagne();
    if (D.vue === 'lot') brancherLot();
  }
  const choixCampagne = (cle, choisi) => campagnes.length ? `<select data-filtre="${cle}" aria-label="Campagne"><option value="">Toutes les campagnes</option>${campagnes.map(c => `<option value="${esc(c.id)}"${c.id === choisi ? ' selected' : ''}>${esc(c.nom)}</option>`).join('')}</select>` : '';
  const versFiche = a => `<button type="button" class="j-lien" data-d="fiche" data-fiche="${esc(a.fiche_id)}">${esc(a.fiche_nom || a.fiche_id)}</button>`;
  function vueRelances() {
    const toutes = relances().filter(a => !D.campRel || a.campagne === D.campRel), j = auj(), s7 = plus(7);
    const groupes = [['En retard', toutes.filter(a => a.date_suite < j), 'j-retard'], ['Aujourd\'hui', toutes.filter(a => a.date_suite === j)],
      ['Dans les 7 jours', toutes.filter(a => a.date_suite > j && a.date_suite <= s7)], ['Plus tard', toutes.filter(a => a.date_suite > s7)]];
    const due = groupes[0][1].length + groupes[1][1].length;
    return `<div class="j-barre"><span class="j-compte">${toutes.length ? `${pluriel(toutes.length, 'relance')} en attente, dont ${due} à faire maintenant` : 'Aucune relance en attente'}</span>${choixCampagne('campRel', D.campRel)}
${due ? '<button type="button" class="btn" data-d="liste-relances">Voir ces fiches dans la liste</button>' : ''}${toutes.length ? '<button type="button" class="btn" data-d="csv-relances">Exporter (CSV)</button>' : ''}</div>
${toutes.length ? groupes.filter(g => g[1].length).map(([titre, lignes, cl]) => `<h3 class="j-groupe ${cl || ''}">${titre} (${lignes.length})</h3>` + lignes.slice(0, 300).map(a => `<div class="j-ligne" data-id="${a.id}">
<div class="j-date">${esc(fr(a.date_suite))}<div class="j-sous">${esc(echeance(a.date_suite))}</div></div>
<div>${versFiche(a)}<div>${esc(a.suite || 'Relancer')}</div></div>
<div class="j-sous">Après ${esc(libelle(a).toLowerCase())} du ${esc(fr(jourDe(a.fait_le)))}${a.objet ? ' : ' + esc(a.objet) : ''}${a.campagne ? '<br>Campagne ' + esc(nomCampagne(a.campagne)) : ''}</div>
<div class="j-outils"><button type="button" class="j-mini" data-d="reporter">Reporter de 7 jours</button><button type="button" class="j-mini" data-d="classer">Classer</button></div></div>`).join('') + (lignes.length > 300 ? `<p class="msg">Les 300 premières sur ${lignes.length} : passer par « Voir ces fiches dans la liste ».</p>` : '')).join('')
      : '<div class="j-vide">Une relance se pose en notant une action sur une fiche : champ « Relancer le ».</div>'}`;
  }
  function filtreJournal() {
    const q = norm(D.q).split(/\s+/).filter(Boolean);
    return actions.filter(a => (!D.canal || a.canal === D.canal) && (!D.camp || a.campagne === D.camp)
      && (!q.length || q.every(m => norm([a.fiche_nom, a.objet, a.adresse, a.suite, a.auteur].join(' ')).includes(m))));
  }
  function vueJournal() {
    const vues = filtreJournal();
    return `<div class="j-barre"><span class="j-compte">${pluriel(vues.length, 'action')}</span><input type="search" data-filtre="q" value="${esc(D.q)}" placeholder="Fiche, objet, adresse…" aria-label="Rechercher dans le journal">
<select data-filtre="canal" aria-label="Type d'action"><option value="">Tous les types</option>${options(CANAUX, D.canal)}</select>${choixCampagne('camp', D.camp)}
${vues.length ? '<button type="button" class="btn" data-d="csv-journal">Exporter (CSV)</button>' : ''}</div>
${vues.length ? vues.slice(0, D.page).map(a => `<div class="j-ligne"><div class="j-date">${esc(fr(jourDe(a.fait_le)))}<div class="j-sous">${esc(a.auteur)}</div></div>
<div>${versFiche(a)}<div>${esc(libelle(a))}${a.objet ? ' : ' + esc(a.objet) : ''}</div></div>
<div class="j-sous">${a.campagne ? 'Campagne ' + esc(nomCampagne(a.campagne)) + '<br>' : ''}${esc(a.adresse)}${ouverte(a) ? `${a.adresse ? '<br>' : ''}Relance le ${esc(fr(a.date_suite))}` : ''}</div>
<div>${a.resultat ? `<span class="j-etat j-vif">${esc(RESULTATS[a.resultat] || a.resultat)}</span>` : ''}</div></div>`).join('') + (vues.length > D.page ? '<p style="text-align:center"><button type="button" class="btn" data-d="plus">Afficher plus</button></p>' : '')
      : `<div class="j-vide">${actions.length ? 'Aucune action ne correspond.' : 'Aucune action notée pour l\'instant. Ouvrir une fiche, puis « Noter une action ».'}</div>`}`;
  }
  function bilan(id) {
    const s = actions.filter(a => a.campagne === id);
    return { fiches: new Set(s.filter(a => a.sens === 'sortant').map(a => a.fiche_id)).size, reponses: new Set(s.filter(a => a.sens === 'entrant').map(a => a.fiche_id)).size, attente: s.filter(ouverte).length };
  }
  function vueCampagnes() {
    const n = hote.vus().length;
    return `<div class="j-barre"><span class="j-compte">${campagnes.length ? pluriel(campagnes.length, 'campagne') : 'Aucune campagne'}</span>
<button type="button" class="btn" data-d="lot"${n ? '' : ' disabled'}>Noter une action pour ${n > 1 ? 'les ' + n.toLocaleString('fr-FR') + ' fiches' : 'la fiche'} de la liste</button><button type="button" class="btn p" data-d="nouvelle">Nouvelle campagne</button></div>
${campagnes.length ? campagnes.map(c => { const b = bilan(c.id); return `<div class="j-ligne" data-camp="${esc(c.id)}"><div><span class="j-etat${c.statut === 'en_cours' || c.statut === 'validee' ? ' j-vif' : ''}">${esc(ETATS[c.statut] || c.statut)}</span></div>
<div><button type="button" class="j-lien" data-d="corriger-campagne">${esc(c.nom)}</button><div class="j-sous">${esc([CANAUX[c.canal] || c.canal, c.objet].filter(Boolean).join(' : '))}</div></div>
<div class="j-sous">${pluriel(b.fiches, 'fiche contactée', 'fiches contactées')}, ${pluriel(b.reponses, 'réponse')}<br>${pluriel(b.attente, 'relance')} en attente</div>
<div class="j-outils"><button type="button" class="j-mini" data-d="fiches-campagne"${b.fiches + b.reponses ? '' : ' disabled'}>Voir les fiches</button></div></div>`; }).join('')
      : '<div class="j-vide">Une campagne regroupe un envoi : son objet, son message, sa cible. Les actions notées s\'y rattachent, et son bilan se lit ici.</div>'}`;
  }
  function vueCampagne() {
    const c = D.edition || { id: '', nom: '', canal: 'email', objet: '', message: '', cible: '', statut: 'brouillon', date_debut: '', date_fin: '', notes: '' }, neuve = !D.edition;
    return `<form class="j-form" id="j-fc" novalidate style="max-width:720px"><h3 style="margin:12px 0 0">${neuve ? 'Nouvelle campagne' : esc(c.nom)}</h3>
<label class="f" for="jc-nom">Nom</label><input type="text" id="jc-nom" maxlength="200" value="${esc(c.nom)}" required>
<div class="j-deux"><div><label class="f" for="jc-canal">Canal</label><select id="jc-canal">${options(CANAUX, c.canal)}</select></div>
<div><label class="f" for="jc-statut">État</label><select id="jc-statut">${options(ETATS, c.statut)}</select></div></div>
<label class="f" for="jc-cible">Cible</label><input type="text" id="jc-cible" maxlength="1000" value="${esc(c.cible)}" placeholder="Qui reçoit : métier, zone, taille…">
<label class="f" for="jc-objet">Objet du message</label><input type="text" id="jc-objet" maxlength="300" value="${esc(c.objet)}">
<label class="f" for="jc-message">Message</label><textarea id="jc-message" maxlength="20000" style="min-height:200px">${esc(c.message)}</textarea>
<div class="j-deux"><div><label class="f" for="jc-debut">Début</label><input type="date" id="jc-debut" value="${esc(c.date_debut || '')}"></div>
<div><label class="f" for="jc-fin">Fin</label><input type="date" id="jc-fin" value="${esc(c.date_fin || '')}"></div></div>
<label class="f" for="jc-notes">Notes</label><textarea id="jc-notes" maxlength="4000">${esc(c.notes)}</textarea>
<div class="save"><button class="btn p" type="submit">Enregistrer la campagne</button><button class="btn" type="button" data-d="retour">Annuler</button><span class="msg" id="jc-msg" role="status"></span></div></form>`;
  }
  function brancherCampagne() {
    $('#j-fc').onsubmit = async e => {
      e.preventDefault();
      const nom = $('#jc-nom').value.trim(), msg = $('#jc-msg');
      if (!nom) { msg.textContent = 'La campagne a besoin d\'un nom.'; $('#jc-nom').focus(); return; }
      let id = D.edition && D.edition.id;
      if (!id) {
        const racine = (auj().slice(0, 7) + '-' + norm(nom).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')).slice(0, 60).replace(/-+$/, '');
        id = racine; for (let n = 2; campagnes.some(c => c.id === id); n++) id = racine + '-' + n;
      }
      msg.textContent = 'Enregistrement…';
      try {
        const { campagne } = await api.ecrire({ campagne: { id, nom, canal: $('#jc-canal').value, statut: $('#jc-statut').value, cible: $('#jc-cible').value, objet: $('#jc-objet').value,
          message: $('#jc-message').value, date_debut: $('#jc-debut').value || null, date_fin: $('#jc-fin').value || null, notes: $('#jc-notes').value } });
        campagnes = [campagne].concat(campagnes.filter(c => c.id !== campagne.id));
        D.vue = ''; D.edition = null; filtres(); corps();
      } catch (x) { msg.textContent = 'Échec de l\'enregistrement : ' + (x.message || 'réessayer.'); }
    };
  }
  // Un envoi fait hors d'ici (messagerie, téléphone) se consigne d'un coup pour les fiches affichées dans la liste.
  function cibles(canal) {
    const champ = ADRESSE[canal], vues = new Set(), gardees = [];
    let ecartees = 0;
    for (const f of hote.vus()) {
      const adresse = champ ? String(f[champ] || '').toLowerCase() : '';
      if (hote.statutDe(f) === 'ne_pas_contacter' || (champ && (!adresse || vues.has(adresse) || f.meme_contact_que))) { ecartees++; continue; }
      if (adresse) vues.add(adresse);
      gardees.push({ f, adresse: champ ? f[champ] : '' });
    }
    return { gardees, ecartees };
  }
  function vueLot() {
    const actives = campagnes.filter(c => c.statut !== 'terminee');
    return `<form class="j-form" id="j-fl" novalidate style="max-width:720px"><h3 style="margin:12px 0 0">Noter une action pour les fiches de la liste</h3>
<p class="msg" id="jl-cibles"></p>
<div class="j-deux"><div><label class="f" for="jl-canal">Type d'action</label><select id="jl-canal">${options(Object.fromEntries(Object.entries(CANAUX).filter(([k]) => k !== 'note')), 'email')}</select></div>
<div><label class="f" for="jl-date">Date</label><input type="date" id="jl-date" value="${auj()}" max="${auj()}"></div></div>
<label class="f" for="jl-camp">Campagne</label><select id="jl-camp"><option value="">Aucune</option>${actives.map(c => `<option value="${esc(c.id)}">${esc(c.nom)}</option>`).join('')}</select>
<label class="f" for="jl-objet">Objet</label><input type="text" id="jl-objet" maxlength="300">
<label class="f" for="jl-resultat">Résultat</label><select id="jl-resultat">${options(RESULTATS, 'envoye')}</select>
${champsRelance('', '', 'jl')}
<label class="j-coche"><input type="checkbox" id="jl-solde" checked> Régler les relances déjà en attente sur ces fiches</label>
<div class="save"><button class="btn p" type="submit">Enregistrer</button><button class="btn" type="button" data-d="retour">Annuler</button><span class="msg" id="jl-msg" role="status"></span></div></form>`;
  }
  function brancherLot() {
    const compter = () => {
      const { gardees, ecartees } = cibles($('#jl-canal').value);
      $('#jl-cibles').textContent = `${pluriel(gardees.length, 'fiche')} ${gardees.length > 1 ? 'recevront' : 'recevra'} cette action`
        + (ecartees ? ` ; ${pluriel(ecartees, 'laissée', 'laissées')} de côté (sans adresse pour ce type d'action, en double, ou à ne pas contacter)` : '')
        + (gardees.length > PLAFOND_LOT ? `. Au-delà de ${PLAFOND_LOT.toLocaleString('fr-FR')}, resserrer les filtres de la liste.` : '.');
      $('#j-fl [type=submit]').disabled = !gardees.length || gardees.length > PLAFOND_LOT;
      return gardees;
    };
    compter(); $('#jl-canal').onchange = compter;
    $('#jl-camp').onchange = () => { const c = campagnes.find(x => x.id === $('#jl-camp').value); if (c) { if (!$('#jl-objet').value) $('#jl-objet').value = c.objet; if (CANAUX[c.canal] && c.canal !== 'note') { $('#jl-canal').value = c.canal; compter(); } } };
    $('#j-fl').onsubmit = async e => {
      e.preventDefault();
      const gardees = compter(), msg = $('#jl-msg'), bouton = $('#j-fl [type=submit]'), jour = $('#jl-date').value || auj(), relance = $('#jl-relance').value || null;
      if (jour > auj()) { msg.textContent = 'La date d\'une action faite ne peut pas être dans le futur.'; return; }
      if (relance && relance < jour) { msg.textContent = 'La relance tombe avant l\'action : corriger la date.'; return; }
      if (!confirm(`Noter « ${CANAUX[$('#jl-canal').value]} » du ${fr(jour)} pour ${pluriel(gardees.length, 'fiche')} ?`)) return;
      const modele = { canal: $('#jl-canal').value, sens: 'sortant', campagne: $('#jl-camp').value, objet: $('#jl-objet').value.trim(), resultat: $('#jl-resultat').value,
        date_suite: relance, suite: $('#jl-suite').value.trim(), fait_le: instant(jour) };
      const ids = new Set(gardees.map(g => g.f.id)), aSolder = $('#jl-solde').checked ? actions.filter(a => ouverte(a) && ids.has(a.fiche_id)).map(a => a.id) : [];
      bouton.disabled = true;
      let faites = 0;
      try {
        for (let i = 0; i < aSolder.length; i += LOT) await api.ecrire({ solder: aSolder.slice(i, i + LOT) });
        for (let i = 0; i < gardees.length; i += LOT) {
          msg.textContent = `Enregistrement… ${faites.toLocaleString('fr-FR')} sur ${gardees.length.toLocaleString('fr-FR')}`;
          faites += (await api.ecrire({ actions: gardees.slice(i, i + LOT).map(g => ({ ...modele, fiche_id: g.f.id, fiche_nom: g.f.nom, adresse: g.adresse })) })).actions.length;
        }
        D.vue = ''; D.onglet = 'journal'; await charger();
      } catch (x) { await charger(true); msg.textContent = `Arrêt après ${faites.toLocaleString('fr-FR')} fiche(s) : ${x.message || 'réessayer'}. Le journal montre ce qui est déjà noté.`; bouton.disabled = false; }
    };
  }
  async function clicFenetre(e) {
    if (e.target.id === 'j-dlg') return $('#j-dlg').close(); // clic sur le voile
    const o = e.target.closest('[data-onglet]');
    if (o) { D.onglet = o.dataset.onglet; D.vue = ''; D.edition = null; D.page = 200; return corps(); }
    const j = e.target.closest('[data-j=jours]');
    if (j) return poserJours(j);
    const b = e.target.closest('[data-d]'); if (!b) return;
    const quoi = b.dataset.d, ligne = b.closest('[data-id]'), id = ligne && ligne.dataset.id, camp = b.closest('[data-camp]');
    if (quoi === 'fermer') return $('#j-dlg').close();
    if (quoi === 'recharger') return charger();
    if (quoi === 'plus') { D.page += 200; return corps(); }
    if (quoi === 'retour') { D.vue = ''; D.edition = null; return corps(); }
    if (quoi === 'nouvelle') { D.vue = 'campagne'; D.edition = null; return corps(); }
    if (quoi === 'lot') { D.vue = 'lot'; return corps(); }
    if (quoi === 'corriger-campagne') { D.vue = 'campagne'; D.edition = campagnes.find(c => c.id === camp.dataset.camp); return corps(); }
    if (quoi === 'fiches-campagne') return poserFiltre('', camp.dataset.camp);
    if (quoi === 'liste-relances') return poserFiltre('a_relancer', D.campRel);
    if (quoi === 'fiche') {
      if (hote.ouvrir(b.dataset.fiche)) return $('#j-dlg').close();
      b.insertAdjacentHTML('afterend', ' <span class="msg">Cette fiche n\'est plus dans la base.</span>'); b.disabled = true; return;
    }
    if (quoi === 'csv-relances') return exporter('relances', relances().filter(a => !D.campRel || a.campagne === D.campRel));
    if (quoi === 'csv-journal') return exporter('journal', filtreJournal());
    try {
      b.disabled = true;
      if (quoi === 'classer') {
        await api.ecrire({ solder: [id] }); const quand = new Date().toISOString();
        actions = actions.map(x => x.id === id ? { ...x, suite_faite_le: quand } : x);
      } else if (quoi === 'reporter') {
        const a = actions.find(x => x.id === id);
        const { action } = await api.ecrire({ action: { id, date_suite: plus(7, a.date_suite > auj() ? a.date_suite : auj()) } });
        actions = actions.map(x => x.id === id ? { ...x, ...action, contenu: undefined } : x);
      }
      detail = new Map(); indexer(); peindre();
    } catch (x) { b.disabled = false; b.textContent = 'Échec, réessayer'; }
  }
  async function exporter(nom, lignes) {
    const cols = ['date', 'fiche', 'identifiant', 'action', 'objet', 'adresse', 'campagne', 'resultat', 'relance_le', 'a_faire', 'relance_reglee_le', 'auteur'];
    const c = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[";\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const csv = '﻿' + cols.join(';') + '\n' + lignes.map(a => [jourDe(a.fait_le), a.fiche_nom, a.fiche_id, libelle(a), a.objet, a.adresse, a.campagne && nomCampagne(a.campagne), RESULTATS[a.resultat] && a.resultat ? RESULTATS[a.resultat] : a.resultat, a.date_suite, a.suite, jourDe(a.suite_faite_le), a.auteur].map(c).join(';')).join('\n');
    const dl = await window.claude.use('downloads');
    await dl.save({ filename: `${nom}-${document.documentElement.dataset.base || 'base'}-${auj()}.csv`, data: new Blob([csv], { type: 'text/csv' }) });
  }

  const Journal = window.Journal = {
    brancher(h) {
      hote = h;
      const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
      barre(); filtres(); charger();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') charger(true); });
      setInterval(() => { if (document.visibilityState === 'visible') charger(true); }, 120000);
    },
    garde(f) {
      if (!F.suivi && !F.campagne) return true;
      const e = parFiche.get(f.id);
      if (F.campagne && !(e && e.campagnes.has(F.campagne))) return false;
      return F.suivi === 'a_relancer' ? !!(e && e.relance && e.relance <= auj()) : F.suivi === 'prevue' ? !!(e && e.relance && e.relance > auj())
        : F.suivi === 'reponse' ? !!(e && e.entrant) : F.suivi === 'avec' ? !!e : F.suivi === 'sans' ? !e : true;
    },
    statut(id, brut) {
      const e = parFiche.get(id);
      return !e ? brut : e.oppose ? 'ne_pas_contacter' : e.sortant && (brut === 'a_qualifier' || brut === 'a_contacter') ? 'contacte' : brut;
    },
    etiquettes(id) {
      const e = parFiche.get(id);
      if (!e) return '';
      return (e.relance ? `<span class="tag ${e.relance <= auj() ? 'j-due' : 'st'}" title="${esc(echeance(e.relance))}">${e.relance <= auj() ? 'à relancer' : 'relance ' + esc(fr(e.relance))}</span>` : '')
        + `<span class="tag">${pluriel(e.n, 'action')}</span>`;
    },
    raz() { F.suivi = ''; F.campagne = ''; filtres(); },
    fiche(f) {
      if (!f || !courante || courante.id !== f.id) formulaire = null;
      courante = f;
      const z = $('#j-fiche');
      if (!f || !z) return;
      z.className = 'j-zone'; z.onclick = agir;
      if (panne) { z.innerHTML = `<h3>Actions et relances</h3><p class="msg">${esc(panne)} <button type="button" class="j-mini" data-j="recharger">Réessayer</button></p>`; return; }
      if (!pret) { z.innerHTML = '<h3>Actions et relances</h3><p class="msg">Lecture du journal…</p>'; return; }
      const legeres = actions.filter(a => a.fiche_id === f.id), siennes = detail.get(f.id) || legeres;
      z.innerHTML = `<h3>Actions et relances</h3>${siennes.filter(ouverte).sort((a, b) => a.date_suite.localeCompare(b.date_suite)).map(rappel).join('')}
${formulaire ? formAction(f, formulaire.action) : '<button class="btn p" type="button" data-j="ouvrir">Noter une action</button>'}
${siennes.length ? `<ol class="j-frise" reversed>${siennes.map(element).join('')}</ol>` : (formulaire ? '' : '<p class="msg">Rien de noté sur cette fiche. Un e-mail envoyé, un appel, une réponse reçue : chaque action se note ici, avec la date de la relance.</p>')}`;
      if (formulaire) brancherForm(f, formulaire.action);
      if (legeres.length && !detail.has(f.id)) {
        api.fiche(f.id).then(({ actions: completes }) => {
          detail.set(f.id, completes);
          if (courante && courante.id === f.id && !formulaire && completes.some(a => a.contenu)) Journal.fiche(f);
        }).catch(() => {});
      }
    },
  };
})();
