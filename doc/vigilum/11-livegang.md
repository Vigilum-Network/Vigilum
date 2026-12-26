# Het testnet openbaar zetten: wat nog moet

Stand: 26 december 2026. Er staat niets openbaar. Dit gaat over het **testnet**, waar munten geen waarde hebben. Het mainnet is een aparte beslissing.

Niets hiervan gaat online tot de eigenaar uitdrukkelijk zegt: "zet het testnet live".

## 1. Wat de eigenaar moet kiezen

| Keuze | Advies | Waarom |
|---|---|---|
| Beginnen met een nieuwe, lege keten? | Ja, met een nieuw eerste blok | Zie deel 2 |
| Wie is het tweede startpunt? | Een kleine server bij een ander bedrijf | Met één startpunt staat een nieuwe deelnemer alleen als dat uitvalt |
| Waar komt de broncode? | Een GitHub-organisatie met de naam van het project | Dan staat je eigen account er niet boven |
| Mag de naam? | Eerst zoeken bij EUIPO en BOIP | Er is nog geen merkonderzoek gedaan |
| Waar kunnen mensen een lek melden? | Een apart e-mailadres van het project | Een lek hoort niet eerst op X te staan |

## 2. Waarom een nieuw eerste blok

Het privé-testnet en de downloads gebruiken nu hetzelfde eerste blok. Dat geeft twee problemen:

- **Twee ketens door elkaar.** De nodes van beide netwerken zien elkaar als één netwerk. Als ze ooit verbinden, kan de langste keten de andere wegduwen. Het privé-testnet heeft al bijna 12.000 blokken, met een proefstemming die op het openbare net niet geldt.
- **Eerlijkheid.** Wie dat eerste blok al kent, kan vooraf in stilte minen. Een nieuw eerste blok met een kop van de dag zelf toont dat niemand voorsprong had.

Het nieuwe blok wordt pas op de dag zelf gemaakt. Daarna worden de programma's opnieuw gebouwd. **De downloads van nu zijn dus proefversies: deel ze niet.**

## 3. Tweede startpunt: wat het kost

Officiële prijzen, bekeken op 26 december 2026, zonder btw:

| Aanbieder | Server | Per maand | Opmerking |
|---|---|---|---|
| [OVHcloud](https://www.ovhcloud.com/en-ie/vps/) | VPS-1: 2 kernen, 4 GB, 40 GB | vanaf € 3,81 | Ongeveer € 4,61 met 21% btw. Looptijd en IPv4 stonden niet op de pagina |
| [Hetzner](https://www.hetzner.com/cloud/cost-optimized) | CX23: 2 kernen, 4 GB, 40 GB | € 5,99 | Nu niet te bestellen |
| [Hetzner](https://www.hetzner.com/cloud/cost-optimized) | CAX11: 2 kernen (Arm), 4 GB, 40 GB | € 6,49 | Nu niet te bestellen |
| [netcup](https://www.netcup.com/en/server/vps) | VPS 500 G12.5: 2 kernen, 4 GB, 64 GB | € 8,26 of € 9,50 | De pagina is onduidelijk over btw. Contract van 12 maanden |

**Advies: OVHcloud.** Het is de goedkoopste, en een ander bedrijf dan Hetzner. Dan valt niet alles samen uit. Kies per maand opzegbaar, en kijk vóór het betalen naar de looptijd, de btw en of een IPv4-adres inbegrepen is.

Een node gebruikt nu ongeveer 300 tot 400 MB geheugen. 2 GB zou dus ook kunnen, maar 4 GB geeft ruimte als de keten groeit.

Gratis kan ook: iemand met een computer die altijd aan staat en poort 15454 openzet. Zijn internetadres is dan wel voor iedereen zichtbaar.

## 4. De downloads

`contrib/vigilum/downloads.sh` maakt vier bestanden:

- `vigilum-testnet-windows.zip`: node en miner. Ze draaien in Ubuntu (WSL2).
- `vigilum-testnet-linux-x86_64.tar.gz`: hetzelfde voor Linux.
- `vigilum-extension.zip`: de wallet. Deze versie vraagt `https://vigilum.network` om gegevens.
- `SHA256SUMS`: controlegetallen, om te zien of een download heel is.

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
3. Meldingen instellen in de app ntfy (gekozen op 26 december 2026). De eigenaar zet de geheime naam van het kanaal zelf op de server, met `knoppen/meldingen.cmd`.
4. Alles nog eens samen testen, met beide servers.

**De dag zelf, na "zet het testnet live"**

1. Nieuw eerste blok maken, programma's bouwen, alle tests draaien.
2. Proefblokken van de server wissen en de nieuwe versie op beide servers zetten.
3. DNS instellen bij Porkbun: `vigilum.network`, `www`, `seed` en `x9.seed`.
4. Poorten 80, 443 en 15454 openen, en Caddy aanzetten voor HTTPS.
5. Van buiten testen: site, extensie, en een node van iemand anders.
6. Downloads laten ondertekenen door de eigenaar. Broncode en downloads online zetten, en het controlegetal van de sleutel ook op GitHub en X. Pas daarna aankondigen.

**Terugdraaien kan:** de poorten dicht en Caddy uit, dan is de site weg. Wat mensen al hebben gedownload, haal je niet terug.

## 6. Risico's die blijven

- **Niet geauditeerd.** Dat staat in de wallet en op de site.
- **51%-aanval.** In het begin zijn er weinig miners. Eén sterke computer kan dan blokken terugdraaien.
- **Twee startpunten van dezelfde eigenaar** blijven een zwakke plek tot anderen er ook een hebben.
- **Een grote aanval op de server** kan de site platleggen. De keten zelf loopt door zolang er nodes zijn.
- **Nog niet geprobeerd over het echte internet:** alleen in een nagebootst internet.

## 7. Juridisch (geen juridisch advies)

- Een testnet met munten zonder waarde geeft minder risico, maar beloof nooit dat testmunten later iets waard worden.
- Zeg niets over een notering op een beurs. Volgens de notities in `00-ontwerp.md` kan dat de vrijstelling voor gemijnde munten onder MiCA doen vervallen.
- De ruilsite met een kost per ruil is een apart punt. Zet die niet mee openbaar voor een jurist ernaar keek.
- Vóór het mainnet: minstens één gesprek met een jurist.
