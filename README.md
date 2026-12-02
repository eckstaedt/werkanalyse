# Werkanalyse – Partitur live präsentieren

Kleines Web-Tool, um ein Chorwerk („41. Ich sah einen neuen Himmel“, Julian Dahlöf) vor Publikum zu zeigen.
Markierungen in verschiedenen Farben lassen sich einzeln, pro Farbe oder pro Abschnitt ein- und ausblenden.
Die Redner-Ansicht steuert, was das Publikum sieht.

| Adresse        | Wofür                                                                      |
|----------------|----------------------------------------------------------------------------|
| `/`            | **Publikum** (Beamer). Klick oder `F` schaltet Vollbild ein.                |
| `/presenter`   | **Redner**: Editor, Live-Vorschau, Liste zum Ein- und Ausblenden. Passwortgeschützt. |

## Aufbau der Markierungen

```
Abschnitt (z. B. „3 · Partitur kennenlernen“)    👁 alles im Abschnitt
 └─ Kategorie = eine Farbe (z. B. „Atempausen“)   👁 die ganze Farbe
     └─ Punkt (z. B. „T. 28–32“)                  👁 nur dieser Punkt
         └─ Formen: Rechtecke, Ellipsen, Kreise um einzelne Töne, Freihand
```

Schon vorbereitet (alles zuerst ausgeblendet):

1. **Ersteindruck**: Titel, Komponist, Liedtext, Tonart (C-Dur 4/4 Andante, Wechsel nach F-Dur T. 39)
2. **Geistliche Botschaft**: Offenbarung 21,1–4 als Textkarte (Luther 1912, Text im Punkt änderbar)
3. **Partitur kennenlernen**: Stimmen singen (Tenor 16–20, Sopran 44–47, Alt 54–57, Bass 58–65; jede Stimme hat eine eigene Farbe),
   Schwere Stellen (leer), Atempausen (Alle 9–15, 16, 28–32), Orchesterpartitur (leer), Harmonische Analyse T. 14
4. **Phrasierung**, 5. **Interpretationsplan** (Dynamik, Agogik, Aussprache, Charakter), 6. **Dirigierplan**: leere Kategorien zum Füllen
7. **Probenplanung**: Textkarte mit Platzhaltern
8. **Vor Ort**: hier landen spontane Zeichnungen, wenn kein Punkt ausgewählt ist

## Bedienung (Redner)

- **Ein-/Ausblenden**: Klick auf das Auge 👁 bei einem Punkt, einer Kategorie (ganze Farbe) oder einem Abschnitt. „Alles aus“ blendet alles aus.
- **Ausschnitt fürs Publikum**:
  - mit ◀ ▶ (oder den Pfeiltasten) System für System weiter,
  - in der Liste eine Seite oder ein System wählen,
  - unter „Takte“ z. B. `44` bis `47` eingeben und „Zeigen“ klicken,
  - 🔍 bei einem Punkt zoomt dorthin und blendet den Punkt ein,
  - mit dem Werkzeug **⛶ Ausschnitt** einen Rahmen im Editor aufziehen,
  - mit „= Editor“ bekommt das Publikum den Bereich, den du gerade im Editor siehst,
  - „★ Merken“ speichert den aktuellen Ausschnitt unter einem Namen.
  Der rote, gestrichelte Rahmen im Editor zeigt, was das Publikum gerade sieht.
- **Markieren**: Punkt in der Liste anklicken (er wird „Ziel“), dann im Editor zeichnen:
  - **▭ Rechteck** / **◯ Ellipse**: aufziehen.
  - **● Ton**: *ein Klick* setzt einen Kreis um eine einzelne Note. Den Durchmesser stellst du oben ein (Standard 11 pt). Aufziehen geht auch.
  - **✎ Stift**: freihand, z. B. für Phrasierungsbögen oder Atemzeichen.
  - **Takte markieren** (im geöffneten Punkt): von/bis und Stimme (Sopran, Alt, Tenor, Bass, Alle …) eingeben.
    Das Tool erzeugt die Rechtecke automatisch, auch über System- und Seitenwechsel hinweg.
  - Für einzelne Töne vorher hineinzoomen: **Strg + Mausrad** (Trackpad: zwei Finger auseinanderziehen).
- **Bearbeiten**: Mit **↖ Auswahl** eine Form anklicken und verschieben. An den Ecken ziehst du die Größe. `Entf` löscht die Form, `Strg+Z` macht rückgängig.
- **Textkarte**: Jeder Punkt kann einen Text haben, der beim Einblenden groß beim Publikum erscheint. „Notiz“ siehst nur du.
- **Schwarz (B)**: Der Beamer wird schwarz.

Tastatur: `V` Auswahl · `R` Rechteck · `E` Ellipse · `N` Ton · `P` Stift · `A` Ausschnitt · `H`/Leertaste Hand · `←/→` System · `B` Schwarz · `Esc`

### Ablauf am Freitag

1. Laptop an den Beamer, Bildschirm **erweitern** (nicht spiegeln).
2. `https://<domain>/presenter` öffnen und anmelden.
3. „Publikumsfenster ↗“ öffnen, das Fenster auf den Beamer ziehen und dort `F` für Vollbild drücken.
4. Die Vorschau „Live beim Publikum“ übernimmt automatisch das Seitenverhältnis des Beamers.

Das Publikumsfenster lässt sich auch auf einem zweiten Gerät öffnen (z. B. Rechner am Beamer, Tablets).
Alle Änderungen kommen dort sofort an. Fällt das Internet kurz aus, bleiben Redner- und Publikumsfenster
**auf demselben Laptop** trotzdem synchron. Änderungen werden nachgereicht, sobald die Verbindung zurück ist.

## Deployment auf der VPS (Netcup, Traefik-Netz `proxy`, Certresolver `le`)

Die Traefik-Werte sind in `.env.example` und `docker-compose.yml` schon voreingestellt
(Netz `proxy`, Entrypoint `websecure`, Certresolver `le`, wie beim Attendix-Stack).

**1. DNS bei Strato:** A-Record der gewünschten Subdomain (Vorschlag `werk.attendix.de`) → IP der VPS.

**2. Auf der VPS** (als root oder mit sudo):

```bash
mkdir -p /opt/stack && cd /opt/stack
git clone -b claude/wonderful-feynman-ds2kvd https://github.com/eckstaedt/werkanalyse.git werkanalyse
cd werkanalyse
cp .env.example .env
read -rsp "Redner-Passwort: " PW; echo
sed -i "s|^PRESENTER_PASSWORD=.*|PRESENTER_PASSWORD=$PW|" .env; unset PW
nano .env            # DOMAIN prüfen, optional VIEW_PASSWORD
docker compose up -d --build
docker compose ps                     # Status "healthy"
docker compose logs -f werkanalyse    # Ctrl+C zum Beenden
```

Das Repo ist privat. Für `git clone` braucht die VPS deshalb Zugriff, z. B. einen Deploy-Key
(`ssh-keygen -t ed25519 -f ~/.ssh/werkanalyse`, öffentlichen Teil in GitHub unter
*Settings → Deploy keys* eintragen, dann `git clone git@github.com:eckstaedt/werkanalyse.git`).

**3. Test:**

```bash
curl -s https://werk.attendix.de/healthz          # -> ok
```

Danach im Browser `https://werk.attendix.de/presenter` öffnen. Das erste Zertifikat kann ein paar Sekunden dauern.

Die Werte für andere Server findest du so heraus:

```bash
docker network ls                                       # Traefik-Netz
docker inspect traefik | grep -iE "entrypoints|certresolver"
```

Das Tool braucht etwa 40 MB RAM und kommt n8n, Gramps und Attendix nicht in die Quere
(eigener Router-Name `werkanalyse`, eigenes Volume).

### Daten und Sicherung

- Alle Markierungen liegen im Docker-Volume `werkanalyse-data` (`/data/project.json`). Alle 5 Minuten entsteht eine Sicherung unter `/data/backups/`.
- Im Menü ⋯ der Redner-Ansicht kannst du das Projekt als JSON **exportieren** und **importieren**.
  „Auf Vorbereitung zurücksetzen“ lädt den Ausgangsstand. `Strg+Z` macht das Zurücksetzen rückgängig.
- Update: `git pull && docker compose up -d --build`. Die Daten im Volume bleiben erhalten.

### Lokal starten (ohne Docker, z. B. als Notfall-Plan ohne Internet)

```bash
npm install
PRESENTER_PASSWORD=geheim COOKIE_SECURE=false node server.js
# http://localhost:3000/presenter  und  http://localhost:3000/
```

## Technik

- Node.js-Server (`server.js`, nur `ws` als Abhängigkeit) mit WebSocket-Synchronisation, Speicherung als JSON-Datei, Login per Cookie.
- Frontend ohne Build-Schritt (`public/`). Die Noten rendert pdf.js als Vektorgrafik. Nach jedem Zoom wird der sichtbare Bereich scharf nachgerendert.
- `seed/score.pdf` ist das Werk. `seed/scoremap.json` ist die Taktkarte (Systeme, Notenzeilen, Taktpositionen),
  die automatisch aus der PDF erkannt wurde (`tools/build_scoremap.py`). `seed/project.json` ist die Vorbereitung (`tools/build_seed.py`).
