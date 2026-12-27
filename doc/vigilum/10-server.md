# De site op internet zetten

Stand: 26 december 2026. Er staat nog niets openbaar. Vigilum is niet geauditeerd.

## Hoe het in elkaar zit

```
bezoeker → Caddy (HTTPS, poort 443) → website (alleen op de server zelf, poort 8054) → node (RPC, alleen op de server zelf)
```

- **Caddy** regelt HTTPS en de certificaten, en breekt trage of te grote verzoeken af. De website zelf mag nooit rechtstreeks op internet staan.
- **De website** draait onder een eigen gebruiker, die alleen de sleutel van de node mag lezen.
- **De node** op de server heeft geen wallet. De website mag hem alleen de veertien dingen vragen die nodig zijn. Er staan dus geen munten en geen woorden op de server.

De instellingen staan in `contrib/vigilum/server/`.

## Limieten per bezoeker

| Wat | Per seconde | Op te sparen |
|---|---|---|
| Gegevens (`/api/…`) | 20 | 300 |
| Pagina's en plaatjes | 50 | 500 |
| Betalingen versturen | 1 | 60 |

Wie erboven zit, krijgt antwoord 429. De extensie wacht dan even en vraagt het opnieuw. Een heel IPv6-blok (/64) telt als één bezoeker. Iedereen achter dezelfde internetverbinding deelt één limiet.

Verder: hooguit 256 verbindingen en 12 zoekvragen tegelijk, en elke zoekvraag stopt na 5 seconden.

## Wat er gevonden en opgelost is

1. **Een verborgen verzoek.** Een verzoek kon een tweede verzoek meesmokkelen. Achter een webserver kan dat het antwoord van een andere bezoeker verwisselen. Zulke verzoeken worden nu geweigerd en de verbinding gaat dicht.
2. **Geen limieten.** Eén bezoeker kon de site traag maken voor iedereen.
3. **Onbeperkt veel verbindingen** en zoekvragen zonder tijdslimiet.
4. **Zich voordoen als een ander.** Alleen het adres dat onze eigen webserver doorgeeft, telt (`--behind-proxy`).

`test/functional/tool_vigilum_limits.py` valt de site op deze punten aan.

## HTTPS geprobeerd

Met Caddy 2.11.9 (die in Ubuntu 24.04 is te oud), de echte instellingen en een losse testketen: HTTPS met TLS 1.2 en 1.3, http en www sturen door, verborgen verzoeken geweigerd, limieten per bezoeker ook met een vals adres, en 600 trage bezoekers die na 10 seconden verbroken worden terwijl de site bleef werken. Zelf draaien: `sudo unshare -n contrib/vigilum/server/test-caddy.py <caddy> <lege map>`. Het echte certificaat voor vigilum.network kan pas als het domein naar de server wijst.

## Wat dit niet oplost

- Een grote aanval vanaf duizenden computers (DDoS). Daar is een dienst voor de server nodig.
- Wie de server zelf overneemt, kan de site veranderen. De extensie controleert daarom zelf wat ze tekent.
- De site is niet door anderen nagekeken.

## Op de server

`contrib/vigilum/server/install.sh` zet node, website en (uitgeschakeld) Caddy neer, elk onder een eigen gebruiker. Sinds 26 december 2026 draait dit op de server, **afgesloten**: van buiten is alleen de beheerpoort 22 open, de node had toen geen verbindingen (`listen=0` en `connect=0` in `/etc/vigilum/vigilum.conf`) en Caddy staat uit. De aanvalstest slaagt daar ook, en na een herstart komt alles vanzelf terug. Er staan 43 proefblokken in die voor de livegang weg moeten.

Sinds 27 december 2026 is er ook een back-upserver, bij een ander bedrijf en met een ander soort processor (x86). Hij is op dezelfde manier ingericht en ook afgesloten: inloggen kan alleen met een sleutel, de firewall staat aan en updates komen vanzelf. Beide servers staan in dezelfde stad. Een storing bij een van de bedrijven raakt dus maar een server, een ramp in die stad mogelijk allebei. De twee nodes zijn over het echte internet met elkaar verbonden (`listen=1` en `connect=` met het adres van de andere). De firewall laat op poort 15454 alleen de andere server toe. De back-upserver haalde zo de 30 proefblokken op. Nieuwe blokken gingen ook goed: 13 lege proefblokken, acht de ene kant op en vijf de andere, stonden na 28 tot 42 milliseconden op de andere server. De servers staan dicht bij elkaar; naar iemand ver weg duurt het langer. Nog niet getest over het internet: volle blokken en deelnemers van buiten.

## Andere mensen verbinden

Een nieuwe node zoekt `seed.vigilum.network` op (eerst `x9.seed.vigilum.network`). Achter die naam moeten **minstens twee nodes** staan die altijd aan zijn. Een node geeft namelijk een dag lang dezelfde adreslijst, dus in een klein netwerk kent een nieuwe deelnemer soms alleen wat achter de naam staat. Valt de enige startnode dan uit, dan staat die deelnemer alleen; het script stopt de miner dan tot er weer verbinding is.

Wie meedoet met `VIGILUM_PUBLIC=1 second-computer.sh` hoeft thuis geen poort open te zetten.

Getest met `contrib/vigilum/test-internet.py`: twee startpunten en drie huizen achter een eigen router, met 200 ms vertraging en 1% verlies. Een nieuw huis had alle blokken na ongeveer 4 seconden, nieuwe blokken waren binnen een seconde overal, en alles ging door toen een startpunt uitviel. Dit is nagebootst; over het echte internet is nog niet getest.

## Downloads, contact en privacy

- Zet wat `downloads.sh` maakt in `/opt/vigilum/downloads`. De pagina "Meedoen" toont ze dan vanzelf. Alleen wat in `SHA256SUMS` staat, is te downloaden. Caddy verstuurt de bestanden.
- De eigenaar ondertekent `SHA256SUMS` met `ssh-keygen`, dat in Windows en Linux zit. Zijn sleutel staat alleen bij hem, achter een wachtwoordzin, en nooit op een server:
  - sleutel maken: `ssh-keygen -t ed25519 -a 200 -f vigilum_downloads`
  - ondertekenen: `ssh-keygen -Y sign -f vigilum_downloads -n vigilum-downloads SHA256SUMS`
  - de publieke sleutel, in `vigilum-signers`: `vigilum namespaces="vigilum-downloads" ssh-ed25519 AAAA...`
  - Staan `SHA256SUMS.sig` en `vigilum-signers` in de map, dan toont de pagina "Meedoen" hoe je de handtekening controleert.
- De eigenaar maakte zijn sleutel op 27 december 2026. Het openbare deel staat in `contrib/vigilum/vigilum-signers`. Controlegetal: `SHA256:uEPZ6tCkRhvdPsyP21HBzl7TmvvKSEyI1CX4cwZNF2g`.
- Zet het controlegetal van die sleutel ook op andere plaatsen, zoals GitHub en X. Wie de site overneemt, kan daar anders zijn eigen sleutel tonen.
- Deze handtekening (Ed25519) is niet bestand tegen een grote kwantumcomputer. Dat raakt alleen de downloads, niet de munten: transacties gebruiken ML-DSA-44.
- **ArcticOwl** draait mee op `arcticowl.vigilum.network`. Zet in `/etc/vigilum/site.conf` de regel `SWAP=--swap-port 8055 --swap-address <adres voor de kost> --treasury-notes /etc/vigilum/treasury-notes.json`. Zonder die regel is er geen ruilsite. Op de server staat alleen het adres, nooit een sleutel.
- Teksten over tokens staan in `/var/lib/vigilum-site/explorer.sqlite-bios`. Maak daar een back-up van: ze staan niet op de keten, en alleen op de server waar ze naartoe gestuurd zijn. Een tekst verbergen: zet het kenmerk van het token op een regel in `/etc/vigilum/hidden-bios`.
- Het contactadres op de pagina "Privacy" komt uit `/etc/vigilum/site.conf`, met de regel `CONTACT=--contact naam@voorbeeld.org`.
- De site onthoudt een internetadres alleen in het werkgeheugen, tot de limiet van die bezoeker weer vol is. Het logboek van Caddy laat adressen weg. Verander je dat, pas dan ook de privacytekst aan.

## Bewaking

`monitor.py` kijkt elke minuut of de site antwoordt, of er nieuwe blokken komen, of de node verbindingen heeft, of het certificaat geldig blijft en of de schijf niet vol raakt. Pas als iets twee keer na elkaar fout is, gaat er een bericht weg. Daarna volgt om de 6 uur een herinnering, en een bericht als het opgelost is.

- Wat hij bekijkt, staat in `/etc/vigilum/monitor.conf`.
- Het adres voor berichten staat in `/etc/vigilum/notify`, bijvoorbeeld een onderwerp bij de gratis app ntfy. Dat adres is geheim. Zonder adres staan de meldingen alleen in het logboek: `journalctl -u vigilum-monitor`.
- Aanzetten: `systemctl enable --now vigilum-monitor.timer`. Hij staat nu uit, want op een afgesloten server komen er geen nieuwe blokken.
- Een server die uitvalt, kan zelf niets melden. Laat daarom een tweede server naar de eerste kijken: `WATCH=--site https://vigilum.network --node seed.vigilum.network:15454`.

Test: `python3 contrib/vigilum/test-monitor.py`.

## Nog te doen voor de livegang

Het volledige overzicht, met de keuzes, de kosten en de volgorde, staat in `11-livegang.md`.

- Op beide servers de regel `connect=` weghalen en poort 15454 voor iedereen openen.
- De bewaking op elke server ook naar de andere laten kijken.
- De namen `seed` en `x9.seed` in de DNS zetten.
- Schone keten, daarna de poorten 80, 443 en 15454 openen en Caddy aanzetten.
- Downloads online zetten. Er zijn proefversies.
- Het domein laten verwijzen naar de server.
