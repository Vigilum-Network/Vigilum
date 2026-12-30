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
- Bij het versturen en bij kopen en verkopen kies je **Normal** (de minimumkost) of **Faster** (het dubbele). Miners nemen eerst wat het meest per byte betaalt. Dat helpt alleen als er veel betalingen wachten; het extra deel is voor de miner. De prijs van een ruil verandert er niet door: alle ruilen in een blok krijgen dezelfde. Bij liquiditeit, stemmen en een token starten betaal je altijd het minimum.
- De handtekeningen komen van dezelfde ongewijzigde bibliotheek als in de node (mldsa-native), omgezet naar WebAssembly. De rest van de cryptografie doet de browser zelf.
- De 24 woorden zijn dezelfde als die van de node-wallet. Je kunt dus overstappen.
- Een oneerlijke server kan je saldo verbergen of fout tonen, maar je munten niet uitgeven. Liegt hij over een bedrag, dan is de handtekening ongeldig.
- Liegt een server over hoeveel tokens in een munt zitten, of verzwijgt hij ze, dan is de handtekening ook ongeldig. Je kunt tokens zo dus niet per ongeluk weggooien.
- De extensie werkt alleen op ruilsites die jij toelaat, ook op je eigen computer. Op andere websites doet ze niets.
- Haar rechten: `storage` (de versleutelde wallet bewaren), `scripting` (actief worden op een toegelaten ruilsite) en `activeTab` (het adres invullen van de site waar je de wallet opent). Toegang tot een website vraagt je browser pas als jij die site toevoegt.

## Meer wallets

Sinds 0.11.0 kun je meer wallets op één toestel hebben. Kies bovenaan het beginscherm een andere wallet, of "Add a wallet". Elke wallet heeft een eigen saldo, eigen 24 woorden en een eigen wachtwoord. Een naam geef je bij Settings; die staat alleen op dit toestel.

- Bij meer dan één wallet staat de naam bovenaan elk scherm, en ook op het scherm waar je ondertekent.
- Een venster houdt de wallet waarmee het openging, ook als je in een ander venster wisselt.
- Een wallet van een oudere versie blijft staan waar ze stond. Elke nieuwe krijgt een eigen plaats in de opslag. Mislukt het maken of herstellen, dan blijft alles zoals het was.
- Dezelfde 24 woorden twee keer toevoegen kan niet.
- De server ziet dat de vragen over je wallets van dezelfde internetverbinding komen. Wil je dat niet, gebruik dan je eigen node.

## Tokens en ruilen

De extensie toont je tokens, verstuurt ze, start nieuwe tokens, ruilt via pools, en voegt liquiditeit toe of haalt ze op.

**Hoe een ruilsite en de extensie samenwerken**

1. De pagina toont tokens en prijzen. Ze ziet nooit een sleutel, geen saldo en geen adres van jou.
2. Klik je op een knop, dan opent je wallet met het token en het bedrag al ingevuld. Meer kan de pagina niet: een script op de pagina kan de wallet niet openen, en vreemde verzoeken worden genegeerd.
3. De extensie rekent alles zelf opnieuw uit en toont het. Pas na je wachtwoord tekent ze.

- **Verwacht** telt de ruilen mee die op hetzelfde blok wachten.
- **Minstens** volgt alleen uit de pool na het laatste blok, min 0,5% (of 1% of 3%, als je dat kiest). Zo kan niemand met nepopdrachten je minimum omlaag duwen.
- Een ruil die de prijs meer dan 1% verschuift, en liquiditeit toevoegen, vragen eerst een extra vinkje.

### Een pool starten

Je kiest eerst de prijs, bijvoorbeeld 1 VGLM = 1 000 stuks. Daarna vul je één kant in, en de extensie rekent de andere uit. Zo klopt de verhouding altijd met je prijs.

### De pool vastzetten

Je kunt je aandelen vastzetten tot een datum. Het scherm toont meteen hoeveel tokens en hoeveel VGLM dat nu zijn. Dat verschuift bij elke ruil; je aandelen niet. Niemand kan het slot vroeger openen. Doe je het niet, dan krijgt je token een waarschuwing. Zie [09-rugpulls.md](09-rugpulls.md).

### Wat je nu kunt gebruiken

Gemijnde munten kun je pas na 720 blokken uitgeven. Ze tellen wel al mee in je saldo. Heb je zulke munten, dan toont de wallet sinds 0.11.1 onder je saldo hoeveel je nu kunt gebruiken, hoeveel nog moet wachten en bij welk blok het volgende deel klaar is. Munten waarmee je stemt, tellen niet mee bij wat je nu kunt gebruiken.

In één betaling passen hoogstens 25 ontvangsten. Wil je na het minen een groter bedrag uitgeven, voeg dan eerst kleine bedragen samen bij Settings.

### Je saldo

Onder elk vak waar je een bedrag typt, staat hoeveel je hebt. Bij tokens vult "Alles" het hele aantal in.

### De berekening

Bij ruilen, een pool starten en liquiditeit toevoegen loopt een berekening mee terwijl je typt: de prijs in beide richtingen, wat je krijgt en hoeveel de prijs verschuift. Ze is afgerond. De precieze getallen staan op het scherm "Klopt dit?", berekend met de pool van dat moment.

### Ruilsites met een eigen kost

Een ruilsite mag een kost vragen: zie [06-ruilsite.md](06-ruilsite.md).

**Een site toelaten:** open de extensie op die site, kies Instellingen, dan "Toegestane sites" en "Toestaan". Je browser vraagt het je ook. Herlaad daarna de pagina. Met "Intrekken" stopt het meteen, ook op pagina's die nog openstaan.

**Wat je ziet voor je ondertekent:** welke site het vraagt, het percentage, het bedrag in VGLM en het adres dat de kost krijgt. "Verwacht" en "minstens" zijn na aftrek van alle kosten.

**Wat een site niet kan:**

- meer dan 1% vragen. Zo'n verzoek wordt genegeerd, en de keten weigert het ook;
- zich voordoen als een andere site: het adres komt van de browser;
- meer dan 10 VGLM vragen om een token te starten;
- de prijs bepalen: die haalt de extensie bij je eigen server;
- iets laten ondertekenen zonder jouw klik en je wachtwoord.

Ruilen vanuit de extensie zelf heeft geen sitekost.

Bij het starten van een token kun je een tekst erbij schrijven. Alleen de maker kan die later veranderen: open je token en kies **Change the text**. Uitleg staat in `06-ruilsite.md`.

Klopt er iets niet bij het starten, dan zegt de wallet sinds 0.11.2 wat er mis is. Bij te veel tokens staat erbij hoeveel tokens of cijfers na de komma wel kunnen.

### Tokens verbranden

Sinds 0.11.2 heeft elk token een knop **Burn**. Je kiest hoeveel, vinkt aan dat het voor altijd weg is, en ondertekent. De tokens gaan dan naar het burn-adres. Dat werkt ook voor aandelen in een pool: dat deel van de pool blijft er dan voor altijd in.

- Het burn-adres is het getal nul (32 bytes), geschreven als adres: `tvglm1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqpamr2k`. Een gewoon adres is de SHA-256 van een script met een sleutel. Niemand kan een script vinden dat precies nul oplevert, en iedereen kan zien dat het adres niet uit een sleutel komt.
- De regels van de keten zijn niet veranderd. Voor de keten is het een gewoon adres, en alle stuks blijven bestaan. De site telt wat er staat en noemt dat verbrand.
- Bij elke verbranding gaat 0,00012 VGLM mee, zoals bij elke uitgang met tokens. Dat is ook weg.
- Bij gewoon versturen weigert de wallet dit adres, ook voor VGLM.
- Een website kan het scherm om te verbranden niet openen.

### Automatisch vergrendelen

Sinds 0.11.4 gaat de wallet op slot als je hem niet gebruikt, en als je de browser sluit. Daarna heb je je wachtwoord nodig om je saldo, adressen en betalingen te zien. Ook na het bijwerken vraagt ze het een keer.

- Bij Settings kies je per wallet: na 5 minuten, 15 minuten (standaard), 1 uur of nooit.
- **Lock now** bovenaan sluit meteen al je wallets, in alle vensters. Staat een wallet op "nooit", dan is ze na het herstarten van de browser weer open.
- Elke wallet heeft een eigen slot, want elke wallet heeft een eigen wachtwoord.
- Een venster gaat nooit op slot terwijl het ondertekent of verstuurt.
- Voor een betaling blijft je wachtwoord altijd nodig. Je sleutels zijn dus nooit open tussen twee betalingen door.

**Grens:** dit slot houdt meekijkers tegen, niet iemand die de bestanden van je browser kan lezen. Je sleutels staan daar versleuteld, maar je adressen niet, en met je adressen is je saldo op te zoeken. Vergrendel daarom ook je computer als je weggaat.

### Een nieuwe versie

Chrome werkt een extensie van buiten de winkel op Windows en Mac niet vanzelf bij. Sinds 0.11.3 staat er een melding op het eerste scherm als de server een nieuwere wallet aanbiedt.

- De server leest het nummer uit het zipbestand, en alleen als de lijst met downloads ondertekend is.
- De wallet haalt zelf niets op en voert niets uit. Ze toont het nummer en een link naar de pagina `/join` van de server die je zelf hebt ingesteld.
- Liegt een server, dan zie je hooguit een melding te veel of te weinig. Controleer een download altijd met de handtekening.
- Je eigen versie staat onderaan bij de instellingen.

### Stemmen: alleen als er een stemming loopt

In 0.11.2 was stemmen uit de extensie. Sinds 0.11.3 kan het weer, maar de knop **Vote** is er alleen zolang een stemming over de tokenkost loopt of een adviesvraag open staat, tot er geteld is. Daarna verdwijnt hij vanzelf. De server zegt of er iets loopt. Liegt die, dan zie je hooguit een knop te veel of te weinig.

- Loopt er maar één adviesvraag, dan opent de knop die vraag meteen.
- Munten die stemmen, gebruikt de wallet niet voor andere betalingen tot er geteld is. Je kunt je stem altijd intrekken.
- Meer hierover staat in `08-stemmen.md`.

**Voor makers van een ruilsite:** geef een knop het attribuut `data-vigilum="ask=buy&token=<kenmerk>&amount=4&site=<adres>&rate=20"`. `rate=20` is 0,20%. Bij `ask=sell` werkt het ook. Zonder `site` en `rate` is er geen kost. Een knop om een token te starten: `ask=launch`, of `ask=launch&site=<adres>&fee=540000000` voor 5,4 VGLM. Is de extensie actief, dan heeft `<html>` het attribuut `data-vigilum-wallet="1"`.

**Grens:** de prijs komt van de server. Een oneerlijke server kan een foute prijs tonen, en dan teken je een te laag minimum. De extensie kan dat niet
merken, want ze controleert de blokken niet zelf. Gebruik voor grote ruilen je eigen node en server.

## Wat je moet weten

- De server ziet welke adressen bij elkaar horen, en je IP-adres. Draai voor de meeste privacy je eigen node en server.
- Wie je computer beheerst of een virus erop zet, kan je wachtwoord afluisteren. Geen enkele browserwallet beschermt daartegen.
- Een browser kan geheugen niet gegarandeerd wissen.
- Eén betaling gebruikt maximaal 25 ontvangsten, omdat handtekeningen groot zijn. Heb je er meer, bijvoorbeeld van het minen? Kies **Kleine bedragen samenvoegen** op het eerste scherm. De wallet stuurt ze dan naar jezelf, als enkele grote bedragen.
  - Kosten: ongeveer 0,0095 VGLM per 25 ontvangsten. Je ziet ze voor je ondertekent.
  - Privacy: daarna kan iedereen zien dat die ontvangsten van dezelfde persoon zijn.
  - Hoogstens 500 ontvangsten per keer, met één keer je wachtwoord. Wacht daarna op een blok. Heb je er meer, doe het dan nog eens.
  - Munten die stemmen of tokens dragen, blijven staan. Ontvangsten die minder waard zijn dan hun kosten ook.
- Gebruik dezelfde 24 woorden liever niet tegelijk in twee wallets: ze kunnen dan hetzelfde adres uitdelen.

## Testen

`node contrib/vigilum/extension/test.mjs build/extension` (Node.js 22 of nieuwer) test de berekeningen.

`contrib/vigilum/extension/test-chain.mjs` test de wallet met een echte node (regtest) en explorer; bovenaan het bestand staat hoe. Zestien tests, ook of een snellere betaling vooraan in het blok komt:
token starten, versturen, elke soort opdracht met precies de berekende uitkomst, andere opdrachten in hetzelfde blok, de kost van een site bij een ruil en bij een tokenstart, een grens die niet
gehaald wordt, een server die op vijf manieren liegt, vreemde tokengegevens, een slot van begin tot eind, valse sloten, kleine bedragen samenvoegen (ook als dat halverwege stopt), en herstellen met 24 woorden.

Uitgevoerd op 25 december 2026 en aangevuld op 27 december (Edge 159), met echte browsers en een node op dezelfde computer:

| Wat | Chrome | Edge | Firefox 162 |
|---|---|---|---|
| Wallet maken, betalen, herstellen, 24 woorden | ja | op 24 december | op 24 december |
| Ruilen vanaf de aparte ruilsite | ja | ja | ja |
| Token en pool starten, liquiditeit ophalen | ja | ja | nee |
| Token starten met 5,4 VGLM voor de site | ja | ja | alleen het scherm |
| Script klikt op de knop: geweigerd | ja | ja | ja |
| Vreemd verzoek, nepopdracht in de wachtrij, HTML in een tokennaam | ja | ja | nee |
| Kost van een ruilsite: tonen, ondertekenen, precies zo betaald | ja | ja | ja |
| Site zonder toestemming doet niets | ja | nee | ja |
| Site toelaten en weer intrekken | nee | nee | ja |
| Pool vastzetten, labels, te vroeg openen, terughalen | ja | ja | nee |
| Kopen uit een losse pool vraagt een vinkje | ja | ja | nee |
| Saldo onder elk vak, en "Alles" | ja | ja | nee |
| Meer dan 1%, halve velden, vals siteadres: genegeerd | ja | ja | nee |
| Adviesvraag beantwoorden, vervangen, intrekken en de uitslag (26 december) | ja | ja | nee |
| Kleine bedragen samenvoegen | ja | ja | nee |

De test in Firefox vond een echte fout: Firefox geeft een extensie toegang tot heel `localhost`, ook als ze maar één pagina vraagt. Daarom telt een site nu pas mee als ze in je eigen lijst staat én de browser toestemming heeft.

Voor de sitekost zijn er drie fouten ingebouwd: de kost niet meebetalen, scripts laten klikken, en ingetrokken sites toch toelaten. De tests vonden ze alle drie.

Als eerdere proef zijn er twee fouten ingebouwd: scripts laten klikken, en het minimum uit de wachtrij halen. De tests vonden ze allebei. Bij de tweede
zakte het minimum door een nepopdracht van 434 naar 18 tokens. Daarom volgt het nu alleen uit het laatste blok.

**Nog niet getest:** Brave, en een server op het echte internet. De tests openen het scherm van de extensie in een tabblad, in een browser zonder venster.
