# Tokens en DEX: ontwerp (stap 1)

Stand: voorstel van 24 december 2026. **Er is nog niets van gebouwd.** De cijfers komen uit een model:
`contrib/vigilum/dex-simulation.py`. Het is geen audit en geen meting op een echt netwerk.

## Kort

- Tokens, pools en ruilen worden vaste functies van de chain. Er komen geen vrije smart contracts.
- Elke pool is VGLM met één token. Alle ruilen in een blok krijgen dezelfde prijs.
- Snellere swaps: voorstel **20 seconden per blok** in plaats van 60, en een verwachte uitkomst op het scherm zodra het netwerk de ruil ziet.
- $LEX komt later. Dat token staat op Cronos en heeft een brug nodig.

## 1. Snelheid

Een ruil is pas echt gebeurd als hij in een blok staat. Drie manieren om dat sneller te maken:

| Manier | Snelheid | Oordeel |
|---|---|---|
| Eén centrale computer die de volgorde bepaalt, zoals Arbitrum | minder dan 1 s | Afgeraden: die computer kan stoppen, weigeren of voordringen. Dat past niet bij "iedereen mag minen". |
| Kortere bloktijd | 20 s gemiddeld | **Voorstel** |
| Verwachte uitkomst tonen voor het blok er is | enkele seconden | **Voorstel**, maar het is een voorspelling en geen zekerheid |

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

**Nadelen van 20 seconden**

- Een nieuwe node moet drie keer zoveel blokkoppen met RandomX controleren: ongeveer 12 tot 18 uur rekentijd op één kern per jaar geschiedenis, in plaats van 4 tot 6.
- De echte verspreidingstijd is niet gemeten. Alles draait nog op één computer. De bloktijd ligt dus pas vast na een test over het echte internet.

**Wat mee verandert:** alles wat in blokken telt, gaat keer drie, en per blok gedeeld door drie. De beloning per blok wordt ongeveer
1,54 VGLM, de reorg-grens 180 blokken, nieuwe munten staan 720 blokken vast en een blok mag 1,33 MB groot zijn.
In tijd blijft het gelijk. Het maximum van 54 000 000 en de 54 jaar blijven gelijk. Het testnet begint opnieuw vanaf blok 0.

### Verwachte uitkomst

De wallet berekent uit de wachtende ruilen wat je waarschijnlijk krijgt en toont dat als "verwacht". Het bedrag kan nog veranderen,
maar nooit onder het minimum dat je zelf ondertekende. Wordt dat minimum niet gehaald, dan krijg je je inleg terug, min de netwerkkost.

## 2. Tokens

- Iedereen kan een token starten. Er is geen voorrang en geen lijst van goedgekeurde tokens.
- Een token heeft een vast maximum, dat bij de start volledig wordt gemaakt. Bijmaken kan daarna niet.
- Het kenmerk van een token is de ID van de betaling waarmee het gestart is. Namen zijn **niet uniek**; wallet en website tonen daarom altijd het kenmerk.
- Een start kost een vaste som in VGLM, tegen spam. Die gaat naar de kostenpot, zoals andere kosten. Het bedrag is nog te kiezen.
- Een node controleert bij elke betaling: per token gaat er precies evenveel uit als in.
- Oude wallets mogen tokens nooit per ongeluk als kost weggeven: een betaling die tokens uitgeeft zonder ze door te geven, is ongeldig.

## 3. Pools

- Er is hooguit één pool per token, altijd tegen VGLM. Wie de eerste liquiditeit geeft, bepaalt de startprijs.
- De eerste 1 000 kleinste aandelen blijven voor altijd vast. Zo kan niemand een pool leeghalen en de volgende gever bedriegen met afronding.
- Een ruil kost 0,30%, volledig voor de gevers van liquiditeit. Er gaat niets naar de makers van Vigilum.
- **Prijs.** Met `x` VGLM en `y` tokens in de pool, en `a` VGLM en `b` tokens die in dit blok geruild worden, is de prijs voor iedereen `(x + a) / (y + b)`. Dan blijft `x × y` gelijk, wat er ook geruild wordt. Afronden gebeurt altijd in het voordeel van de pool.
- Haalt een ruil zijn minimum niet, dan valt hij weg en wordt de prijs opnieuw berekend, tot alles klopt.
- Liquiditeit toevoegen en weghalen gebeurt na de ruilen van dat blok.
- De opbrengst van een ruil wordt een gewone munt op je adres, met de waarde die het blok bepaalt. Je kunt ze dus pas uitgeven als de ruil in een blok staat.
- De VGLM in pools telt mee in de uitgegeven munten. De controle "nooit meer dan 54 miljoen" blijft gelden.

## 4. Aanvallen (model)

240 000 willekeurige blokken met samen meer dan een miljoen ruilen: de pool verloor nooit waarde, niemand kreeg minder dan zijn minimum,
de volgorde binnen het blok maakte niets uit, en een ruil opsplitsen leverde niets op.

**Voordringen** (een aanvaller koopt vlak voor jou en verkoopt vlak na jou). Pool van 100 000 VGLM, grens van de koper 1%:

| Koop | Gewone DEX | Alles in hetzelfde blok | Miner houdt je ruil één blok tegen |
|---:|---:|---:|---:|
| 500 VGLM | 1,96 | 0 | 0 |
| 1 000 VGLM | 6,92 | 0 | 3,88 |
| 5 000 VGLM | 47,49 | 0 | 45,27 |

(winst van de aanvaller, in VGLM)

Eén prijs per blok stopt dus de gewone aanval, maar **niet volledig die van een miner** die je ruil bewust tegenhoudt. Bij grote ruilen
in een kleine pool is dat bijna even erg als elders. Daarom:

- de wallet stelt standaard een krappe grens in (voorstel 0,5%);
- de wallet waarschuwt als een ruil meer dan 1% van de pool is, en stelt voor hem te spreiden.

**Wat dit ontwerp niet oplost**

- Gevers van liquiditeit kunnen verlies maken als de prijs verschuift, ook zonder aanval.
- Wie de meeste tokens heeft, kan ze verkopen en de pool bijna leegtrekken ("rug pull"). De website kan alleen tonen wie hoeveel bezit.
- Nagemaakte tokens zijn niet tegen te houden, alleen te herkennen aan het kenmerk.
- Een aanval met de meerderheid van de rekenkracht kan ook ruilen terugdraaien.
- Er is geen onafhankelijke audit. Dit is de meest risicovolle uitbreiding tot nu toe.

## 5. Juridisch, na te kijken door een jurist vóór mainnet

Volledig gedecentraliseerde diensten vallen buiten MiCA, maar dat wordt per geval beoordeeld. Een token op een DEX zetten kan een
openbaar aanbod zijn ([ESMA](https://www.esma.europa.eu/node/222469)). Ook wie alleen de website van een DEX aanbiedt, kan onder regels vallen.

## 6. Stappen, telkens met akkoord

1. Ontwerp en simulatie (dit document).
2. Nieuwe bloktijd, en tokens in de chain: starten, versturen, ontvangen, met tests.
3. Pools en ruilen in de chain, met tests, fuzzing en nagebootste aanvallen.
4. DEX-pagina, ondertekenen met de extensie, en de eerste pool met **testmunten**.
