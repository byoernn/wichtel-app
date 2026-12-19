// Wichtel-App – Oberfläche
// Ansichten (im Teil nach "#"):
//   #/                      Start: Runde anlegen, eigene Runden
//   #/r/<runde>             Beitreten (Link für alle)
//   #/p/<runde>/<code>      Persönliche Ansicht (Zettel schreiben, Zuteilung sehen)
//   #/a/<runde>/<code>      Verwaltung (nur Status, keine Inhalte)

const app = document.getElementById("app");
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const origin = location.origin + location.pathname;
const link = (h) => `${origin}#/${h}`;
const fmt = (t) => (t ? new Date(t).toLocaleString("de-DE", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : "");

// ---------- Speicher im Browser (nur Komfort: welche Runden kenne ich) ----------
const STORE = "wichtel:v1";
function load() {
  try { return JSON.parse(localStorage.getItem(STORE)) || { rounds: {} }; } catch { return { rounds: {} }; }
}
function remember(rid, patch) {
  const s = load();
  s.rounds[rid] = { ...(s.rounds[rid] || {}), ...patch, at: Date.now() };
  try { localStorage.setItem(STORE, JSON.stringify(s)); } catch {}
}

// ---------- API ----------
async function api(path, { method = "GET", token, data } = {}) {
  const res = await fetch("/api/" + path, {
    method,
    headers: { ...(data ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  let out = {};
  try { out = await res.json(); } catch {}
  if (!res.ok) { const e = new Error(out.error || "Das hat nicht geklappt"); e.status = res.status; throw e; }
  return out;
}

function header(t, s) { $("h1").textContent = t; $("sub").textContent = s; document.title = t === "Wichteln mit Wunschzetteln" ? "Wichtel-App" : t + " · Wichtel-App"; }
function msg(id, text, bad) { const e = $(id); if (e) { e.textContent = text; e.className = "msg" + (bad ? " bad" : ""); } }
function errorCard(title, text) { app.innerHTML = `<div class="card"><h2>${esc(title)}</h2><p class="mute">${esc(text)}</p><a href="#/">Zur Startseite</a></div>`; }
async function copy(text, btn) {
  try { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = "Kopiert"; setTimeout(() => (btn.textContent = t), 1500); }
  catch { btn.textContent = "Bitte markieren und kopieren"; }
}
function linkField(id, label, value, cls = "ghost") {
  return `<div class="field"><label for="${id}">${label}</label><div class="row"><input id="${id}" readonly value="${esc(value)}"><button class="${cls}" data-copy="${id}">Kopieren</button></div></div>`;
}
app.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-copy]");
  if (b) copy($(b.dataset.copy).value, b);
});

let poll = null;
const stopPoll = () => { clearInterval(poll); poll = null; };

// ---------- Start ----------
async function home() {
  header("Wichteln mit Wunschzetteln", "Runde starten, Link teilen, Zettel sammeln, fair verteilen.");
  const known = Object.entries(load().rounds).sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  app.innerHTML = `
  <div class="grid2">
    <form class="card" id="create">
      <h2>Neue Runde starten</h2>
      <div class="field"><label for="title">Name der Runde</label><input id="title" maxlength="80" placeholder="z. B. Familienwichteln 2026" required></div>
      <div class="field"><label for="max">Wunschzettel pro Person (höchstens)</label><input id="max" type="number" min="1" max="10" value="3" inputmode="numeric" required></div>
      <div class="field" id="keyf" hidden><label for="ckey">Erstell-Code</label><input id="ckey" autocomplete="off"></div>
      <button type="submit">Runde starten</button>
      <div class="msg" id="cmsg"></div>
    </form>
    <div class="card">
      <h2>So läuft es</h2>
      <ol style="margin:0;padding-inline-start:20px;display:grid;gap:8px">
        <li>Du startest eine Runde und bekommst einen geheimen Admin-Link und einen Link zum Mitmachen.</li>
        <li>Alle öffnen den Teilnahme-Link, tragen ihren Namen ein und reichen ihre Wunschzettel ein. Ein Konto braucht niemand.</li>
        <li>In der Verwaltung siehst du nur, wer eingereicht hat, nicht was draufsteht.</li>
        <li>Du startest die Verteilung. Jede Person sieht über ihren persönlichen Link, welche Zettel sie erfüllen darf, nie die eigenen.</li>
      </ol>
    </div>
  </div>
  <div class="card"><h2>Deine Runden auf diesem Gerät</h2>
    <ul class="rounds">${known.length ? known.map(([rid, r]) => `<li><strong>${esc(r.title || "Runde")}</strong><span class="row">${r.admin ? `<a href="#/a/${esc(rid)}/${esc(r.admin)}">Verwaltung</a>` : ""}${r.me ? `<a href="#/p/${esc(rid)}/${esc(r.me)}">Meine Zettel</a>` : ""}</span></li>`).join("") : '<li class="mute">Noch keine. Runden, die du startest oder bei denen du mitmachst, erscheinen hier.</li>'}</ul>
  </div>`;
  api("config").then((c) => { if (c.createKeyRequired) $("keyf").hidden = false; }).catch(() => {});
  $("create").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true; msg("cmsg", "Wird angelegt …");
    try {
      const title = $("title").value.trim();
      const r = await api("rounds", { method: "POST", data: { title, max: $("max").value, createKey: $("ckey").value } });
      remember(r.roundId, { title, admin: r.adminToken });
      location.hash = `#/a/${r.roundId}/${r.adminToken}`;
    } catch (err) { btn.disabled = false; msg("cmsg", err.message, true); }
  });
}

// ---------- Beitreten ----------
async function join(rid) {
  const mine = load().rounds[rid];
  if (mine?.me) { location.replace(`#/p/${rid}/${mine.me}`); return; }
  let round;
  try { round = await api("rounds/" + rid); } catch (e) { return errorCard("Runde nicht gefunden", "Prüfe den Link, den du bekommen hast."); }
  header(round.title, "Mitmachen beim Wichteln");
  if (round.status !== "open") return errorCard("Die Zettel sind schon verteilt", "Bei dieser Runde kann niemand mehr einsteigen. Frag die Person, die sie gestartet hat.");
  app.innerHTML = `<form class="card" id="jf" style="max-width:560px">
    <h2>Mitmachen bei „${esc(round.title)}“</h2>
    <p class="mute">Trag deinen Namen ein. Danach kannst du bis zu ${round.max} Wunschzettel schreiben.</p>
    <div class="field"><label for="name">Dein Name</label><input id="name" maxlength="60" autocomplete="name" required></div>
    <button type="submit">Dabei sein</button><div class="msg" id="jmsg"></div></form>`;
  $("jf").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button"); btn.disabled = true;
    try {
      const r = await api(`rounds/${rid}/join`, { method: "POST", data: { name: $("name").value } });
      remember(rid, { title: round.title, me: r.token });
      sessionStorage.setItem("wichtel:new", "1");
      location.hash = `#/p/${rid}/${r.token}`;
    } catch (err) { btn.disabled = false; msg("jmsg", err.message, true); }
  });
}

// ---------- Persönliche Ansicht ----------
async function person(rid, token) {
  let d;
  try { d = await api(`rounds/${rid}/me`, { token }); }
  catch (e) { return errorCard(e.status === 404 ? "Runde nicht gefunden" : "Link ungültig", e.status === 404 ? "Prüfe den Link." : "Dieser persönliche Link stimmt nicht (mehr). Die Person, die die Runde gestartet hat, kann dir einen neuen erzeugen."); }
  remember(rid, { title: d.round.title, me: token });
  const fresh = sessionStorage.getItem("wichtel:new") || d.me.firstVisit; sessionStorage.removeItem("wichtel:new");
  const myLink = link(`p/${rid}/${token}`);
  const saveBox = `<div class="card ${fresh ? "" : ""}" ${fresh ? 'style="border:2px solid var(--gold)"' : ""}>
    <h3 style="margin-bottom:8px">${fresh ? "Wichtig: Speichere deinen persönlichen Link" : "Dein persönlicher Link"}</h3>
    <p class="small mute" style="margin-top:0">Nur mit diesem Link kommst du an deine Zettel und später an deine Zuteilung, auch auf einem anderen Gerät. Gib ihn nicht weiter.</p>
    ${linkField("ml", "Persönlicher Link", myLink, fresh ? "gold" : "ghost")}</div>`;

  if (d.round.status === "done") {
    header(d.round.title, "Die Zettel sind verteilt.");
    app.innerHTML = `<div class="card">
      <div class="row between"><h2 style="margin:0">Deine Zettel zum Erfüllen</h2><span class="chip done">Verteilt</span></div>
      <p class="mute" style="margin:6px 0 16px">Hallo <strong id="nm"></strong>, diese Wünsche wurden dir zugeteilt. Behalte sie für dich.</p>
      <div class="slips" id="got"></div></div>
      <div class="card"><h3 style="margin-bottom:12px">Deine eigenen Wünsche</h3><div class="slips" id="own"></div></div>${saveBox}`;
    $("nm").textContent = d.me.name;
    const got = $("got");
    if (!d.assigned.length) got.innerHTML = '<p class="mute">Dir wurde kein Zettel zugeteilt. Wahrscheinlich hattest du vor der Verteilung noch nicht eingereicht.</p>';
    for (const a of d.assigned) {
      const el = document.createElement("div"); el.className = "slip";
      el.innerHTML = '<div class="from"></div><p></p>';
      el.children[0].textContent = "Wunsch von " + (a.from || "jemandem, der nicht mehr dabei ist");
      el.children[1].textContent = a.text;
      got.append(el);
    }
    const own = $("own");
    if (!d.slips.length) own.innerHTML = '<p class="mute">Du hast keine Zettel eingereicht.</p>';
    for (const t of d.slips) { const el = document.createElement("div"); el.className = "slip"; el.innerHTML = "<p></p>"; el.firstChild.textContent = t; own.append(el); }
    return;
  }

  header(d.round.title, "Wunschzettel schreiben");
  const max = d.round.max;
  app.innerHTML = `${fresh ? saveBox : ""}<div class="card">
    <div class="row between"><h2 style="margin:0">Deine Wunschzettel</h2><span id="pst"></span></div>
    <p class="mute" style="margin:6px 0 16px">Du bist als <strong id="nm"></strong> dabei · <a href="#" id="chn">Namen ändern</a>. Schreib bis zu ${max} Wünsche, einen pro Zettel. Leere Zettel zählen nicht. Bis zur Verteilung kannst du alles ändern.</p>
    <form id="nf" hidden class="row" style="margin-bottom:16px"><input id="nn" maxlength="60" aria-label="Neuer Name"><button>Speichern</button><button type="button" class="ghost" id="nc">Abbrechen</button></form>
    <div class="slips">${Array.from({ length: max }, (_, i) => `<div class="slip"><label for="sl${i}" class="from">Zettel ${i + 1}</label><textarea id="sl${i}" maxlength="600" placeholder="${i ? "Optional" : "z. B. ein gutes Buch über Gärten, ca. 20 €"}"></textarea></div>`).join("")}</div>
    <div class="row" style="margin-top:16px"><button id="sv"></button></div><div class="msg" id="emsg"></div>
    <p class="small mute">Wer die Runde verwaltet, sieht nur, ob und wie viele Zettel du eingereicht hast. Den Inhalt bekommt nur die Person, der dein Zettel zugeteilt wird.</p>
  </div>${fresh ? "" : saveBox}`;
  $("nm").textContent = d.me.name;
  d.slips.forEach((t, i) => { if ($("sl" + i)) $("sl" + i).value = t; });
  const paint = (submitted, n) => {
    $("pst").innerHTML = submitted ? `<span class="chip ok">${n} eingereicht</span>` : '<span class="chip wait">noch nicht eingereicht</span>';
    $("sv").textContent = submitted ? "Änderungen speichern" : "Zettel einreichen";
  };
  paint(d.me.submitted, d.slips.length);
  $("chn").onclick = (e) => { e.preventDefault(); $("nf").hidden = false; $("nn").value = $("nm").textContent; $("nn").focus(); };
  $("nc").onclick = () => ($("nf").hidden = true);
  $("nf").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { const r = await api(`rounds/${rid}/me`, { method: "PATCH", token, data: { name: $("nn").value } }); $("nm").textContent = r.name; $("nf").hidden = true; msg("emsg", ""); }
    catch (err) { msg("emsg", err.message, true); }
  });
  $("sv").onclick = async () => {
    const b = $("sv"); b.disabled = true; msg("emsg", "Wird gespeichert …");
    const slips = Array.from({ length: max }, (_, i) => $("sl" + i).value);
    if (!slips.some((s) => s.trim())) { msg("emsg", "Schreib mindestens einen Wunsch.", true); b.disabled = false; return; }
    try {
      const r = await api(`rounds/${rid}/me/slips`, { method: "PUT", token, data: { slips } });
      paint(true, r.count);
      msg("emsg", `${r.count} Zettel eingereicht. Komm nach der Verteilung über deinen persönlichen Link wieder.`);
    } catch (err) {
      msg("emsg", err.message, true);
      if (err.status === 409) setTimeout(route, 1500);
    }
    b.disabled = false;
  };
}

// ---------- Verwaltung ----------
async function admin(rid, token) {
  let first = true;
  async function refresh() {
    let d;
    try { d = await api(`rounds/${rid}/admin`, { token }); }
    catch (e) { if (first) errorCard(e.status === 404 ? "Runde nicht gefunden" : "Kein Zugriff", e.status === 404 ? "Prüfe den Link." : "Dieser Admin-Link stimmt nicht."); stopPoll(); return; }
    remember(rid, { title: d.round.title, admin: token });
    if (first) { build(); first = false; }
    draw(d);
  }
  function build() {
    app.innerHTML = `
    <div class="card">
      <div class="row between"><h2 style="margin:0">Verwaltung</h2><span id="st"></span></div>
      <p class="mute small" style="margin:6px 0 16px">Diese Seite öffnet nur, wer den Admin-Link hat. Inhalte der Zettel werden hier nie angezeigt, der Server schickt sie gar nicht erst.</p>
      ${linkField("lp", "Link für Teilnehmende (weitergeben)", link("r/" + rid), "gold")}
      ${linkField("la", "Dein Admin-Link (geheim halten und gut aufheben)", link(`a/${rid}/${token}`))}
      <p class="small mute" style="margin:0">Willst du selbst mitwichteln? Öffne den Teilnahme-Link wie alle anderen.</p>
    </div>
    <div class="card">
      <div class="stats" id="stats"></div>
      <div class="row between"><h2>Teilnehmende</h2><button class="ghost small" id="rf">Aktualisieren</button></div>
      <div class="scroll"><table><thead><tr><th>Name</th><th>Zettel</th><th>Status</th><th></th></tr></thead><tbody id="tb"></tbody></table></div>
      <div id="relink"></div>
      <details id="pre" style="margin-top:18px">
        <summary style="cursor:pointer;font-weight:600;min-height:44px;display:flex;align-items:center">Personen vorab eintragen (optional)</summary>
        <p class="small mute" style="margin-top:4px">Trag einen Namen ein und schick der Person ihren persönlichen Link direkt. Damit ist der Name für sie reserviert. Der gemeinsame Teilnahme-Link funktioniert weiterhin. Öffne die persönlichen Links nicht selbst.</p>
        <form id="pf" class="row"><input id="pn" maxlength="60" placeholder="Name" aria-label="Name der Person"><button>Eintragen</button></form>
        <div class="msg" id="pmsg"></div>
        <div id="plinks" style="display:grid;gap:4px"></div>
      </details>
    </div>
    <div class="grid2">
      <div class="card" id="dcard"></div>
      <form class="card" id="setf"><h2>Einstellungen</h2>
        <div class="field"><label for="mx">Wunschzettel pro Person (höchstens)</label><input id="mx" type="number" min="1" max="10" inputmode="numeric"></div>
        <button id="mxb">Speichern</button><div class="msg" id="smsg"></div>
      </form>
    </div>`;
    $("rf").onclick = refresh;
    $("pf").addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector("button"); btn.disabled = true;
      try {
        const r = await api(`rounds/${rid}/admin/people`, { method: "POST", token, data: { name: $("pn").value } });
        const box = document.createElement("div");
        const id = "pl" + r.personId;
        box.innerHTML = linkField(id, "Persönlicher Link für " + esc(r.name), link(`p/${rid}/${r.token}`), "gold");
        $("plinks").prepend(box);
        $("pn").value = ""; msg("pmsg", ""); refresh();
      } catch (err) { msg("pmsg", err.message, true); }
      btn.disabled = false; $("pn").focus();
    });
    $("setf").addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await api(`rounds/${rid}/admin`, { method: "PATCH", token, data: { max: $("mx").value } }); msg("smsg", "Gespeichert."); refresh(); }
      catch (err) { msg("smsg", err.message, true); }
    });
    $("tb").addEventListener("click", async (e) => {
      const b = e.target.closest("button[data-act]"); if (!b) return;
      const pid = b.dataset.pid;
      if (b.dataset.act === "del") {
        if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Wirklich?"; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ""; b.textContent = "Entfernen"; } }, 3000); return; }
        b.disabled = true;
        try { await api(`rounds/${rid}/admin/people/${pid}`, { method: "DELETE", token }); refresh(); } catch (err) { b.disabled = false; alertBox(err.message); }
      } else if (b.dataset.act === "link") {
        const name = b.dataset.name;
        $("relink").innerHTML = `<div class="confirm"><p style="margin-top:0">Neuen persönlichen Link für <strong id="rn"></strong> erzeugen? Der alte Link funktioniert danach nicht mehr. Gib den neuen direkt weiter und öffne ihn nicht selbst, sonst siehst du die Zettel dieser Person.</p><div class="row"><button id="ry">Neuen Link erzeugen</button><button class="ghost" id="rn2">Abbrechen</button></div></div>`;
        $("rn").textContent = name;
        $("rn2").onclick = () => ($("relink").innerHTML = "");
        $("ry").onclick = async () => {
          try {
            const r = await api(`rounds/${rid}/admin/people/${pid}/relink`, { method: "POST", token });
            $("relink").innerHTML = `<div class="confirm">${linkField("nl", "Neuer Link für " + esc(name), link(`p/${rid}/${r.token}`), "gold")}<button class="ghost small" id="rx">Fertig</button></div>`;
            $("rx").onclick = () => ($("relink").innerHTML = "");
          } catch (err) { alertBox(err.message); }
        };
      }
    });
  }
  function alertBox(t) { $("relink").innerHTML = `<p class="msg bad"></p>`; $("relink").firstChild.textContent = t; }
  function draw(d) {
    const { round, people } = d;
    header(round.title, "Verwaltung der Runde");
    const done = round.status === "done";
    $("st").innerHTML = done ? '<span class="chip done">Verteilt</span>' : '<span class="chip">Offen</span>';
    if (document.activeElement !== $("mx")) $("mx").value = round.max;
    $("mx").disabled = $("mxb").disabled = done;
    const sub = people.filter((p) => p.submitted);
    const total = sub.reduce((n, p) => n + p.slipCount, 0);
    $("stats").innerHTML = `<div><div class="big">${people.length}</div><div class="mute small">angemeldet</div></div><div><div class="big">${sub.length}</div><div class="mute small">haben eingereicht</div></div><div><div class="big">${total}</div><div class="mute small">Zettel insgesamt</div></div>`;
    $("tb").innerHTML = people.length ? people.map((p) => {
      const st = done ? (p.receives ? `<span class="chip done">erhält ${p.receives}</span>` : '<span class="chip">nicht dabei</span>') : p.submitted ? '<span class="chip ok">eingereicht</span>' : p.invited && !p.opened ? '<span class="chip">eingeladen</span>' : '<span class="chip wait">noch offen</span>';
      return `<tr><td>${esc(p.name)}</td><td>${p.submitted ? p.slipCount : "–"}</td><td>${st}</td><td><div class="row" style="justify-content:flex-end">
        <button class="ghost small" data-act="link" data-pid="${esc(p.id)}" data-name="${esc(p.name)}">Neuer Link</button>
        ${done ? "" : `<button class="ghost small" data-act="del" data-pid="${esc(p.id)}">Entfernen</button>`}</div></td></tr>`;
    }).join("") : '<tr><td colspan="4" class="mute">Noch niemand angemeldet. Teile den Link für Teilnehmende.</td></tr>';

    const dc = $("dcard");
    if (done) {
      const n = people.filter((p) => p.receives).length;
      dc.innerHTML = `<h2>Verteilung erledigt</h2><p>Gestartet am ${esc(fmt(round.distributedAt))}. Die Zettel sind an ${n} Personen verteilt. Alle sehen ihre Zuteilung über ihren persönlichen Link.</p>
        <button class="ghost" id="reset">Verteilung zurücksetzen</button><div id="rconf"></div><div class="msg" id="dmsg"></div>`;
      $("reset").onclick = () => {
        $("rconf").innerHTML = `<div class="confirm"><p style="margin-top:0">Zurücksetzen löscht die Zuteilung. Teilnehmende können ihre Zettel wieder bearbeiten, und eine neue Verteilung fällt anders aus.</p><div class="row"><button id="ry2">Ja, zurücksetzen</button><button class="ghost" id="rn3">Abbrechen</button></div></div>`;
        $("rn3").onclick = () => ($("rconf").innerHTML = "");
        $("ry2").onclick = async () => { try { await api(`rounds/${rid}/admin/reset`, { method: "POST", token }); refresh(); } catch (err) { msg("dmsg", err.message, true); } };
      };
    } else {
      const open = people.length - sub.length;
      dc.innerHTML = `<h2>Verteilung starten</h2>
        <p>Jeder eingereichte Zettel geht an genau eine andere Person. Niemand bekommt eigene Zettel, alle bekommen etwa gleich viele, und Zettel derselben Person landen möglichst bei verschiedenen Wichteln.</p>
        ${open ? `<p class="note small">${open} ${open === 1 ? "Person hat" : "Personen haben"} noch nicht eingereicht und ${open === 1 ? "wird" : "werden"} nicht berücksichtigt.</p>` : ""}
        <button class="gold" id="go" ${sub.length < 2 ? "disabled" : ""}>Verteilung starten</button>
        ${sub.length < 2 ? '<p class="small mute">Es müssen mindestens zwei Personen eingereicht haben.</p>' : ""}
        <div id="gconf"></div><div class="msg" id="dmsg"></div>`;
      $("go").onclick = () => {
        $("gconf").innerHTML = `<div class="confirm"><p style="margin-top:0">${sub.length} Personen mit ${total} Zetteln werden verteilt. Danach lassen sich die Zettel nicht mehr bearbeiten.</p><div class="row"><button id="gy">Jetzt verteilen</button><button class="ghost" id="gn">Abbrechen</button></div></div>`;
        $("gn").onclick = () => ($("gconf").innerHTML = "");
        $("gy").onclick = async () => {
          $("gy").disabled = true; msg("dmsg", "Verteilung läuft …");
          try { await api(`rounds/${rid}/admin/distribute`, { method: "POST", token }); refresh(); }
          catch (err) { msg("dmsg", err.message, true); if ($("gy")) $("gy").disabled = false; }
        };
      };
    }
  }
  await refresh();
  poll = setInterval(() => { if (!document.hidden && document.activeElement !== $("pn") && !$("gconf")?.innerHTML && !$("rconf")?.innerHTML && !$("relink")?.innerHTML) refresh(); }, 15000);
}

// ---------- Router ----------
function route() {
  stopPoll();
  const [, view, rid, token] = location.hash.split("/");
  window.scrollTo(0, 0);
  if (view === "a" && rid && token) admin(rid, token);
  else if (view === "p" && rid && token) person(rid, token);
  else if (view === "r" && rid) join(rid);
  else home();
}
addEventListener("hashchange", route);
route();
