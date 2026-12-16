(() => {
  "use strict";

  /* ---------- Config ---------- */

  const ROUND_LEN = 7;
  const ROUND_TIME = 25; // seconds per prompt
  const UNLISTED_SHARE = 0.3; // assumed % for valid answers with no share given

  const TIERS = [
    { id: "common",   name: "Common",           min: 15,  pts: 10,  emoji: "⬜" },
    { id: "uncommon", name: "Uncommon",         min: 5,   pts: 25,  emoji: "🟩" },
    { id: "rare",     name: "Rare",             min: 2,   pts: 50,  emoji: "🟦" },
    { id: "ultra",    name: "Ultra rare",       min: 0.8, pts: 75,  emoji: "🟪" },
    { id: "legend",   name: "One in a Billion", min: -1,  pts: 100, emoji: "🟨" },
  ];
  const MISS = { id: "miss", name: "Not accepted", pts: 0, emoji: "⬛" };
  const TIMEOUT = { id: "miss", name: "Time's up", pts: 0, emoji: "⬛" };
  const SKIPPED = { id: "miss", name: "Revealed", pts: 0, emoji: "⬛" };
  const TIER_BY_ID = Object.fromEntries([...TIERS, MISS].map(t => [t.id, t]));

  const LS = {
    all: "rarebytes.all.v1",
    daily: "rarebytes.daily.v1",
    relaxed: "rarebytes.relaxed.v1",
  };

  /* ---------- Text matching ---------- */

  function normalize(s) {
    return String(s)
      .normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/√/g, "sqrt").replace(/²/g, "2").replace(/³/g, "3").replace(/α/g, "alpha")
      .replace(/\+\+/g, "pp").replace(/\+/g, "plus")
      .replace(/#/g, "sharp").replace(/\*/g, "star").replace(/!/g, "fact")
      .replace(/[^a-z0-9]/g, "");
  }

  // Optimal string alignment distance (Levenshtein + adjacent transpositions).
  function editDistance(a, b, cap) {
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    const rows = a.length + 1, cols = b.length + 1;
    const d = Array.from({ length: rows }, () => new Array(cols).fill(0));
    for (let i = 0; i < rows; i++) d[i][0] = i;
    for (let j = 0; j < cols; j++) d[0][j] = j;
    for (let i = 1; i < rows; i++) {
      let rowMin = Infinity;
      for (let j = 1; j < cols; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          v = Math.min(v, d[i - 2][j - 2] + 1);
        }
        d[i][j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > cap) return cap + 1;
    }
    return d[a.length][b.length];
  }

  function tierFor(share) {
    return TIERS.find(t => share >= t.min);
  }

  /* ---------- Prompt pool ---------- */

  const PROMPTS = (window.PROMPTS || []).map((p, idx) => {
    const answers = [];
    const keys = new Map();
    p.a.split(";").map(s => s.trim()).filter(Boolean).forEach(entry => {
      let names = entry, share = null;
      const m = entry.match(/^(.*?)\s*=\s*([\d.]+)$/);
      if (m) { names = m[1]; share = parseFloat(m[2]); }
      // "∕" (U+2215) is a literal slash inside a name; "/" separates aliases.
      const parts = names.split("/").map(s => s.trim().replace(/∕/g, "/")).filter(Boolean);
      if (!parts.length) return;
      const ans = {
        name: parts[0],
        share: share == null ? UNLISTED_SHARE : share,
        listed: share != null,
      };
      ans.tier = tierFor(ans.share);
      const ai = answers.length;
      let added = false;
      parts.forEach(part => {
        const k = normalize(part);
        if (k && !keys.has(k)) { keys.set(k, ai); added = true; }
      });
      if (added) answers.push(ans);
    });
    const numeric = answers.every(a => /^\d+$/.test(a.name));
    return {
      idx,
      id: normalize(p.q).slice(0, 40),
      cat: p.cat,
      q: p.q,
      answers,
      keys,
      exact: numeric,
      firstWord: /git subcommand|shell command/i.test(p.q),
    };
  });

  function matchAnswer(prompt, input) {
    const raw = String(input || "").trim();
    const n = normalize(raw);
    if (!n) return null;

    const variants = [n];
    const add = v => { if (v && !variants.includes(v)) variants.push(v); };
    const lowered = raw.toLowerCase();
    const stripped = lowered.replace(/^(the|a|an|git|sudo)\s+/, "");
    add(normalize(stripped));
    if (prompt.firstWord) add(normalize(stripped.split(/\s+/)[0]));
    add(normalize(stripped.replace(/['’]s\b/g, "")));
    [...variants].forEach(v => {
      const base = v.replace(/(programminglanguage|language|algorithm|database)$/, "");
      add(base);
      [v, base].forEach(x => { if (x.length > 3 && x.endsWith("s")) add(x.slice(0, -1)); });
    });

    for (const v of variants) {
      if (prompt.keys.has(v)) return prompt.answers[prompt.keys.get(v)];
    }
    if (prompt.exact || n.length < 5) return null;

    const cap = n.length >= 9 ? 2 : 1;
    let best = cap + 1, bestIdx = -1, tie = false;
    for (const [k, ai] of prompt.keys) {
      if (k.length < 4) continue;
      const d = editDistance(n, k, cap);
      if (d < best) { best = d; bestIdx = ai; tie = false; }
      else if (d === best && ai !== bestIdx) tie = true;
    }
    if (best <= cap && !tie) return prompt.answers[bestIdx];
    return null;
  }

  function judge(prompt, input) {
    const ans = matchAnswer(prompt, input);
    if (!ans) return { input, answer: null, tier: "miss", pts: 0 };
    return { input, answer: ans.name, share: ans.share, listed: ans.listed, tier: ans.tier.id, pts: ans.tier.pts };
  }

  /* ---------- Helpers ---------- */

  const $app = document.getElementById("app");
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rnd = Math.random) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function dailyNumber(key) {
    const [y, m, d] = key.split("-").map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(2026, 0, 1)) / 86400000) + 1;
  }
  function dailyIds(key) {
    const seed = Number(key.replace(/-/g, "")) * 2654435761;
    return shuffle(PROMPTS.map(p => p.idx), mulberry32(seed)).slice(0, ROUND_LEN);
  }

  function shareLabel(r) {
    if (!r.answer) return "";
    return r.listed ? `≈${r.share}% of players` : "under 0.5% of players";
  }

  function tierPill(tierId, label) {
    const t = TIER_BY_ID[tierId] || MISS;
    return `<span class="pill t-${t.id}">${esc(label || t.name)}</span>`;
  }

  function revealHtml(prompt, highlight) {
    const listed = prompt.answers.filter(a => a.listed).sort((a, b) => b.share - a.share);
    const top = listed.slice(0, 5);
    const rarePool = prompt.answers.filter(a => !a.listed && a.name !== highlight);
    const rares = shuffle(rarePool).slice(0, 5);
    const li = a => `<li class="${a.name === highlight ? "mine" : ""}"><span>${esc(a.name)}</span>${tierPill(a.tier.id, a.listed ? `${a.share}%` : a.tier.name)}</li>`;
    return `
      <div class="reveal">
        <div class="reveal-col">
          <h4>Most common</h4>
          <ol>${top.map(li).join("")}</ol>
        </div>
        <div class="reveal-col">
          <h4>Some rare finds</h4>
          <ul>${rares.map(li).join("") || "<li>None listed</li>"}</ul>
        </div>
      </div>
      <p class="muted small">${prompt.answers.length} accepted answers in the pool.</p>`;
  }

  /* ---------- Timer ---------- */

  let timer = null;
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }

  /* ---------- Router ---------- */

  function go(view, opts) {
    stopTimer();
    window.scrollTo(0, 0);
    document.querySelectorAll(".topnav button").forEach(b => b.classList.toggle("active", b.dataset.go === view));
    if (view === "home") renderHome();
    else if (view === "daily") startDaily();
    else if (view === "quick") startRound("quick", shuffle(PROMPTS.map(p => p.idx)).slice(0, ROUND_LEN));
    else if (view === "all") renderAll(opts);
    else if (view === "help") renderHelp();
  }

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-go]");
    if (b) { e.preventDefault(); go(b.dataset.go); }
  });

  /* ---------- Home ---------- */

  function renderHome() {
    const key = todayKey();
    const daily = load(LS.daily, {})[key];
    const all = load(LS.all, {});
    const allDone = Object.keys(all).length;
    const allScore = Object.values(all).reduce((s, r) => s + r.pts, 0);
    const relaxed = load(LS.relaxed, false);

    $app.innerHTML = `
      <section class="hero">
        <h1>Name it. <span class="hl">Rarer</span> is better.</h1>
        <p class="lede">Computer science trivia where any correct answer counts, and less obvious ones score more. Say "Python" and you get 10 points. Say "Zig" and you get 100.</p>
      </section>

      <section class="modes">
        <button class="mode" data-go="daily">
          <span class="mode-kicker">Daily #${dailyNumber(key)}</span>
          <span class="mode-title">Daily round</span>
          <span class="mode-desc">${ROUND_LEN} prompts, the same for everyone today.</span>
          <span class="mode-meta">${daily ? `Played: ${daily.score} / ${ROUND_LEN * 100}` : "Not played yet"}</span>
        </button>
        <button class="mode" data-go="quick">
          <span class="mode-kicker">Unlimited</span>
          <span class="mode-title">Quick round</span>
          <span class="mode-desc">${ROUND_LEN} random prompts from the pool. Play again as often as you like.</span>
          <span class="mode-meta">${relaxed ? "No timer" : `${ROUND_TIME}s per prompt`}</span>
        </button>
        <button class="mode mode-wide" data-go="all">
          <span class="mode-kicker">${PROMPTS.length} prompts</span>
          <span class="mode-title">All at once</span>
          <span class="mode-desc">Every prompt on one page. No timer, answer in any order, and progress is saved.</span>
          <span class="mode-meta">${allDone ? `${allDone} / ${PROMPTS.length} answered · ${allScore} pts` : "Not started"}</span>
        </button>
      </section>

      <section class="settings">
        <label class="toggle">
          <input type="checkbox" id="relaxed" ${relaxed ? "checked" : ""}>
          <span>Relaxed mode: no timer in daily and quick rounds</span>
        </label>
      </section>

      ${tierTable()}
    `;
    document.getElementById("relaxed").addEventListener("change", e => {
      save(LS.relaxed, e.target.checked);
      renderHome();
    });
  }

  function tierTable() {
    return `
      <section class="tiers">
        <h2>Scoring</h2>
        <div class="tier-grid">
          ${TIERS.map(t => `
            <div class="tier-row">
              ${tierPill(t.id)}
              <span class="tier-share">${t.min >= 0 ? (t.id === "common" ? `${t.min}%+ of players` : `${t.min}% to ${TIERS[TIERS.indexOf(t) - 1].min}%`) : "under 0.8%"}</span>
              <span class="tier-pts">${t.pts} pts</span>
            </div>`).join("")}
          <div class="tier-row">${tierPill("miss")}<span class="tier-share">wrong, blank or out of time</span><span class="tier-pts">0 pts</span></div>
        </div>
      </section>`;
  }

  function renderHelp() {
    $app.innerHTML = `
      <section class="panel prose">
        <h1>How to play</h1>
        <p>Each prompt asks you to name something from computer science: a sorting algorithm, an HTTP status code, a Linux distribution. Type one answer and press Enter.</p>
        <p>Any correct answer counts. The score depends on how many other players would likely have said the same thing. Common answers are worth 10 points, and the most obscure correct answers are worth 100.</p>
        <p>Spelling is forgiving: case, spaces and punctuation are ignored, common aliases are accepted (<code>js</code>, <code>k8s</code>, <code>bst</code>), and small typos are fine for longer words.</p>
        <h2>Modes</h2>
        <ul>
          <li><b>Daily round</b>: ${ROUND_LEN} prompts picked by the date, so everyone gets the same set each day. One attempt per day.</li>
          <li><b>Quick round</b>: ${ROUND_LEN} random prompts, as many times as you want.</li>
          <li><b>All at once</b>: all ${PROMPTS.length} prompts on one page with no timer. Filter by category, answer in any order, and come back later. Progress stays in this browser.</li>
        </ul>
        <p>Daily and quick rounds give you ${ROUND_TIME} seconds per prompt. Turn on relaxed mode on the home page to remove the timer.</p>
        <h2>About rarity</h2>
        <p>This is a static site with no server, so rarity can't come from live player data. Each answer has a built-in estimate of how often players would give it. Valid answers that aren't marked as common are scored as the rarest tier.</p>
      </section>
      ${tierTable()}`;
  }

  /* ---------- Daily / Quick rounds ---------- */

  let round = null;

  function startDaily() {
    const key = todayKey();
    const done = load(LS.daily, {})[key];
    if (done) {
      round = { mode: "daily", key, ids: done.ids, results: done.results, i: done.ids.length };
      renderResults(true);
      return;
    }
    startRound("daily", dailyIds(key), key);
  }

  function startRound(mode, ids, key) {
    round = { mode, key, ids, results: [], i: 0 };
    renderPrompt();
  }

  function roundScore() { return round.results.reduce((s, r) => s + r.pts, 0); }

  function progressDots() {
    return `<div class="dots">${round.ids.map((_, i) => {
      const r = round.results[i];
      const cls = r ? `t-${r.tier}` : i === round.i ? "current" : "";
      return `<span class="dot ${cls}"></span>`;
    }).join("")}</div>`;
  }

  function renderPrompt() {
    const p = PROMPTS[round.ids[round.i]];
    const relaxed = load(LS.relaxed, false);
    $app.innerHTML = `
      <section class="round">
        <div class="round-head">
          <span class="muted">${round.mode === "daily" ? `Daily #${dailyNumber(round.key)}` : "Quick round"} · ${round.i + 1} / ${round.ids.length}</span>
          ${progressDots()}
          <span class="score">${roundScore()} pts</span>
        </div>
        <div class="card big">
          <span class="cat">${esc(p.cat)}</span>
          <h2 class="q">${esc(p.q)}</h2>
          ${relaxed ? "" : `<div class="timer"><div class="timer-fill" id="tfill"></div><span id="tleft">${ROUND_TIME}</span></div>`}
          <form id="answer-form" class="answer-row" autocomplete="off">
            <input id="answer" type="text" placeholder="Type one answer" maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Your answer">
            <button type="submit" class="btn primary">Lock in</button>
          </form>
          <div id="feedback"></div>
        </div>
      </section>`;
    const input = document.getElementById("answer");
    input.focus();
    document.getElementById("answer-form").addEventListener("submit", e => {
      e.preventDefault();
      submitRound(input.value, false);
    });

    if (!relaxed) {
      const end = Date.now() + ROUND_TIME * 1000;
      const fill = document.getElementById("tfill");
      const left = document.getElementById("tleft");
      timer = setInterval(() => {
        const ms = Math.max(0, end - Date.now());
        fill.style.width = `${(ms / (ROUND_TIME * 1000)) * 100}%`;
        fill.classList.toggle("low", ms < 6000);
        left.textContent = Math.ceil(ms / 1000);
        if (ms <= 0) { stopTimer(); submitRound(input.value, true); }
      }, 100);
    }
  }

  function submitRound(value, timedOut) {
    if (round.results.length > round.i) return;
    stopTimer();
    const p = PROMPTS[round.ids[round.i]];
    let r = judge(p, value);
    if (timedOut && !r.answer) r = { ...r, timeout: true };
    round.results.push(r);

    const form = document.getElementById("answer-form");
    form.querySelectorAll("input,button").forEach(el => (el.disabled = true));
    const t = r.answer ? TIER_BY_ID[r.tier] : (r.timeout ? TIMEOUT : MISS);
    const last = round.i === round.ids.length - 1;
    document.getElementById("feedback").innerHTML = `
      <div class="verdict t-${t.id}">
        <div class="verdict-main">
          ${tierPill(t.id === "miss" ? "miss" : t.id, t.name)}
          <span class="verdict-pts">+${r.pts}</span>
        </div>
        <div class="verdict-detail">
          ${r.answer
            ? `Accepted as <b>${esc(r.answer)}</b> · ${shareLabel(r)}`
            : value.trim() ? `"${esc(value.trim())}" isn't in the answer pool.` : "No answer given."}
        </div>
      </div>
      ${revealHtml(p, r.answer)}
      <button class="btn primary" id="next">${last ? "See results" : "Next prompt"}</button>`;
    document.querySelector(".round-head").outerHTML = `
      <div class="round-head">
        <span class="muted">${round.mode === "daily" ? `Daily #${dailyNumber(round.key)}` : "Quick round"} · ${round.i + 1} / ${round.ids.length}</span>
        ${progressDots()}
        <span class="score">${roundScore()} pts</span>
      </div>`;
    const next = document.getElementById("next");
    next.focus();
    next.addEventListener("click", () => {
      round.i++;
      if (round.i >= round.ids.length) finishRound();
      else renderPrompt();
    });
  }

  function finishRound() {
    if (round.mode === "daily") {
      const all = load(LS.daily, {});
      all[round.key] = { ids: round.ids, results: round.results, score: roundScore() };
      save(LS.daily, all);
    }
    renderResults(false);
  }

  function shareText() {
    const head = round.mode === "daily" ? `Rare Bytes · Daily #${dailyNumber(round.key)}` : "Rare Bytes · Quick round";
    const grid = round.results.map(r => (TIER_BY_ID[r.tier] || MISS).emoji).join("");
    return `${head}\n${grid}  ${roundScore()}/${round.ids.length * 100}`;
  }

  function renderResults(revisit) {
    const score = roundScore();
    const max = round.ids.length * 100;
    $app.innerHTML = `
      <section class="results">
        <div class="card big center">
          <span class="cat">${round.mode === "daily" ? `Daily #${dailyNumber(round.key)}${revisit ? " · already played today" : ""}` : "Quick round"}</span>
          <div class="final-score">${score}<span>/ ${max}</span></div>
          <div class="emoji-grid">${round.results.map(r => (TIER_BY_ID[r.tier] || MISS).emoji).join("")}</div>
          <div class="actions">
            <button class="btn" id="copy">Copy result</button>
            ${round.mode === "quick" ? `<button class="btn primary" data-go="quick">Play another</button>` : `<button class="btn primary" data-go="quick">Quick round</button>`}
            <button class="btn" data-go="all">All at once</button>
          </div>
        </div>
        <ol class="recap">
          ${round.ids.map((id, i) => {
            const p = PROMPTS[id], r = round.results[i];
            return `<li class="card">
              <div class="recap-top"><span class="cat">${esc(p.cat)}</span>${tierPill(r.tier)}<span class="recap-pts">+${r.pts}</span></div>
              <div class="recap-q">${esc(p.q)}</div>
              <div class="recap-a">${r.answer ? `<b>${esc(r.answer)}</b> <span class="muted">· ${shareLabel(r)}</span>` : `<span class="muted">${r.input && r.input.trim() ? `"${esc(r.input.trim())}" not accepted` : r.timeout ? "Time ran out" : "No answer"}</span>`}</div>
            </li>`;
          }).join("")}
        </ol>
      </section>`;
    document.getElementById("copy").addEventListener("click", async e => {
      const text = shareText();
      try { await navigator.clipboard.writeText(text); e.target.textContent = "Copied"; }
      catch { window.prompt("Copy your result:", text); }
    });
  }

  /* ---------- All at once ---------- */

  let allFilter = { cat: "", status: "", query: "" };

  function renderAll() {
    const cats = [...new Set(PROMPTS.map(p => p.cat))].sort();
    $app.innerHTML = `
      <section class="all">
        <div class="all-head">
          <div>
            <h1>All at once</h1>
            <p class="muted">${PROMPTS.length} prompts, no timer, one guess each. Answer in any order. Progress is saved in this browser.</p>
          </div>
          <div class="all-stats" id="all-stats"></div>
        </div>
        <div class="filters">
          <input type="search" id="f-query" placeholder="Search prompts" value="${esc(allFilter.query)}" aria-label="Search prompts">
          <select id="f-cat" aria-label="Category">
            <option value="">All categories</option>
            ${cats.map(c => `<option ${c === allFilter.cat ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
          <select id="f-status" aria-label="Status">
            <option value="">All prompts</option>
            <option value="open" ${allFilter.status === "open" ? "selected" : ""}>Unanswered</option>
            <option value="done" ${allFilter.status === "done" ? "selected" : ""}>Answered</option>
          </select>
          <button class="btn ghost" id="reset-all">Reset</button>
        </div>
        <div class="grid" id="grid"></div>
        <p class="muted center" id="empty" hidden>No prompts match these filters.</p>
      </section>`;

    document.getElementById("f-query").addEventListener("input", e => { allFilter.query = e.target.value; applyFilters(); });
    document.getElementById("f-cat").addEventListener("change", e => { allFilter.cat = e.target.value; applyFilters(); });
    document.getElementById("f-status").addEventListener("change", e => { allFilter.status = e.target.value; applyFilters(); });
    document.getElementById("reset-all").addEventListener("click", () => {
      if (confirm("Clear all your answers in this mode?")) { save(LS.all, {}); renderAll(); }
    });

    const grid = document.getElementById("grid");
    grid.innerHTML = PROMPTS.map((p, i) => `<article class="card qcard" id="q-${p.idx}" data-idx="${p.idx}"></article>`).join("");
    PROMPTS.forEach(p => renderCard(p));
    grid.addEventListener("submit", e => {
      const form = e.target.closest("form.qform");
      if (!form) return;
      e.preventDefault();
      const idx = Number(form.dataset.idx);
      answerCard(idx, form.querySelector("input").value, false);
    });
    grid.addEventListener("click", e => {
      const skip = e.target.closest("[data-skip]");
      if (skip) {
        const idx = Number(skip.dataset.skip);
        if (confirm("Reveal the answers? This prompt will score 0.")) answerCard(idx, "", true);
        return;
      }
      const more = e.target.closest("[data-more]");
      if (more) {
        const box = document.getElementById(`more-${more.dataset.more}`);
        const open = box.hidden;
        box.hidden = !open;
        if (open) box.innerHTML = revealHtml(PROMPTS[Number(more.dataset.more)], (load(LS.all, {})[PROMPTS[Number(more.dataset.more)].id] || {}).answer);
        more.textContent = open ? "Hide answers" : "Show answers";
      }
    });
    applyFilters();
    updateAllStats();
  }

  function renderCard(p, focusNext) {
    const el = document.getElementById(`q-${p.idx}`);
    const r = load(LS.all, {})[p.id];
    el.classList.toggle("done", !!r);
    el.className = `card qcard ${r ? `done t-${r.tier}` : ""}`;
    const num = `<span class="qnum">${String(p.idx + 1).padStart(2, "0")}</span>`;
    if (!r) {
      el.innerHTML = `
        <div class="qcard-top">${num}<span class="cat">${esc(p.cat)}</span></div>
        <h3 class="q">${esc(p.q)}</h3>
        <form class="qform answer-row" data-idx="${p.idx}" autocomplete="off">
          <input type="text" placeholder="Your answer" maxlength="80" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Answer for: ${esc(p.q)}">
          <button type="submit" class="btn primary small">Go</button>
        </form>
        <button class="linkbtn" data-skip="${p.idx}">Give up and reveal</button>`;
    } else {
      const t = r.answer ? TIER_BY_ID[r.tier] : (r.skipped ? SKIPPED : MISS);
      el.innerHTML = `
        <div class="qcard-top">${num}<span class="cat">${esc(p.cat)}</span>${tierPill(t.id, t.name)}<span class="recap-pts">+${r.pts}</span></div>
        <h3 class="q">${esc(p.q)}</h3>
        <div class="recap-a">${r.answer
          ? `<b>${esc(r.answer)}</b> <span class="muted">· ${shareLabel(r)}</span>`
          : r.skipped ? `<span class="muted">Revealed without answering</span>` : `<span class="muted">"${esc(r.input)}" not accepted</span>`}</div>
        <button class="linkbtn" data-more="${p.idx}">${r.skipped ? "Hide answers" : "Show answers"}</button>
        <div id="more-${p.idx}" ${r.skipped ? "" : "hidden"}>${r.skipped ? revealHtml(p, null) : ""}</div>`;
    }
  }

  function answerCard(idx, value, skipped) {
    const p = PROMPTS[idx];
    const all = load(LS.all, {});
    if (all[p.id]) return;
    if (!skipped && !value.trim()) return;
    const r = skipped ? { input: "", answer: null, tier: "miss", pts: 0, skipped: true } : judge(p, value);
    all[p.id] = r;
    save(LS.all, all);
    document.querySelectorAll(".qcard.flash").forEach(c => c.classList.remove("flash"));
    renderCard(p);
    const el = document.getElementById(`q-${p.idx}`);
    el.classList.add("flash");
    updateAllStats();
    applyFilters(true);
    if (!skipped) {
      // Move focus to the next unanswered visible card.
      const cards = [...document.querySelectorAll(".qcard:not(.done):not([hidden])")];
      const next = cards.find(c => Number(c.dataset.idx) > idx) || cards[0];
      if (next) next.querySelector("input").focus({ preventScroll: false });
    }
  }

  function applyFilters(keepJustAnswered) {
    const all = load(LS.all, {});
    const q = allFilter.query.trim().toLowerCase();
    let shown = 0;
    PROMPTS.forEach(p => {
      const el = document.getElementById(`q-${p.idx}`);
      const done = !!all[p.id];
      let ok = (!allFilter.cat || p.cat === allFilter.cat)
        && (!q || p.q.toLowerCase().includes(q) || p.cat.toLowerCase().includes(q));
      if (allFilter.status === "open" && done && !(keepJustAnswered && el.classList.contains("flash"))) ok = false;
      if (allFilter.status === "done" && !done) ok = false;
      el.hidden = !ok;
      if (ok) shown++;
    });
    document.getElementById("empty").hidden = shown > 0;
  }

  function updateAllStats() {
    const all = load(LS.all, {});
    const rs = Object.values(all);
    const score = rs.reduce((s, r) => s + r.pts, 0);
    const counts = {};
    rs.forEach(r => { counts[r.tier] = (counts[r.tier] || 0) + 1; });
    const pct = Math.round((rs.length / PROMPTS.length) * 100);
    document.getElementById("all-stats").innerHTML = `
      <div class="stat"><span class="stat-num">${score}</span><span class="stat-label">of ${PROMPTS.length * 100} pts</span></div>
      <div class="stat"><span class="stat-num">${rs.length}</span><span class="stat-label">of ${PROMPTS.length} answered</span></div>
      <div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div>
      <div class="tally">${[...TIERS].reverse().map(t => `<span title="${t.name}">${t.emoji} ${counts[t.id] || 0}</span>`).join("")}<span title="Missed">${MISS.emoji} ${counts.miss || 0}</span></div>`;
  }

  /* ---------- Boot ---------- */

  window.RareBytes = { PROMPTS, matchAnswer, normalize, judge }; // handy for debugging in the console
  const start = (location.hash || "").replace("#", "");
  go(["daily", "quick", "all", "help"].includes(start) ? start : "home");
})();
