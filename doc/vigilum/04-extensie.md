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
- De extensie heeft geen toegang tot de websites die je bezoekt. Haar enige recht is `storage`.

## Wat je moet weten

- De server ziet welke adressen bij elkaar horen, en je IP-adres. Draai voor de meeste privacy je eigen node en server.
- Wie je computer beheerst of een virus erop zet, kan je wachtwoord afluisteren. Geen enkele browserwallet beschermt daartegen.
- Een browser kan geheugen niet gegarandeerd wissen.
- Eén betaling gebruikt maximaal 25 ontvangsten. Voor meer moet je in delen versturen.
- Gebruik dezelfde 24 woorden liever niet tegelijk in twee wallets: ze kunnen dan hetzelfde adres uitdelen.

## Testen

`node contrib/vigilum/extension/test.mjs build/extension` (Node.js 22 of nieuwer).

Met de hand uitgevoerd op 24 december 2026, tegen drie nodes op één computer: ontvangen, versturen, wisselgeld, alles versturen, herstellen in beide richtingen, een liegende server, en alle schermen in Chrome 159. De schermen zijn ook getest in Edge en Firefox 162 (wallet maken, ontvangen en versturen). **Nog niet getest:** Brave.
