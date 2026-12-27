# Tokens en DEX

Stand op 25 december 2026:

- **Gebouwd en getest (stap 2 tot 4):** blokken van 20 seconden, snellere verspreiding, tokens, pools, ruilen, de ruilsite, ondertekenen met de extensie, en een eerste pool met testmunten.
- **Alleen op het eigen testnet.** Er is niets online gezet.

Er is geen onafhankelijke audit.

## Kort

- Tokens, pools en ruilen worden vaste functies van de chain. Er komen geen vrije smart contracts.
- Elke pool is VGLM met één token. Alle ruilen in een blok krijgen dezelfde prijs.
- Snellere swaps: **20 seconden per blok** in plaats van 60, en een verwachte uitkomst op het scherm zodra het netwerk de ruil ziet.
- $LEX komt later. Dat token staat op Cronos en heeft een brug nodig.

## 1. Snelheid

Een ruil is pas echt gebeurd als hij in een blok staat. Drie manieren om dat sneller te maken:

| Manier | Snelheid | Oordeel |
|---|---|---|
| Eén centrale computer die de volgorde bepaalt, zoals Arbitrum | minder dan 1 s | Afgeraden: die computer kan stoppen, weigeren of voordringen. Dat past niet bij "iedereen mag minen". |
| Kortere bloktijd | 20 s gemiddeld | **Gekozen en gebouwd** |
| Verwachte uitkomst tonen voor het blok er is | enkele seconden | **Gebouwd**, maar het is een voorspelling en geen zekerheid |

### Bloktijd (model)

Verloren blokken, als een blok er 1, 2 of 4 seconden over doet om bij iedereen te zijn:

| Bloktijd | 1 s | 2 s | 4 s | Rekenkracht voor een aanval (bij 2 s) | 95% van de ruilen klaar binnen |
|---:|---:|---:|---:|---:|---:|
| 60 s | 1,5% | 2,9% | 5,5% | 49,3% | 180 s |
| 30 s | 2,9% | 5,5% | 10,6% | 48,6% | 90 s |
| **20 s** | 4,2% | 8,1% | 15,0% | 47,9% | 60 s |
| 15 s | 5,5% | 10,6% | 19,0% | 47,2% | 45 s |
| 10 s | 8,1% | 15,0% | 25,6% | 45,9% | 30 s |
| 5 s | 15,0% | 25,6% | 39,7% | 42,7% | 15 s |

Onder 20 seconden gaat snel meer werk verloren en krijgen grote miners een voordeel: bij 5 s en 4 s vertraging haalt
een miner met 30% van de kracht 37,5% van de blokken.

### Gemeten: hoe snel is een blok bij iedereen?

Het model hierboven gaat uit van 1 tot 4 seconden. `contrib/vigilum/measure-spreading.py` meet het met de echte software: elke node krijgt
een eigen netwerk waarin elk pakketje vertraging heeft en de uploadsnelheid begrensd is.

Gemeten op 25 december 2026, op één pc met 8 nodes. "Dubbel werk" is hoeveel blokken er bij 20 seconden verloren gaan omdat twee miners tegelijk een blok vinden:

| Wat | Gewoon internet: gemiddeld / laatste node | Dubbel werk | Traag internet: gemiddeld / laatste node | Dubbel werk |
|---|---:|---:|---:|---:|
| Leeg blok | 0,19 s / 0,27 s | 1,0% | 0,35 s / 0,52 s | 1,7% |
| Vol blok (1,28 MB) | 0,17 s / 0,24 s | 0,8% | 0,32 s / 0,48 s | 1,6% |
| Vol blok met betalingen die niemand kent | 3,19 s / 4,55 s | 14,7% | 4,76 s / 7,80 s | 21,2% |
| Eén betaling (3,9 kB) | 2,3 s / 4,3 s | | | |

Gewoon is 100 ms vertraging per richting en 20 Mbit/s upload, traag is 200 ms en 10 Mbit/s. De controle van het echte
bewijs van werk (RandomX) kost per blok ongeveer 0,04 s extra (gemeten met 6 nodes). De derde regel is op maar 2 blokken gemeten en verschilt per keer.

Waarom gaat een vol blok zo snel? De nodes kennen de betalingen al. Ze sturen elkaar alleen een korte lijst, en geven die door vóór ze
elke betaling in het blok gecontroleerd hebben. Dat zit al in Bitcoin en werkt hier ook. Alleen een blok vol betalingen die niemand kent,
gaat traag. Een miner die dat doet, heeft daar zelf last van: zijn blok verliest vaker.

**Wat we zelf versneld hebben**

| Wat | Eerst | Nu |
|---|---|---|
| Betaling doorgeven aan buren | na gemiddeld 2 tot 5 s | na gemiddeld 0,5 tot 1 s |
| Betaling is bij alle nodes (gemeten) | 8,1 s gemiddeld | 2,3 s gemiddeld |
| Miner stapt over op een nieuw blok | kijkt elke 0,25 s | kijkt elke 0,05 s |
| Grens voor betalingen doorgeven | 20 kB/s, minder dan er in de blokken past | 200 kB/s |

De prijs van sneller doorgeven: wie zelf met heel veel nodes verbonden is, kan iets beter raden waar een betaling vandaan komt.

**Nadelen en grenzen**

- Dubbel werk is nooit nul. Vinden twee miners tegelijk een blok, dan verliest er één zijn beloning. Er gaan geen munten van gebruikers verloren: betalingen uit het verloren blok komen in een volgend blok.
- Een nieuwe node moet drie keer zoveel blokkoppen met RandomX controleren: ongeveer 13 uur rekentijd op één kern per jaar geschiedenis. Meer kernen helpen.
- **Het echte internet is niet gemeten.** Daar zijn meer nodes, trage verbindingen en storingen. De bloktijd staat dus pas vast na een test met anderen, vóór mainnet.

**Wat mee veranderde:** alles wat in blokken telt, gaat keer drie, en per blok gedeeld door drie. De beloning is 1,53866842 VGLM per blok
in jaar 1, de reorg-grens 180 blokken, nieuwe munten staan 720 blokken vast en een blok mag 1.333.333 bytes groot zijn.
In tijd blijft het gelijk. Het maximum van 54 000 000 en de 54 jaar blijven gelijk.

### Verwachte uitkomst

De wallet berekent uit de wachtende ruilen wat je waarschijnlijk krijgt en toont dat als "verwacht". Het bedrag kan nog veranderen,
maar nooit onder het minimum dat je zelf ondertekende. Wordt dat minimum niet gehaald, dan krijg je je inleg terug, min de netwerkkost.
De ruilsite en de extensie tellen wachtende ruilen mee. `getpool` kijkt alleen naar de pool na het laatste blok.

## 2. Tokens

- Iedereen kan een token starten. Er is geen voorrang en geen lijst van goedgekeurde tokens.
- Een token heeft een vast maximum, dat bij de start volledig wordt gemaakt. Bijmaken kan daarna niet.
- Het kenmerk van een token volgt uit de eerste munt die de start uitgeeft. Een munt kan maar één keer weg, dus niemand kan hetzelfde kenmerk nog eens maken.
- Symbolen (1 tot 10 hoofdletters en cijfers) en namen (tot 40 gewone tekens) zijn **niet uniek**. Kijk altijd naar het kenmerk. Letters uit andere alfabetten zijn verboden, omdat ze op gewone letters kunnen lijken.
- Een start kost **10 VGLM**, tegen spam. Dat gaat naar de kostenpot, zoals andere kosten. Vanaf het tweede jaar kunnen houders daarover stemmen: zie [08-stemmen.md](08-stemmen.md).
- Een token heeft hooguit 8 decimalen en hooguit 10^18 kleinste eenheden.

**Hoe het werkt** (`src/consensus/token.h`)

    <kenmerk (32 bytes) en aantal (8 bytes)> OP_DROP  OP_0 <hash van het script van de eigenaar>

- Het aantal staat in het slot van de munt zelf. Elke handtekening beschermt het dus vanzelf, en de databank en de blokken houden hun vorm.
- Voor elke betaling telt een node per token: wat erin gaat, komt er precies weer uit. Te veel **en** te weinig is ongeldig. Oude software kan tokens dus nooit per ongeluk weggooien.
- Alleen een start mag tokens maken, precies het aantal dat in de beschrijving staat. Een miner kan er in zijn beloning geen maken.
- Een munt met tokens heeft geen gewoon adresveld. Explorer en extensie zien ze daardoor niet aan voor gewone VGLM.
- Ruilen in één betaling kan nu al: twee mensen tekenen samen "jouw tokens voor mijn VGLM". Beide gebeuren, of geen van beide.

Opdrachten: zie [01-wallet.md](01-wallet.md).

### Later: betaalkanalen, zoals Lightning

Getest: de scripts van nu zijn genoeg om later kanalen te bouwen. Dat zijn een slot voor twee eigenaars, een straf voor wie een oude stand
gebruikt, en een betaling die een geheim en een tijdslot nodig heeft. Dat werkt ook voor tokens. Er hoeft dus later geen regel van de chain
voor te veranderen. **De kanalen zelf bestaan nog niet.** Zo'n handtekening is groot: een kanaal samen sluiten kost ongeveer 7,7 kB.

## 3. Pools

- Er is hooguit één pool per token, altijd tegen VGLM. Wie de eerste liquiditeit geeft, bepaalt de startprijs.
- Niemand heeft een sleutel van een pool. Alleen de regels van de chain kunnen hem veranderen.
- De eerste 1 000 kleinste aandelen blijven voor altijd vast. Zo kan niemand een pool leeghalen en de volgende gever bedriegen met afronding.
- Een ruil kost 0,30%, volledig voor de gevers van liquiditeit. Er gaat niets naar de makers van Vigilum. Een site kan daarnaast een eigen kost vragen: zie [06-ruilsite.md](06-ruilsite.md).
- **Prijs.** Met `x` VGLM en `y` tokens in de pool, en `a` VGLM en `b` tokens die in dit blok geruild worden (na de 0,30%), is de prijs voor iedereen `(x + a) / (y + b)`. Dan blijft `x × y` gelijk, wat er ook geruild wordt. Afronden gebeurt altijd in het voordeel van de pool.
- Aandelen in een pool zijn zelf ook tokens. Je kunt ze dus versturen.

### Hoe het werkt (`src/consensus/pool.h`)

1. **Opdracht.** Wie wil ruilen, betaalt in een munt met een opdracht erop: wat je geeft, wat je minstens terug wilt, en je adres. Jouw handtekening beschermt dat allemaal.
2. **Afrekening.** Een blok met opdrachten eindigt met één extra transactie. Die betaalt alle uitkomsten uit. Ze heeft geen handtekening, want **elke node berekent haar zelf** en weigert het blok als er iets afwijkt. Een miner kan er dus niets aan kiezen.
3. **Terug.** Kan een opdracht niet binnen jouw grens, dan komt alles in hetzelfde blok terug, behalve de netwerkkost. Een opdracht blijft nooit hangen.

Een pool is een gewone munt in de databank van de node, op een vaste plaats. Daardoor werken terugdraaien, herstarten en opnieuw opbouwen zoals bij alle munten.

- Je opbrengst kun je uitgeven zodra de ruil in een blok staat, niet eerder.
- Per betaling is er hooguit één opdracht. Wie een opdracht geeft, betaalt ook voor haar plaats in de afrekening (ongeveer 0,000038 VGLM extra).
- De VGLM in pools telt mee in de uitgegeven munten. De controle "nooit meer dan 54 miljoen" blijft gelden.

### Wie gaat voor als niet alles past?

Eerst de ruil met de ruimste grens. Een ruil doet alleen mee als hij en iedereen die al meedoet, hun minimum nog krijgen.

Mijn eerste model deed het anders: alles tegelijk meetellen en dan laten wegvallen wat niet lukt. Dat had een zwakte. Een reusachtige
nepopdracht met een onmogelijk minimum duwde eerlijke ruilen uit het blok en kreeg daarna zelf alles terug. Dat kan nu niet meer: een opdracht
die niet doorgaat, neemt nooit de plaats van een andere in.

Een grens blijft: twee ruilen die alleen sámen kunnen, omdat ze geen enkele speling laten, vallen allebei weg.

Opdrachten: zie [01-wallet.md](01-wallet.md).

### Ruilsite en explorer

Ruilen gebeurt op een aparte site: zie [06-ruilsite.md](06-ruilsite.md). De explorer toont per token alle adressen met dat token (één persoon kan er meer hebben), alle transacties, de prijs en de pool. Tekenen gebeurt in de
extensie: zie [04-extensie.md](04-extensie.md). De volgorde van de lijst is hoeveel VGLM er in de pool zit; dat is geen aanbeveling.
Eén persoon kan zijn tokens over veel adressen spreiden. De lijst van bezitters toont dus het kleinste deel dat iemand kan hebben, niet het grootste.

**Kleine munten.** Een betaling kan hooguit ongeveer 25 munten samenvoegen, omdat handtekeningen groot zijn. Een miner met honderden
beloningen van 1,54 VGLM kan dus geen 500 VGLM in één keer in een pool leggen. Voeg ze eerst samen met `sendall`, in groepen van 25.

**Eerste pool op het eigen testnet:** TEST (kenmerk `1ae086d3…f201ba`), gestart met 500 VGLM en 500 000 TEST.

## 4. Aanvallen

**Nagebootst met echte nodes** (`feature_vigilum_pools.py`). Al deze pogingen worden geweigerd:

- een miner verandert, vervalst, verplaatst, verdubbelt of vergeet de afrekening;
- een miner zet een afrekening van een ouder blok in het nieuwe, of maakt er een zonder opdrachten;
- iemand geeft een pool of een opdracht uit met een gewone betaling;
- iemand verandert de grens of het adres in een opdracht;
- iemand belooft tokens die hij niet heeft.

**Fouten die de tests in mijn eerste versie vonden, en die nu hersteld zijn**

| Fout | Gevolg als die was blijven staan |
|---|---|
| Een valse afrekening midden in een blok sloeg alle controles over | **Ernstig:** een miner had munten kunnen maken, en een node kon stoppen |
| De wallet zag twee uitbetalingen uit dezelfde pool als dubbel uitgegeven | Verkeerd saldo |
| Munten die terugkwamen, zaten bij de tokens verstopt | Leek op verlies |
| De explorer kende de vaste plaats van een pool niet | Explorer stopt |

Dat zulke fouten gevonden worden, is goed. Het bewijst niet dat er geen andere meer zijn.

**Willekeurige invoer.** Ongeveer 290 000 fuzzrondes op ruilen en afrekeningen, zonder fout. Daarna zijn er met opzet 8 fouten in de regels gezet, zoals verkeerd afronden, aandelen te veel uitbetalen en een
grens overslaan. De tests vonden ze alle 8.

**Model.** 120 000 willekeurige blokken: de pool verloor nooit waarde, niemand kreeg minder dan zijn minimum, de volgorde binnen het blok
maakte niets uit, en een ruil opsplitsen leverde niets op.

**Voordringen** (een aanvaller koopt vlak voor jou en verkoopt vlak na jou). Pool van 100 000 VGLM, grens van de koper 1%:

| Koop | Gewone DEX | Alles in hetzelfde blok | Miner houdt je ruil één blok tegen |
|---:|---:|---:|---:|
| 500 VGLM | 1,96 | 0 | 0 |
| 1 000 VGLM | 6,92 | 0 | 3,88 |
| 5 000 VGLM | 47,49 | 0 | 45,27 |

(winst van de aanvaller, in VGLM)

Eén prijs per blok stopt dus de gewone aanval, maar **niet volledig die van een miner** die je ruil bewust tegenhoudt. Bij grote ruilen
in een kleine pool is dat bijna even erg als elders. Daarom:

- de wallet laat de uitkomst standaard hooguit 0,5% slechter worden;
- de wallet weigert een ruil die de prijs meer dan 1% verschuift, tot je zelf een minimum opgeeft.

**Wat dit niet oplost**

- Een miner kan een opdracht weglaten of uitstellen, zoals elke betaling.
- Een opdracht die niet doorgaat, kost toch de netwerkkost.
- VGLM in een pool kan in jaar 55 tot 59 de airdrop niet claimen. Haal ze er dan eerst uit.
- Gevers van liquiditeit kunnen verlies maken als de prijs verschuift, ook zonder aanval.
- Wie de meeste tokens heeft, kan ze verkopen en de pool bijna leegtrekken ("rug pull"). De website kan alleen tonen wie hoeveel bezit.
- Nagemaakte tokens zijn niet tegen te houden, alleen te herkennen aan het kenmerk.
- Een aanval met de meerderheid van de rekenkracht kan ook ruilen terugdraaien.
- Er is geen onafhankelijke audit. Dit is de meest risicovolle uitbreiding tot nu toe.

## 5. Juridisch, na te kijken door een jurist vóór mainnet

Volledig gedecentraliseerde diensten vallen buiten MiCA, maar dat wordt per geval beoordeeld. Een token op een DEX zetten kan een
openbaar aanbod zijn ([ESMA](https://www.esma.europa.eu/node/222469)). Ook wie alleen de website van een DEX aanbiedt, kan onder regels vallen.

## 6. Stappen, telkens met akkoord

1. Ontwerp en simulatie. **Klaar.**
2. Nieuwe bloktijd, en tokens in de chain: starten, versturen, ontvangen, met tests. **Klaar.**
3. Pools en ruilen in de chain, met tests, fuzzing en nagebootste aanvallen. **Klaar.**
4. DEX-pagina, ondertekenen met de extensie, en de eerste pool met **testmunten**. **Klaar.**
