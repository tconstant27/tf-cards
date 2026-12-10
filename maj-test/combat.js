/* TF Cards — mode combat (interface). Toute la logique (draft, bot, résultat, récompenses) est sur le serveur :
 * fonction Supabase « combat » (supabase/functions/combat/index.ts). Licence AGPL-3.0, voir CREDITS.md. */
(function () {
  const ROLES = ["Top", "Jungle", "Mid", "ADC", "Support"];
  const PASSIVE_TXT = { side80: "80 % de chances de gagner le pile ou face", ban5: "5 bans au lieu de 3", swap: "Une fois par partie, change toute ta main" };
  const RAR_TXT = { C: "Facile", R: "Moyen", P: "Difficile", E: "Très difficile" };
  let HOME = null, M = null, timer = null, busy = false, deckSel = null, deckSpecial = null;

  const css = `
  #v-combat .cmode{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:14px;margin-top:12px}
  #v-combat .cmode h3{margin:0 0 4px;font-size:20px}#v-combat .cmode p{margin:0 0 10px;color:var(--mut);font-size:13px}
  .rgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(98px,1fr));gap:8px}
  .rbtn{background:var(--panel2);border:1px solid var(--line);border-radius:10px;padding:9px 6px;text-align:center;font-weight:700;font-size:13px}
  .rbtn small{display:block;font-weight:500;color:var(--mut);font-size:11px;margin-top:2px}.rbtn.ok{border-color:#4cd07d;box-shadow:inset 0 0 0 1px #4cd07d55}
  .cbar{display:flex;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--mut)}.cbar b{color:var(--txt)}
  #cbt{position:fixed;inset:0;z-index:60;background:#0b0d14f7;overflow:auto;display:none;padding:14px 12px 40px}#cbt.on{display:block}
  #cbt .in{max-width:720px;margin:0 auto}#cbt h2{font-size:22px}
  .ctop{display:flex;justify-content:space-between;align-items:center;gap:8px}.ctop .x{background:var(--panel2);border-radius:10px;padding:6px 10px;font-size:12px}
  .cturn{margin:10px 0;padding:10px 12px;border-radius:12px;background:var(--panel);border:1px solid var(--line);font-weight:700}
  .cturn.mine{border-color:var(--gold);box-shadow:0 0 0 1px #f7a82355}.ctime{height:4px;border-radius:2px;background:var(--gold);margin-top:8px;transition:width .25s linear}
  .board{display:grid;grid-template-columns:1fr 1fr;gap:8px}.tcol{background:var(--panel);border-radius:12px;padding:8px;border-top:3px solid #3fa7ff}.tcol.red{border-top-color:#ff5a5a}
  .tcol h4{margin:0 0 6px;font:700 13px Rajdhani,Inter}.tslot{display:flex;align-items:center;gap:6px;padding:4px 0;border-bottom:1px solid #ffffff10;font-size:13px}
  .tslot i{font-style:normal;color:var(--mut);width:56px;font-size:11px}.tslot b{flex:1}
  .bans{margin:8px 0;font-size:12px;color:var(--mut)}.bans s{color:#ff8a8a;margin-right:6px}
  .hand{display:flex;gap:6px;overflow-x:auto;padding:6px 0 10px}.hcard{flex:none;width:96px;container-type:inline-size;opacity:.38;transition:transform .15s}
  .hcard.ok{opacity:1;cursor:pointer}.hcard.sel{transform:translateY(-8px);filter:drop-shadow(0 0 8px var(--gold))}
  .cact{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}
  .cres{text-align:center;padding:18px 8px}.cres .big{font:700 42px Rajdhani,Inter;letter-spacing:2px}.cres .big.w{color:#4cd07d}.cres .big.l{color:#ff6b6b}
  .cres ul{text-align:left;max-width:460px;margin:10px auto;padding-left:0;list-style:none}.cres li{padding:5px 0;border-bottom:1px solid #ffffff10;font-size:14px}
  .dgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:6px}.dcard{container-type:inline-size;opacity:.45;cursor:pointer;position:relative}
  .dcard.on{opacity:1}.dcard.on::after{content:"✓";position:absolute;top:2px;right:4px;background:var(--gold);color:#1a1200;border-radius:50%;width:20px;height:20px;display:grid;place-items:center;font-weight:800;font-size:12px}
  .dhead{position:sticky;top:-14px;background:#0b0d14f2;padding:8px 0;z-index:2}
  .clog{font-size:12px;color:var(--mut);margin-top:10px;max-height:120px;overflow:auto}`;
  document.head.insertAdjacentHTML("beforeend", `<style>${css}</style>`);

  async function call(body) {
    const { data: { session } } = await sb.auth.getSession();
    const r = await fetch(SB_URL + "/functions/v1/combat", { method: "POST", headers: { Authorization: "Bearer " + session.access_token, apikey: SB_KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ error: "Réponse invalide du serveur." }));
    if (!r.ok || j.error) { toast(j.error || "Erreur"); throw new Error(j.error); }
    return j;
  }
  const C = id => BY_ID[id];
  const champOf = id => (C(id) && C(id).champ) || "?";
  const mini = (id, cls = "") => `<div class="${cls}" data-id="${id}">${C(id) ? cardHTML(C(id), { holo: !!S.holo[id], champFace: true }) : id}</div>`;
  const lolOwned = () => Object.keys(S.col).filter(id => C(id) && SET_BY[C(id).set].game === "LOL");
  const roleIdx = id => ROLES.indexOf(C(id).role);

  // ---------- accueil ----------
  async function loadHome() {
    const el = $("#v-combat");
    el.innerHTML = `<div class="panel" style="margin-top:0">Chargement…</div>`;
    try { HOME = await call({ action: "home" }); } catch (e) { el.innerHTML = `<div class="panel" style="margin-top:0">${esc(e.message)}</div>`; return; }
    const d = HOME.deck, n = d.cards.length;
    const okDeck = n >= 15 && n <= 20;
    const ch = HOME.challenge, run = ch.run;
    el.innerHTML = `
      ${HOME.current ? `<div class="cmode" style="border-color:var(--gold)"><h3 class="disp">Combat en cours</h3><p>Reprends là où tu t'étais arrêté.</p><button class="btn" id="cResume">Reprendre</button></div>` : ""}
      <div class="cmode"><h3 class="disp">⚔️ Ton deck</h3><p>${okDeck ? `${n} cartes${d.special ? ` · carte spéciale : ${esc(C(d.special).name)} (${PASSIVE_TXT[HOME.passives[d.special]]})` : ""}` : "Compose un deck de 15 à 20 cartes League of Legends (au moins 2 par poste) pour jouer."}</p>
        <button class="btn${okDeck ? " alt" : ""}" id="cDeck">${okDeck ? "Modifier le deck" : "Créer mon deck"}</button></div>
      <div class="cmode"><h3 class="disp">🛡️ Solo · Affronte les rosters</h3><p>Bats chaque roster une première fois pour gagner ${HOME.rewards.solo} déchets.</p>
        <div class="rgrid">${HOME.solo.map(r => `<button class="rbtn${r.beaten ? " ok" : ""}" data-set="${r.set}">${esc(r.name || r.set)}<small>${r.beaten ? "✓ battu" : RAR_TXT[r.rar] || ""}</small></button>`).join("")}</div></div>
      <div class="cmode"><h3 class="disp">📅 Combat du jour</h3><p>Ton deck contre l'équipe du jour, la même pour tout le monde. Un essai par jour · victoire = ${HOME.rewards.daily} déchets.</p>
        <div class="cbar">Équipe du jour : ${HOME.daily.team.map(id => `<b>${esc(champOf(id))}</b>`).join(" · ")}</div>
        <div style="margin-top:10px">${HOME.daily.played ? `<span class="cbar">${HOME.daily.win === true ? "✅ Gagné aujourd'hui !" : HOME.daily.win === false ? "❌ Perdu aujourd'hui. Reviens demain !" : "Combat du jour en cours."}</span>` : `<button class="btn" id="cDaily">Jouer</button>`}</div></div>
      <div class="cmode"><h3 class="disp">🏆 Challenge · Nexus Tour</h3><p>6 matchs à la suite, de plus en plus durs. Récompense une fois par jour, au premier run terminé : 6-0 = 100 · 5-1 = 50 · 4-2 = 25 · 3-3 = 10 · 2-4 = 5 déchets.</p>
        ${run ? `<div class="cbar">Run en cours : match <b>${run.stage + 1}/6</b> · <b>${run.wins}</b> victoire${run.wins > 1 ? "s" : ""} · <b>${run.losses}</b> défaite${run.losses > 1 ? "s" : ""} · prochain adversaire <b>${esc(SET_BY[run.opps[run.stage]]?.short || "")}</b></div>` : ""}
        <div class="cbar" style="margin-top:4px">${ch.rewardedToday ? "Récompense du jour déjà touchée : tu peux rejouer pour le plaisir." : "Récompense du jour encore disponible."}</div>
        <div style="margin-top:10px"><button class="btn" id="cChal">${run ? "Match suivant" : "Lancer un run"}</button></div></div>`;
    const need = f => () => { if (!okDeck) { toast("Crée d'abord ton deck."); return openDeck(); } f(); };
    $("#cDeck").onclick = openDeck;
    if ($("#cResume")) $("#cResume").onclick = () => openMatch(HOME.current.id);
    el.querySelectorAll(".rbtn").forEach(b => b.onclick = need(() => start({ mode: "solo", set: b.dataset.set })));
    if ($("#cDaily")) $("#cDaily").onclick = need(() => start({ mode: "daily" }));
    $("#cChal").onclick = need(() => start({ mode: "challenge" }));
  }

  // ---------- deck ----------
  function openDeck() {
    deckSel = new Set((HOME && HOME.deck.cards || []).filter(id => S.col[id]));
    deckSpecial = HOME && HOME.deck.special && S.col[HOME.deck.special] ? HOME.deck.special : null;
    drawDeck();
    $("#cbt").classList.add("on");
  }
  function drawDeck() {
    const own = lolOwned(), cnt = r => [...deckSel].filter(id => roleIdx(id) === r).length;
    const specials = Object.keys(HOME.passives).filter(id => S.col[id]);
    const ok = deckSel.size >= 15 && deckSel.size <= 20 && ROLES.every((_, r) => cnt(r) >= 2);
    $("#cbt .in").innerHTML = `
      <div class="dhead"><div class="ctop"><h2 class="disp">Mon deck · ${deckSel.size}/20</h2><button class="x" id="dClose">Fermer</button></div>
      <div class="cbar" style="margin:6px 0">${ROLES.map((r, i) => `${r} <b style="color:${cnt(i) >= 2 ? "#4cd07d" : "#ff8a8a"}">${cnt(i)}</b>`).join(" · ")} · Remplaçants <b>${[...deckSel].filter(id => roleIdx(id) < 0).length}</b></div>
      <button class="btn" id="dSave" ${ok ? "" : "disabled style='opacity:.5'"}>Enregistrer</button></div>
      <p class="note" style="color:var(--mut);font-size:13px">15 à 20 cartes LoL, au moins 2 par poste. Un champion ne peut être joué qu'une fois par draft : attention aux doublons (Volibear, Pyke, Nidalee…).</p>
      <div class="sect">Carte spéciale (passif)</div>
      ${specials.length ? `<div class="dgrid">${specials.map(id => `<div class="dcard sp${deckSpecial === id ? " on" : ""}" data-id="${id}">${cardHTML(C(id), { holo: !!S.holo[id] })}<div class="cbar" style="justify-content:center;text-align:center">${PASSIVE_TXT[HOME.passives[id]]}</div></div>`).join("")}</div>` : `<p class="cbar">Tu n'as pas encore de carte avec un passif (CEO toto, Vincc, Momo ou leurs signées).</p>`}
      ${ROLES.concat(["Sub"]).map((r, i) => { const ids = own.filter(id => (i < 5 ? roleIdx(id) === i : roleIdx(id) < 0)); return ids.length ? `<div class="sect">${i < 5 ? r : "Remplaçants"}</div><div class="dgrid">${ids.map(id => `<div class="dcard dc${deckSel.has(id) ? " on" : ""}" data-id="${id}">${cardHTML(C(id), { holo: !!S.holo[id], champFace: true })}</div>`).join("")}</div>` : ""; }).join("")}`;
    $("#dClose").onclick = () => { $("#cbt").classList.remove("on"); };
    $("#cbt").querySelectorAll(".dc").forEach(x => x.onclick = () => { const id = x.dataset.id; if (deckSel.has(id)) deckSel.delete(id); else if (deckSel.size < 20) deckSel.add(id); else toast("20 cartes maximum."); drawDeck(); });
    $("#cbt").querySelectorAll(".sp").forEach(x => x.onclick = () => { deckSpecial = deckSpecial === x.dataset.id ? null : x.dataset.id; drawDeck(); });
    $("#dSave").onclick = async () => { if (!ok) return; try { await call({ action: "save_deck", cards: [...deckSel], special: deckSpecial }); toast("Deck enregistré !"); $("#cbt").classList.remove("on"); loadHome(); } catch (e) { } };
  }

  // ---------- match ----------
  async function start(body) { if (busy) return; busy = true; try { M = await call({ action: "start", ...body }); showMatch(); } catch (e) { } busy = false; }
  async function openMatch(id) { try { M = await call({ action: "view", id }); showMatch(); } catch (e) { } }
  async function act(body) { if (busy) return; busy = true; try { M = await call({ action: "act", id: M.id, ...body }); } catch (e) { } busy = false; drawMatch(); }
  function showMatch() { $("#cbt").classList.add("on"); drawMatch(); }
  let sel = null, clockOff = 0;
  function teamCol(team, mine, blue) {
    return `<div class="tcol${blue ? "" : " red"}"><h4>${mine ? "Toi" : esc(M.opp.name)} · ${blue ? "Blue" : "Red"}</h4>${ROLES.map((r, i) => `<div class="tslot"><i>${r}</i><b>${team[i] ? esc(champOf(team[i])) : "—"}</b>${team[i] ? `<small style="color:var(--mut)">${esc(C(team[i]).name)}</small>` : ""}</div>`).join("")}</div>`;
  }
  function drawMatch() {
    clearInterval(timer); sel = null;
    const box = $("#cbt .in");
    if (!M) return;
    clockOff = M.now - Date.now();
    const head = `<div class="ctop"><h2 class="disp">${esc(M.opp.name)}</h2><button class="x" id="mClose">${M.phase === "done" ? "Fermer" : "Quitter"}</button></div>`;
    if (M.phase === "done") return drawResult(box, head);
    if (M.phase === "side") {
      box.innerHTML = `${head}<div class="cturn mine">🪙 Tu as gagné le pile ou face${M.passive === "side80" ? " (passif toto)" : ""} ! Choisis ton side.<div class="ctime" id="ctime"></div></div>
        <div class="cact"><button class="btn" id="sBlue">Blue side · premier pick</button><button class="btn alt" id="sRed">Red side · dernier pick</button></div>`;
      $("#sBlue").onclick = () => act({ kind: "side", blue: true }); $("#sRed").onclick = () => act({ kind: "side", blue: false });
    } else {
      const t = M.turn, mine = t && t.mine;
      const bans = M.banned.map(b => `<s title="${b.who === "p" ? "ton ban" : "ban adverse"}">${b.who === "p" ? "🔵" : "🔴"} ${esc(champOf(b.card))}</s>`).join("") || "aucun";
      box.innerHTML = `${head}
        <div class="cbar">${M.coin === "p" ? "Tu as gagné le pile ou face." : "L'adversaire a gagné le pile ou face."} Tu joues ${M.blue ? "Blue side" : "Red side"}.${M.passive ? ` Passif : ${PASSIVE_TXT[M.passive]}.` : ""}</div>
        <div class="cturn${mine ? " mine" : ""}">${t ? `${t.t === "ban" ? "Ban" : "Pick"} · étape ${t.n + 1}/${t.total} · ${mine ? (t.t === "ban" ? "à toi de bannir : joue une carte, son champion est interdit pour les deux équipes" : "à toi de choisir") : "l'adversaire réfléchit…"}` : ""}<div class="ctime" id="ctime"></div></div>
        <div class="board">${M.blue ? teamCol(M.myTeam, true, true) + teamCol(M.oppTeam, false, false) : teamCol(M.oppTeam, false, true) + teamCol(M.myTeam, true, false)}</div>
        <div class="bans">Bans : ${bans}</div>
        <div class="sect" style="margin:8px 0 0">Ta main <span style="letter-spacing:0">· ${M.deckLeft} cartes dans ton deck${M.mull ? "" : " · repioche automatique déjà utilisée"}</span></div>
        <div class="hand">${M.hand.map(id => mini(id, "hcard" + (M.playable.includes(id) ? " ok" : ""))).join("")}</div>
        <div class="cact"><button class="btn" id="hPlay" disabled style="opacity:.5">${t && t.t === "ban" ? "Bannir" : "Jouer"}</button>${M.swap && mine ? `<button class="btn alt" id="hSwap">Changer ma main (passif Momo)</button>` : ""}</div>
        <div class="cbar" style="margin-top:6px">Les cartes grisées ne peuvent pas être jouées (champion déjà pris ou banni, ou poste déjà occupé). Si aucune carte n'est jouable, le jeu repioche pour toi.</div>
        <div class="clog">${logTxt()}</div>`;
      box.querySelectorAll(".hcard.ok").forEach(x => x.onclick = () => { sel = x.dataset.id; box.querySelectorAll(".hcard").forEach(y => y.classList.toggle("sel", y === x)); const b = $("#hPlay"); b.disabled = false; b.style.opacity = 1; });
      $("#hPlay").onclick = () => { if (sel) act({ kind: "play", card: sel }); };
      if ($("#hSwap")) $("#hSwap").onclick = () => act({ kind: "swap" });
    }
    $("#mClose").onclick = () => { $("#cbt").classList.remove("on"); clearInterval(timer); loadHome(); };
    if (M.deadline && (M.phase === "side" || (M.turn && M.turn.mine))) {
      timer = setInterval(() => {
        const left = M.deadline - (Date.now() + clockOff), bar = $("#ctime");
        if (bar) bar.style.width = Math.max(0, left / 300) + "%";
        if (left < -800) { clearInterval(timer); openMatch(M.id); }
      }, 250);
    }
  }
  function logTxt() {
    return M.log.slice().reverse().map(l => {
      const w = l.who === "p" ? "Tu" : "L'adversaire";
      if (l.t === "ban") return `${w} ${l.who === "p" ? "bannis" : "bannit"} ${esc(champOf(l.card))}${l.timeout ? " (temps écoulé)" : ""}${l.auto ? " (pioché dans le deck)" : ""}`;
      if (l.t === "pick") return `${w} ${l.who === "p" ? "choisis" : "choisit"} ${esc(champOf(l.card))} ${ROLES[l.role]}${l.timeout ? " (temps écoulé)" : ""}${l.auto ? " (pioché dans le deck)" : ""}${l.spare ? " (carte de secours)" : ""}`;
      if (l.t === "mulligan") return `${w} ${l.who === "p" ? "n'avais" : "n'avait"} aucune carte jouable : nouvelle main`;
      if (l.t === "swap") return "Tu changes ta main (passif Momo)";
      if (l.t === "skip") return `${w} ${l.who === "p" ? "passes" : "passe"} son ban`;
      return "";
    }).join("<br>");
  }
  function drawResult(box, head) {
    const r = M.result, s = r.summary, run = r.run;
    box.innerHTML = `${head}<div class="cres"><div class="big ${r.win ? "w" : "l"}">${r.win ? "VICTOIRE" : "DÉFAITE"}</div>
      <p style="font-size:15px">${esc(s.head)}</p>
      ${s.plus.length ? `<ul>${s.plus.map(x => `<li>✅ ${esc(x)}</li>`).join("")}</ul>` : ""}
      ${s.minus.length ? `<ul>${s.minus.map(x => `<li>❌ ${esc(x)}</li>`).join("")}</ul>` : ""}
      ${r.reward ? `<p style="font-size:18px;font-weight:800;color:#7de3ff">+${r.reward} déchets</p>` : ""}
      ${run ? `<p class="cbar" style="justify-content:center">Challenge : ${run.wins} victoire${run.wins > 1 ? "s" : ""} · ${run.losses} défaite${run.losses > 1 ? "s" : ""}${run.done ? " · run terminé !" : ` · match ${run.stage + 1}/6 ensuite`}</p>` : ""}
      <div class="board" style="margin-top:12px;text-align:left">${M.blue ? teamCol(M.myTeam, true, true) + teamCol(M.oppTeam, false, false) : teamCol(M.oppTeam, false, true) + teamCol(M.myTeam, true, false)}</div>
      <div class="cact" style="justify-content:center;margin-top:14px">${run && !run.done ? `<button class="btn" id="rNext">Match suivant</button>` : ""}<button class="btn alt" id="rBack">Retour</button></div></div>`;
    if (r.reward) { S.shards += r.reward; try { $("#shardCount").textContent = S.shards; } catch (e) { } }
    $("#rBack").onclick = () => { $("#cbt").classList.remove("on"); loadHome(); };
    if ($("#rNext")) $("#rNext").onclick = () => start({ mode: "challenge" });
  }

  // ---------- onglet ----------
  window.combatInit = function () {
    const allowed = (S.pseudo || "").toLowerCase() === "toto";
    let b = document.querySelector('nav.tabs button[data-v="combat"]');
    if (!allowed) { if (b) b.style.display = "none"; return; }
    if (!document.getElementById("v-combat")) {
      document.querySelector("main.wrap").insertAdjacentHTML("beforeend", `<section class="view" id="v-combat"></section>`);
      document.body.insertAdjacentHTML("beforeend", `<div id="cbt"><div class="in"></div></div>`);
    }
    if (!b) {
      document.querySelector("nav.tabs").insertAdjacentHTML("beforeend", `<button data-v="combat"><span class="ic">⚔️</span>Combat</button>`);
      b = document.querySelector('nav.tabs button[data-v="combat"]');
      b.onclick = () => { switchTab("combat"); loadHome(); };
    }
    b.style.display = "";
  };
})();
