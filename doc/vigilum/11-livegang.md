# Het testnet openbaar zetten: wat nog moet

Stand: 27 december 2026. Er staat niets openbaar. Dit gaat over het **testnet**, waar munten geen waarde hebben. Het mainnet is een aparte beslissing.

Niets hiervan gaat online tot de eigenaar uitdrukkelijk zegt: "zet het testnet live".

## 1. Wat de eigenaar moet kiezen

| Keuze | Stand |
|---|---|
| Beginnen met een nieuwe, lege keten? | Ja, gekozen op 27 december 2026. Iedereen begint op 0 |
| Wie is het tweede startpunt? | Een tweede server bij netcup, klaar en afgesloten |
| Waar kunnen mensen een lek melden? | contact@vigilum.network |
| Mag de naam? | Geen merk met precies de naam "Vigilum" gevonden bij EUIPO en BOIP (27 december 2026). Namen die erop lijken zijn niet onderzocht, en een jurist heeft er niet naar gekeken |
| Gaat ArcticOwl mee? | Ja, gekozen op 27 december 2026, op `arcticowl.vigilum.network` |
| Waar komt de broncode? | De GitHub-organisatie `Vigilum-Network`. Er staat nog niets in |

## 2. Waarom een nieuw eerste blok

Het privé-testnet en de downloads gebruiken nu hetzelfde eerste blok. Dat geeft twee problemen:

- **Twee ketens door elkaar.** De nodes van beide netwerken zien elkaar als één netwerk. Als ze ooit verbinden, kan de langste keten de andere wegduwen. Het privé-testnet heeft al bijna 12.000 blokken, met een proefstemming die op het openbare net niet geldt.
- **Eerlijkheid.** Wie dat eerste blok al kent, kan vooraf in stilte minen. Een nieuw eerste blok met een kop van de dag zelf toont dat niemand voorsprong had.

Het nieuwe blok wordt pas op de dag zelf gemaakt. Daarna worden de programma's opnieuw gebouwd. **De downloads van nu zijn dus proefversies: deel ze niet.**

## 3. Tweede startpunt

Een VPS 500 van netcup (2 kernen, 4 GB, 64 GB), per maand opzegbaar, voor € 9,66 per maand met btw. Zie `10-server.md`.

### De servers minen niet

De servers zijn startpunt en website. Ze hebben geen mijnprogramma en krijgen er ook geen:

- Hetzner verbiedt minen: algemene voorwaarden 8.3 (versie 2.0.1, 17 november 2026).
- netcup verbiedt mijndiensten: algemene voorwaarden 5.5.
- Een gewone node noemen beide niet. Volgens berichten uit 2022 vond Hetzner toen ook nodes niet goed. **Risico:** Hetzner kan de server afsluiten. Dan draait netcup verder. Gelezen op 27 december 2026.

Er moet dus altijd minstens één pc minen, anders komen er geen blokken. Bij de livegang is dat de pc van de eigenaar, tot anderen meedoen.

## 4. De downloads

`contrib/vigilum/downloads.sh` maakt deze bestanden:

- `vigilum-testnet-windows.zip`: node en miner. Ze draaien in Ubuntu (WSL2).
- `vigilum-testnet-linux-x86_64.tar.gz`: hetzelfde voor Linux.
- `vigilum-testnet-android-arm32.tar.gz`: hetzelfde voor een Android-telefoon. Alleen als `downloads.sh` ook de map van `android.sh` krijgt, en pas als het op een echte telefoon getest is.
- `vigilum-extension.zip`: de wallet. Deze versie vraagt `https://vigilum.network` om gegevens.
- `SHA256SUMS`: controlegetallen, om te zien of een download heel is.

Voorlopig is alles wat gebruikers zien Engels: site, extensie en miner (gekozen op 27 december 2026). De Nederlandse teksten staan nog in de code. De knoppen en de meldingen van de eigenaar blijven Nederlands.

`contrib/vigilum/test-downloads.sh` pakt ze uit en gebruikt ze zoals een nieuwe deelnemer.

**Nog niet goed genoeg voor de livegang:**

- Een los Windows-programma is er niet. Windows 11 blokkeert programma's zonder digitale handtekening, en die kost geld. Zet die beveiliging nooit uit.
- De definitieve bestanden moeten nog ondertekend worden. De eigenaar maakt daarvoor zelf een sleutel (`knoppen/sleutel-maken.cmd`) en ondertekent met `knoppen/ondertekenen.cmd`. Zie `10-server.md`.
- De extensie staat niet in de Chrome Web Store. Mensen moeten haar uitgepakt laden, in de ontwikkelaarsmodus. Een winkelaccount maakt de eigenaar zelf.
- De downloadpagina is klaar, maar op de server staan nog geen bestanden.

Klaar sinds 26 december 2026: de downloadpagina, de privacytekst en de bewaking. Zie `10-server.md`.

## 5. De volgorde

**Vooraf, nog steeds niets openbaar**

1. De keuzes uit deel 1.
2. Tweede server huren (eigenaar) en afgesloten inrichten: klaar op 27 december 2026.
3. Meldingen instellen in de app ntfy (gekozen op 26 december 2026). De eigenaar zet de geheime naam van het kanaal zelf op de server, met `knoppen/meldingen.cmd`. Klaar op 27 december 2026: van beide servers kwam een testbericht aan op de telefoon. De bewaking zelf gaat pas aan bij de livegang.
4. Alles nog eens samen testen, met beide servers.

**De dag zelf, na "zet het testnet live"**

1. **Nieuw eerste blok.** `contrib/vigilum/new-genesis.sh "tekst met een nieuwskop van vandaag"`. Dit past de broncode en de tests aan. Doe dit pas op de dag zelf: een lege keten kan alleen op haar eerste dag beginnen (zie deel 5b).
2. **Bouwen** voor beide soorten servers (Arm en x86) en voor de downloads, telkens in een **lege map**. In een oude map kan een stuk van een andere keten achterblijven. Dan start de node niet, met de melding "Incorrect or no genesis block found" (gebeurd op 27 december 2026). Daarna alle tests, ook `contrib/vigilum/test-downloads.sh`.
3. **Servers.** Op elke server: `systemctl stop vigilum-site vigilum-node`, de map `/var/lib/vigilum/testnet4` weg, en `contrib/vigilum/server/install.sh <map met programma's>`. De explorer maakt zijn eigen lijst vanzelf opnieuw. Controleer op beide `getblockhash 0`: dat moet het nieuwe eerste blok zijn.
4. **Eigenaar ondertekent de downloads** met `knoppen/ondertekenen.cmd`. Daarna in `/opt/vigilum/downloads` op beide servers.
5. **Verbinden.** Regel `connect=` weg uit `/etc/vigilum/vigilum.conf`, node herstarten, en poort 15454 open voor iedereen.
6. **DNS bij Porkbun:** `vigilum.network`, `www` en `arcticowl` naar de eerste server, `seed` en `x9.seed` naar beide.
7. **Website.** Poorten 80 en 443 open, dan `systemctl enable --now caddy`.
   Vooraf maakt de eigenaar op zijn pc het adres voor de kost van ArcticOwl (`treasury.py address`, met de node van het nieuwe net). Dat komt in `SWAP=` in `/etc/vigilum/site.conf`.
8. **Eerste miner.** De pc van de eigenaar start met de download van de site. Na een halve minuut maakt hij blok 1.
9. **Van buiten testen:** bij de miners staan alleen adressen, geen namen (keuze van de eigenaar, 27 december 2026); verder site, extensie, betaling, en een node van iemand anders.
10. **Bewaking** op beide servers, die ook naar elkaar kijken: `WATCH=--site http://127.0.0.1:8054 --site https://vigilum.network --node <andere server>:15454 --disk /var/lib`, dan `systemctl enable --now vigilum-monitor.timer`.
11. Broncode op GitHub, het controlegetal van de sleutel ook op GitHub en X. **Pas daarna aankondigen.**

**Terugdraaien kan:** de poorten dicht en Caddy uit, dan is de site weg. Wat mensen al hebben gedownload, haal je niet terug.

**Uitgevoerd op 27 december 2026.** De eigenaar gaf de startzin om 21.16 uur. De site ging om 21.28 uur online en blok 1 kwam om 21.36 uur. Eerste blok: `2792a14a3bd0654ea87307b377756e17f5ceba431eac865d46e76fa94b341f99`. De moeilijkheid begint laag, dus het begin gaat veel sneller dan 20 seconden per blok: 500 blokken in de eerste 2 minuten, allemaal van de enige miner. ASERT stuurt bij in de uren daarna. Voor het hoofdnet moet het begin hoger liggen; dat is nog een open keuze.

## 5b. De oefening van 27 december 2026

De hele dag is geoefend met een proefketen op beide servers. De poorten 80, 443 en 15454 bleven dicht. Een nieuwe deelnemer gebruikte de echte download, en bereikte de servers via de beheerverbinding.

**Gevonden en opgelost**

- **Niemand kon het eerste blok maken.** De download wachtte op de blokken van anderen, en op een lege keten heeft niemand er een. Nu begint ze zelf, maar alleen op de eerste dag van de keten en als een halve minuut lang niemand een blok heeft. Later doet ze dat bewust niet: dan zou een nieuwe deelnemer een eigen keten beginnen.
- **Een nieuw eerste blok was handwerk** in meerdere bestanden, en een test kende het oude blok nog. `new-genesis.sh` doet nu alles in één keer en weigert als het oude blok niet klopt.

**Getest en goed**

- Bouwen voor Arm en x86, installeren op beide servers, en wisselen naar een nieuwe keten.
- De download verbindt met beide servers en mijnt blok 1. Beide servers en hun explorer volgen.
- De website via HTTPS met Caddy, op de server zelf en met een eigen testcertificaat: pagina's, downloads (controlegetallen kloppen) en doorsturen van http.
- De extensie uit de download, met de site op de servers: betaling ontvangen en versturen.
- De bewaking: een node drie minuten uit gaf op beide servers een melding, en daarna "opgelost".
- Beide servers tegelijk herstarten: alles kwam vanzelf terug en de miner ging verder.

**Kan pas op de dag zelf**

- DNS, echte certificaten, open poorten en deelnemers van buiten.
- Een echte handtekening onder de downloads van de nieuwe keten.

## 6. Risico's die blijven

- **Niet geauditeerd.** Dat staat in de wallet en op de site.
- **51%-aanval.** In het begin zijn er weinig miners. Eén sterke computer kan dan blokken terugdraaien.
- **Twee startpunten van dezelfde eigenaar** blijven een zwakke plek tot anderen er ook een hebben.
- **Een grote aanval op de server** kan de site platleggen. De keten zelf loopt door zolang er nodes zijn.
- **Nog niet geprobeerd over het echte internet:** alleen in een nagebootst internet.

## 7. Juridisch (geen juridisch advies)

- Een testnet met munten zonder waarde geeft minder risico, maar beloof nooit dat testmunten later iets waard worden.
- Zeg niets over een notering op een beurs. Volgens de notities in `00-ontwerp.md` kan dat de vrijstelling voor gemijnde munten onder MiCA doen vervallen.
- De ruilsite met een kost per ruil is een apart punt. Advies was: eerst een jurist. De eigenaar koos op 27 december 2026 om ArcticOwl toch mee openbaar te zetten op het testnet, waar munten geen waarde hebben. Voor het mainnet geldt het advies nog steeds.
- Vóór het mainnet: minstens één gesprek met een jurist.
