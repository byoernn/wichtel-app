# Wichtel-App (Cloudflare)

Eine Wichtel-App für Wunschzettel. Für die Teilnahme braucht man kein Konto:

- **Ersteller** startet eine Runde und legt fest, wie viele Zettel jede Person höchstens schreiben darf. Er bekommt einen **geheimen Admin-Link** und einen **Teilnahme-Link** zum Weitergeben.
- **Teilnehmende** öffnen den Teilnahme-Link, geben ihren Namen ein und schreiben ihre Zettel. Dabei bekommen sie einen **persönlichen Link**, über den sie später ihre Zuteilung sehen.
- **Doppelte Namen** sind gesperrt. Groß- und Kleinschreibung sowie Leerzeichen zählen dabei nicht, „anna  müller“ gilt also als „Anna Müller“. So kann sich niemand unter einem schon vergebenen Namen eintragen.
- **Vorab eintragen (optional):** In der Verwaltung kann der Ersteller Namen selbst eintragen und bekommt für jede Person einen persönlichen Link zum Weiterschicken. Der Name ist damit reserviert. Der gemeinsame Teilnahme-Link funktioniert trotzdem weiter.
- **Verwaltung** zeigt nur die Namen, die Zahl der Zettel und ob jemand eingereicht hat. Inhalte liefert der Server dort gar nicht aus.
- **Verteilung:** Niemand bekommt einen eigenen Zettel. Alle bekommen etwa gleich viele Zettel. Zettel derselben Person landen möglichst bei verschiedenen Wichteln, und gegenseitige Paare werden vermieden. Der Code dazu steht in `src/distribute.js`.

Läuft kostenlos auf Cloudflare Workers mit einer D1-Datenbank (SQLite).

## Aufbau

```
public/          Seite: index.html, style.css, app.js
src/worker.js    API (/api/...) und Auslieferung der Seite
src/distribute.js  Verteilungsalgorithmus
schema.sql       Datenbanktabellen
test/            Tests für den Algorithmus (npm test)
wrangler.toml    Cloudflare-Konfiguration
```

---

## Einrichtung, Variante A: im Browser über GitHub (empfohlen)

Dafür musst du nichts auf deinem Rechner installieren und keine Datenbank von Hand anlegen:

- `wrangler deploy` legt die D1-Datenbank `wichtel` beim ersten Deploy automatisch an.
- Der Worker erzeugt die Tabellen beim ersten Aufruf selbst.

1. **Konto:** Melde dich bei https://dash.cloudflare.com an, zum Beispiel über „Sign in with GitHub“. Die Frage nach einer Domain („Add a site“) kannst du überspringen.
2. **Worker anlegen:** Wähle links **Compute (Workers) → Workers & Pages** und klicke auf **Create**.
3. **Repo importieren:** Wähle **Import a repository** und verbinde GitHub. Erlaube Cloudflare den Zugriff auf dieses Repo, dann wähle es aus.
4. **Einstellungen:**
   - Project name: `wichtel-app`, muss zu `name` in `wrangler.toml` passen
   - Build command: leer lassen
   - Deploy command: `npx wrangler deploy`
   - Root directory: `/`
5. **Deploy:** Klicke auf **Deploy**. Nach etwa einer Minute erscheint die Adresse `https://wichtel-app.<dein-name>.workers.dev`.

Jede Änderung, die du ins Repo pushst, wird danach automatisch neu ausgerollt.

**Falls der Deploy mit einem Fehler zur Datenbank abbricht:** Lege die Datenbank von Hand an.
1. Wähle **Storage & Databases → D1 SQL Database → Create**, Name `wichtel`.
2. Trage die angezeigte Database ID in `wrangler.toml` unter `[[d1_databases]]` als `database_id = "..."` ein.
3. Pushe die Änderung.

---

## Einrichtung, Variante B: über die Kommandozeile

Voraussetzung ist Node.js 20 oder neuer.

```bash
npm install
npx wrangler login              # öffnet den Browser für die Cloudflare-Anmeldung
npm run deploy                  # legt beim ersten Mal die Datenbank an, rollt die App aus und zeigt die Adresse
```

Lokal ausprobieren:

```bash
npm run dev                     # http://localhost:8787
npm test                        # testet den Verteilungsalgorithmus
```

---

## Optional: Nur du darfst Runden anlegen

Sonst kann jeder, der die Adresse kennt, eine neue Runde starten. Mit einem Erstell-Code verhinderst du das:

- **Im Dashboard:** Wähle Worker **wichtel → Settings → Variables and Secrets → Add**. Typ **Secret**, Name `CREATE_KEY`, als Wert ein Code deiner Wahl.
- **Per Kommandozeile:** `npx wrangler secret put CREATE_KEY`

Die Startseite zeigt danach ein Feld „Erstell-Code“. Zum Mitmachen braucht niemand diesen Code.

## Gut zu wissen

- **Links sind Schlüssel.** Wer einen persönlichen Link oder den Admin-Link hat, hat Zugriff. Die Codes stehen hinter dem `#` und landen deshalb nicht in Server-Logs. In der Datenbank liegen nur ihre Hashes.
- **Link verloren?** In der Verwaltung gibt es pro Person den Button **Neuer Link**. Der alte Link wird dabei ungültig. Gib den neuen direkt weiter und öffne ihn nicht selbst, sonst siehst du die Zettel dieser Person.
- **Was der Betreiber sehen kann:** Wer Zugriff auf das Cloudflare-Konto hat, kann die Datenbank direkt lesen. Die App selbst zeigt dem Admin keine Inhalte.
- **Gratis-Grenzen:** Workers erlauben 100.000 Anfragen pro Tag, D1 5 GB und 5 Mio. Lesezugriffe pro Tag. Für Wichtelrunden ist das mehr als genug.

## Lizenz

© 2026 byoernn. Der Code und die eigenen Inhalte stehen unter der [GNU General Public License 3.0](LICENSE).
