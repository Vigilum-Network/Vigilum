# Browserextensie

> Vigilum is niet geauditeerd. Gebruik de extensie alleen voor testmunten zonder waarde.

## Installeren om te testen

Ze staat nog niet in een winkel. Bouw ze eerst met `contrib/vigilum/extension/build.sh` (nodig: `clang` en `lld`). Het resultaat staat in `build/extension`.

- **Chrome, Edge en Brave:** open `chrome://extensions`, zet de ontwikkelaarsmodus aan en kies "Uitgepakte extensie laden".
- **Firefox:** open `about:debugging`, kies "Deze Firefox" en dan "Tijdelijke add-on laden".

De extensie heeft een explorerserver nodig (`contrib/vigilum/web/server.py`). Standaard is dat `http://localhost:8054`. Je kunt dit wijzigen bij Instellingen.

## Hoe je munten beschermd zijn

- Je seed staat versleuteld op je eigen toestel (AES-256-GCM; de sleutel komt uit je wachtwoord met PBKDF2-SHA256 en 1.000.000 rondes).
- Je wachtwoord is nodig voor elke betaling. De extensie bewaart het niet.
- De handtekeningen komen van dezelfde ongewijzigde bibliotheek als in de node (mldsa-native), omgezet naar WebAssembly. De rest van de cryptografie doet de browser zelf.
- De 24 woorden zijn dezelfde als die van de node-wallet. Je kunt dus overstappen.
- Een oneerlijke server kan je saldo verbergen of fout tonen, maar je munten niet uitgeven. Liegt hij over een bedrag, dan is de handtekening ongeldig.
- Liegt een server over hoeveel tokens in een munt zitten, of verzwijgt hij ze, dan is de handtekening ook ongeldig. Je kunt tokens zo dus niet per ongeluk weggooien.
- De extensie werkt op één pagina: `/dex` op je eigen computer (`localhost`). Op andere websites doet ze niets. Haar enige andere recht is `storage`.

## Tokens en ruilen

De extensie toont je tokens, verstuurt ze, start nieuwe tokens, ruilt via pools, en voegt liquiditeit toe of haalt ze op.

**Hoe de DEX-pagina en de extensie samenwerken**

1. De pagina toont tokens en prijzen. Ze ziet nooit een sleutel, geen saldo en geen adres van jou.
2. Klik je op een knop, dan opent je wallet met het token en het bedrag al ingevuld. Meer kan de pagina niet: een script op de pagina kan de wallet niet openen, en vreemde verzoeken worden genegeerd.
3. De extensie rekent alles zelf opnieuw uit en toont het. Pas na je wachtwoord tekent ze.

- **Verwacht** telt de ruilen mee die op hetzelfde blok wachten.
- **Minstens** volgt alleen uit de pool na het laatste blok, min 0,5% (of 1% of 3%, als je dat kiest). Zo kan niemand met nepopdrachten je minimum omlaag duwen.
- Een ruil die de prijs meer dan 1% verschuift, en liquiditeit toevoegen, vragen eerst een extra vinkje.

**Grens:** de prijs komt van de server. Een oneerlijke server kan een foute prijs tonen, en dan teken je een te laag minimum. De extensie kan dat niet
merken, want ze controleert de blokken niet zelf. Gebruik voor grote ruilen je eigen node en server.

## Wat je moet weten

- De server ziet welke adressen bij elkaar horen, en je IP-adres. Draai voor de meeste privacy je eigen node en server.
- Wie je computer beheerst of een virus erop zet, kan je wachtwoord afluisteren. Geen enkele browserwallet beschermt daartegen.
- Een browser kan geheugen niet gegarandeerd wissen.
- Eén betaling gebruikt maximaal 25 ontvangsten. Voor meer moet je in delen versturen.
- Gebruik dezelfde 24 woorden liever niet tegelijk in twee wallets: ze kunnen dan hetzelfde adres uitdelen.

## Testen

`node contrib/vigilum/extension/test.mjs build/extension` (Node.js 22 of nieuwer) test de berekeningen.

`contrib/vigilum/extension/test-chain.mjs` test de wallet met een echte node (regtest) en explorer; bovenaan het bestand staat hoe. Negen tests:
token starten, versturen, elke soort opdracht met precies de berekende uitkomst, andere opdrachten in hetzelfde blok, een grens die niet
gehaald wordt, een server die op vijf manieren liegt, vreemde tokengegevens, en herstellen met 24 woorden.

Uitgevoerd op 25 december 2026, met echte browsers en een node op dezelfde computer:

| Wat | Chrome | Edge | Firefox 162 |
|---|---|---|---|
| Wallet maken, betalen, herstellen, 24 woorden | ja | op 24 december | op 24 december |
| Ruilen vanaf de DEX-pagina | ja | ja | ja |
| Token en pool starten, liquiditeit ophalen | ja | ja | nee |
| Script klikt op de knop: geweigerd | ja | ja | ja |
| Vreemd verzoek, nepopdracht in de wachtrij, HTML in een tokennaam | ja | ja | nee |

Als proef zijn er twee fouten ingebouwd: scripts laten klikken, en het minimum uit de wachtrij halen. De tests vonden ze allebei. Bij de tweede
zakte het minimum door een nepopdracht van 434 naar 18 tokens. Daarom volgt het nu alleen uit het laatste blok.

**Nog niet getest:** Brave, en een server op het echte internet.
