/*
 * TF Cards — moteur de calcul du combat (duel de draft).
 * Portage direct de l'analyse de draft de DraftGap :
 *   https://github.com/vigovlugt/draftgap (packages/core/src/draft/analysis.ts, rating/ratings.ts)
 *   MIT License — Copyright (c) 2026 Vigo Vlugt
 *   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 *   and associated documentation files (the "Software"), to deal in the Software without restriction,
 *   including without limitation the rights to use, copy, modify, merge, publish, distribute,
 *   sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 *   furnished to do so, subject to the following conditions: The above copyright notice and this
 *   permission notice shall be included in all copies or substantial portions of the Software.
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 * Données : jeu de données public de DraftGap (issu de LoLalytics), filtré pour TF Cards (draft-data.json).
 * Données pro (pro-data.json) : Oracle's Elixir (oracleselixir.com, Tim Sevenhuysen), parties pro 2024-2026 de toutes
 *   les ligues, fusionnées avec ban-teemo (github.com/wuTims/ban-teemo, GRID Open Access) et dédoublonnées ; sans seuil.
 * Combos : liste notée S/A/B de ban-teemo (knowledge/synergies.json, licence AGPL-3.0, https://github.com/wuTims/ban-teemo).
 *
 * Modifié pour TF Cards : poids réglables (WEIGHTS), sans WR général des champions, matchups en face-à-face brut,
 * matchups hors voie réduits.
 * Postes : 0 Top, 1 Jungle, 2 Mid, 3 ADC, 4 Support (comme DraftGap).
 * Une équipe = tableau de 5 { champ: "xayah", role: 3, statsRole?: 0 }.
 *   statsRole (facultatif) : poste dont on lit les stats à la place de `role`
 *   (easter egg : Obli joue Gragas ADC sans aucune perte -> statsRole = poste principal de Gragas).
 */
(function (root) {
  const ratingToWinrate = d => 1 / (1 + Math.pow(10, -d / 400));
  const winrateToRating = w => -400 * Math.log10(1 / w - 1);
  const PRIOR_GAMES = 1000; // DraftGap, niveau de risque « medium » (valeur par défaut du site)
  const ROLE_NAMES = ["Top", "Jungle", "Mid", "ADC", "Support"];
  // Poids TF Cards (DraftGap = tout à 1). Mathieu trouve les matchups trop forts (10/12) :
  // les 5 duels de voie gardent leur poids, les 20 autres matchups (ex. Top contre Jungle) sont réduits.
  const WEIGHTS = { champions: 0, duos: 1, matchupsLane: 1, matchupsOther: 0.25, pro: 0.5, popularity: 1, comp: 1, combos: 1 };
  // Combos (idée et données de ban-teemo, AGPL-3.0) : paires notées S/A/B à la main ; le bonus de chaque rang
  // est mesuré sur les parties pro (voir pro-data.json « combos »). Comptés sur toutes les paires de l'équipe.
  // Composition (Mathieu, 10/12) : effets mesurés sur 29 783 parties pro (régression logistique, voir pro-data.json « comp »)
  // à partir des notes officielles Riot des champions (contrôle, dégâts, utilité, mobilité, type de dégâts).
  const LOGIT_TO_RATING = 400 / Math.LN10;
  // Mathieu (10/12) : le nombre de parties pro d'un duo est un indicateur en soi (ex. Jhin + Bard, très joué).
  // Popularité = log du « lift » : parties du duo / parties attendues si les deux champions étaient choisis au hasard
  // l'un de l'autre. Un duo choisi plus souvent que le hasard par les pros prend un bonus, un duo évité un malus.
  const POP_SCALE = 15, POP_SMOOTH = 5, POP_CONF = 50;
  // Mathieu (10/12) : on ajoute les drafts pro, sans seuil de parties. Peu de parties par paire :
  // chaque stat pro est tirée vers l'attendu par PRO_PRIOR_GAMES parties fictives.
  const PRO_PRIOR_GAMES = 100; // 30 au départ ; passé à 100 (10/12) pour limiter le bruit des paires rares
  // Mathieu (10/12) : on ne compte que 4 synergies par équipe, celles qui ont du sens en jeu :
  // botlane (ADC + Support), Mid + Jungle, Mid + Support, Jungle + Support.
  const DUO_PAIRS = [[3, 4], [1, 2], [2, 4], [1, 4]];
  // Mathieu (10/12) : pas de WR général des champions (trop biaisé par le patch), seulement le face-à-face.
  // Matchups en mode « brut » : WR réel de A contre B (moyenne des deux sens), tiré vers 50 % s'il y a peu de parties,
  // au lieu de l'écart au WR attendu de DraftGap. Mettre RAW_MATCHUPS = false pour revenir à DraftGap.
  const RAW_MATCHUPS = true;

  let DATA = null, PRO = null;
  async function load(url, proUrl) {
    if (!DATA) DATA = await (await fetch(url || "draft-data.json")).json();
    if (!PRO) { try { PRO = await (await fetch(proUrl || "pro-data.json")).json(); } catch (e) { PRO = { champ: {} }; } }
    return DATA;
  }
  function setData(d, p) { DATA = d; PRO = p || { champ: {} }; }
  // ----- drafts pro -----
  const prd = (c, r) => (PRO.champ[c] || {})[r] || null;
  const proPair = (c, r, kind, r2, c2) => { const d = prd(c, r); return (d && d[kind][r2] && d[kind][r2][c2]) || [0, 0]; };
  // WR pro d'un champion à un poste, tiré vers 50 %
  const proChampRating = (c, r) => { const d = prd(c, r), g = d ? d.g : [0, 0]; return winrateToRating((g[1] + PRO_PRIOR_GAMES * 0.5) / (g[0] + PRO_PRIOR_GAMES)); };
  function proDuoRating(a, b) {
    const ra = sr(a), rb = sr(b);
    const expected = proChampRating(a.champ, ra) + proChampRating(b.champ, rb);
    const s1 = proPair(a.champ, ra, "s", rb, b.champ), s2 = proPair(b.champ, rb, "s", ra, a.champ);
    const games = (s1[0] + s2[0]) / 2, wins = (s1[1] + s2[1]) / 2;
    const w = (wins + PRO_PRIOR_GAMES * ratingToWinrate(expected)) / (games + PRO_PRIOR_GAMES);
    const nA = (prd(a.champ, ra) || { g: [0] }).g[0], nB = (prd(b.champ, rb) || { g: [0] }).g[0];
    const exp = PRO.games ? nA * nB / (2 * PRO.games) : 0;
    const lift = (games + POP_SMOOTH) / (exp + POP_SMOOTH);
    const pop = POP_SCALE * Math.log(lift) * (games + exp) / (games + exp + POP_CONF);
    return { rating: winrateToRating(w) - expected, games, wr: games ? wins / games : null, lift, expectedGames: exp, pop };
  }
  // Composition d'une équipe : somme des notes Riot (contrôle, dégâts, utilité, mobilité) + « mono dégâts »
  // (0-1 ou 4-5 champions à dégâts magiques). Renvoie les traits et la contribution en rating.
  function compTraits(t) {
    const C = PRO.comp; if (!C) return null;
    const at = t.map(p => C.attrs[p.champ]).filter(Boolean); if (at.length < t.length) return null;
    const ap = at.filter(a => a.damage_type === "Magic").length;
    const tr = { ctrl: 0, dmg: 0, util: 0, mob: 0, ap, mono_dmg: (ap <= 1 || ap >= 4) ? 1 : 0 };
    for (const a of at) { tr.ctrl += a.control; tr.dmg += a.damage; tr.util += a.utility; tr.mob += a.mobility; }
    return tr;
  }
  function compRating(tA, tB) {
    const a = compTraits(tA), b = compTraits(tB); if (!a || !b) return { rating: 0, a, b, parts: {} };
    const parts = {}; let r = 0;
    for (const k in PRO.comp.coef) { parts[k] = PRO.comp.coef[k] * (a[k] - b[k]) * LOGIT_TO_RATING; r += parts[k]; }
    return { rating: r, a, b, parts };
  }
  function combosOf(t) {
    const C = PRO.combos; if (!C) return [];
    const out = [];
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) {
      const k = [t[i].champ, t[j].champ].sort().join("|"), c = C.list[k];
      if (c) out.push({ a: t[i], b: t[j], tier: c[0], id: c[1], rating: winrateToRating(0.5 + (C.bonusPct[c[0]] || 0) / 100) });
    }
    return out;
  }
  function proMatchupRating(a, e) {
    const ra = sr(a), re = sr(e);
    const m1 = proPair(a.champ, ra, "x", re, e.champ), m2 = proPair(e.champ, re, "x", ra, a.champ);
    const wins = (m1[1] + (m2[0] - m2[1])) / 2, games = (m1[0] + m2[0]) / 2;
    const w = (wins + PRO_PRIOR_GAMES * 0.5) / (games + PRO_PRIOR_GAMES);
    return { rating: winrateToRating(w), games, wr: games ? wins / games : null };
  }
  const rd = (c, r) => (DATA.champ[c] || {})[r] || null;
  const wr = s => (s && s[0] ? s[1] / s[0] : 0.5);
  // stats d'un champion à un poste : [parties, victoires] (période courte « p » ou 30 jours « m »)
  const base = (c, r, k) => { const d = rd(c, r); return d ? d[k] : [0, 0]; };
  const pair = (c, r, kind, r2, c2) => { const d = rd(c, r); return (d && d[kind][r2] && d[kind][r2][c2]) || [0, 0]; };
  // poste dont on lit les stats
  const sr = p => (p.statsRole ?? p.role);

  function championRating(p) {
    const r = sr(p), cur = base(p.champ, r, "p"), full = base(p.champ, r, "m");
    const games = cur[0] + PRIOR_GAMES, wins = cur[1] + PRIOR_GAMES * wr(full);
    return winrateToRating(wins / games);
  }

  function duoRating(a, b) {
    const ra = sr(a), rb = sr(b);
    const expected = winrateToRating(wr(base(a.champ, ra, "m"))) + winrateToRating(wr(base(b.champ, rb, "m")));
    const s1 = pair(a.champ, ra, "s", rb, b.champ), s2 = pair(b.champ, rb, "s", ra, a.champ);
    const games = (s1[0] + s2[0]) / 2, wins = (s1[1] + s2[1]) / 2;
    const w = (wins + PRIOR_GAMES * ratingToWinrate(expected)) / (games + PRIOR_GAMES);
    return { rating: winrateToRating(w) - expected, games };
  }

  function matchupRating(a, e) {
    const ra = sr(a), re = sr(e);
    if (RAW_MATCHUPS) {
      const m1 = pair(a.champ, ra, "x", re, e.champ), m2 = pair(e.champ, re, "x", ra, a.champ);
      const wins = (m1[1] + (m2[0] - m2[1])) / 2, games = (m1[0] + m2[0]) / 2;
      const w = (wins + PRIOR_GAMES * 0.5) / (games + PRIOR_GAMES);
      return { rating: winrateToRating(w), games, wr: games ? wins / games : null };
    }
    const expected = winrateToRating(wr(base(a.champ, ra, "m"))) - winrateToRating(wr(base(e.champ, re, "m")));
    const m1 = pair(a.champ, ra, "x", re, e.champ), m2 = pair(e.champ, re, "x", ra, a.champ);
    const wins = (m1[1] + (m2[0] - m2[1])) / 2, games = (m1[0] + m2[0]) / 2;
    const w = (wins + PRIOR_GAMES * ratingToWinrate(expected)) / (games + PRIOR_GAMES);
    return { rating: winrateToRating(w) - expected, games };
  }

  // Analyse complète, comme analyzeDraft() de DraftGap. Retourne la chance de victoire de l'équipe A et le détail.
  function analyze(teamA, teamB, opts) {
    const champs = t => t.map(p => ({ ...p, rating: championRating(p) }));
    const duos = t => { const out = []; for (const [r1, r2] of DUO_PAIRS) { const x = t.find(p => p.role === r1), y = t.find(p => p.role === r2); if (!x || !y) continue; out.push({ a: x, b: y, ...duoRating(x, y), pro: proDuoRating(x, y) }); } return out; };
    const A = champs(teamA), B = champs(teamB), dA = duos(teamA), dB = duos(teamB);
    const W = { ...WEIGHTS, ...(opts && opts.weights) };
    const mu = []; for (const a of teamA) for (const e of teamB) { const m = matchupRating(a, e), p = proMatchupRating(a, e), lane = a.role === e.role, k = lane ? W.matchupsLane : W.matchupsOther; mu.push({ a, e, lane, raw: m.rating, games: m.games, wr: m.wr, pro: p, solo: m.rating * k, proPart: p.rating * k * W.pro, rating: (m.rating + p.rating * W.pro) * k }); }
    const sum = (l, k = "rating") => l.reduce((s, x) => s + x[k], 0);
    for (const l of [A, B]) for (const x of l) x.rating *= W.champions;
    for (const l of [dA, dB]) for (const x of l) { x.solo = x.rating * W.duos; x.proPart = x.pro.rating * W.pro * W.duos; x.popPart = x.pro.pop * W.popularity * W.duos; x.rating = x.solo + x.proPart + x.popPart; }
    const comp = compRating(teamA, teamB); comp.rating *= W.comp;
    const cA = combosOf(teamA), cB = combosOf(teamB); for (const x of [...cA, ...cB]) x.rating *= W.combos;
    const total = sum(A) + sum(dA) + sum(mu) - sum(B) - sum(dB) + comp.rating + sum(cA) - sum(cB);
    return {
      winrate: ratingToWinrate(total), total,
      champions: { a: A, b: B, a_total: sum(A), b_total: sum(B) },
      duos: { a: dA, b: dB, a_total: sum(dA), b_total: sum(dB) },
      matchups: { list: mu, total: sum(mu) },
      comp,
      combos: { a: cA, b: cB, a_total: sum(cA), b_total: sum(cB) },
    };
  }

  // Conversion d'un rating en « points de % » autour de 50 %, pour l'affichage du détail.
  const ratingToPct = d => (ratingToWinrate(d) - 0.5) * 100;

  root.TFDraft = { RAW_MATCHUPS, WEIGHTS, PRO_PRIOR_GAMES, DUO_PAIRS, load, setData, analyze, ratingToPct, ratingToWinrate, winrateToRating, ROLE_NAMES, PRIOR_GAMES };
})(typeof window !== "undefined" ? window : globalThis);
