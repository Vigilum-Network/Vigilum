# Vigilum (VGLM), "the Arctic chain": ontwerpdocument fase 0

Versie 0.6, 24 december 2026. Status: **goedgekeurd op 24 december 2026**. Fase 1 tot en met 5 zijn gebouwd; zie hoofdstuk 16.

> Vigilum is niet geauditeerd. Dit document bevat geen belofte over koers of rendement. Bedragen in dollar zijn rekenvoorbeelden.

## 1. Samenvatting

Het plan is bouwbaar, maar vier eisen botsen met elkaar of met de praktijk.

| # | Probleem | Mijn voorstel |
|---|---|---|
| 1 | **Miners krijgen 54 jaar niets voor het opnemen van transacties.** Een leeg blok levert hen evenveel op en verspreidt sneller. Dat ondermijnt je doel van hoge doorvoer. | De verplichte minimumkost gaat volledig naar de pot. Wat iemand vrijwillig extra betaalt, gaat naar de miner. |
| 2 | **Quantumveilige handtekeningen zijn groot.** Een gewone transactie is ongeveer 15 tot 19 keer groter dan bij klassieke handtekeningen. Realistisch is 9 tot 17 transacties per seconde, niet honderden. | Blokken van 1,33 MB per 20 seconden, en later een compacter schema of een tweede laag. |
| 3 | **Een kleine CPU-chain is goedkoop aan te vallen.** Dit is het grootste risico van het project. Het is te beperken, niet op te lossen. | Een eigen RandomX-variant, een grens op het terugdraaien van blokken, en lange wachttijden bij grote bedragen. |
| 4 | **In jaar 55 valt het inkomen van miners sterk terug**, tenzij het netwerk dan zeer druk is. | Nu vastleggen dat dit een open risico is. Alternatieven staan in hoofdstuk 5. |

Hoofdstuk 13 toont de genomen beslissingen.

## 2. Woordenlijst

- **Node**: een computer die de hele chain controleert.
- **Miner**: een computer die nieuwe blokken maakt en daarvoor beloond wordt.
- **Hashrate**: de totale rekenkracht van alle miners.
- **Consensusregels**: regels die elke node afdwingt. Een blok dat ze breekt, wordt geweigerd.
- **UTXO**: een "muntstuk" op de chain. Je saldo is de som van je muntstukken.
- **Orphan**: een geldig blok dat vervalt omdat een ander blok net sneller was.
- **Reorg**: het terugdraaien van recente blokken omdat er een zwaardere keten opduikt.
- **Bridge**: een systeem dat munten op de ene chain vastzet en op een andere een vervanger uitgeeft.

## 3. Basis en software

| Onderdeel | Keuze | Reden |
|---|---|---|
| Basis | **Bitcoin Core 32.1** (28 oktober 2026) | De nieuwste stabiele reeks. Versie 31.3 kwam later uit, maar is onderhoud op een oudere reeks. |
| Mining | **RandomX 2.0.1**, met eigen instellingen | RandomX v2 past beter bij moderne CPU's. De makers raden zelf een unieke configuratie aan tegen gehuurde rekenkracht. |
| Handtekeningen | **ML-DSA-44** via **mldsa-native 2.1.0** | Zie hieronder. |
| Bouwomgeving | Ubuntu 24.04 LTS in WSL2 | Al geïnstalleerd op je pc. |

**Eerlijk over "geauditeerd":**

- RandomX **v1** kreeg in 2019 vier onafhankelijke audits. Voor **v2** heb ik er geen gevonden. v1 kan ook: dat heeft meer bewezen staat van dienst, maar past iets minder goed bij nieuwe CPU's.
- Voor mldsa-native vond ik **geen gepubliceerde onafhankelijke audit**. Wel zijn delen wiskundig geverifieerd, slaagt de bibliotheek voor de officiële testvectoren, en wordt ze gebruikt in AWS-LC (Amazon) en liboqs.
- Van liboqs is een deel nagekeken door Trail of Bits, maar de makers raden productiegebruik zelf af. Daarom kies ik die niet.

Strikt genomen is je eis "geauditeerde cryptobibliotheken" voor ML-DSA dus nog niet volledig haalbaar. In fase 4 controleer ik dit opnieuw.

### Een eigen chain, los van Bitcoin

We kiezen een eigen genesisblok, netwerk-ID, poorten en adressen (bijvoorbeeld beginnend met `vglm1`). Er worden geen saldi overgenomen. Het genesisblok krijgt geen uitgeefbare beloning, dus er is geen premine.

## 4. Uitgifte

De beloning per blok blijft een jaar gelijk en daalt dan met 4%. Een "jaar" is een vast aantal blokken: 1.577.880 bij 20 seconden (365,25 dagen). Alles is integer-rekenwerk in de kleinste eenheid (1 VGLM = 100.000.000 eenheden):

```
beloning(jaar 1)   = 153.866.842 eenheden
beloning(jaar n+1) = beloning(jaar n) × 96 / 100, naar beneden afgerond
laatste blok van jaar 54 = gewone beloning + 15.644.880 eenheden (afrondingsrest)
beloning(na jaar 54) = 0
```

| Jaar | Per blok (VGLM) | Per jaar | Totaal uitgegeven |
|---:|---:|---:|---:|
| 1 | 1,53866842 | 2.427.834 | 2.427.834 |
| 2 | 1,47712168 | 2.330.721 | 4.758.555 |
| 5 | 1,30686271 | 2.062.073 | 11.206.112 |
| 10 | 1,06558016 | 1.681.358 | 20.343.269 |
| 20 | 0,70843244 | 1.117.821 | 33.868.137 |
| 30 | 0,47098897 | 743.164 | 42.859.911 |
| 40 | 0,31312880 | 494.080 | 48.837.935 |
| 54 | 0,17681542 | 278.994 | **54.000.000** |

Het totaal is **exact 54.000.000 VGLM**. Door het afronden zou 0,1564488 VGLM overblijven; dat restje gaat naar de miner van het laatste blok van jaar 54. Een miner moet zijn volledige beloning opnemen, anders is het blok ongeldig. Zo gaat er onderweg niets verloren en komt het totaal er nooit boven.

## 5. Transactiekosten, pot en inkomen van miners

### Hoe de pot werkt

De pot is **geen adres met een sleutel**, maar een teller die elke node zelf berekent. Betaalde kosten verdwijnen uit de omloop en worden bij de teller opgeteld. Na jaar 54 mag een blok volgens vaste regels een deel uit de teller opnemen. Er valt dus niets te stelen of te verliezen, en deze regel geldt altijd:

```
munten in omloop + pot + nog niet uitgegeven munten = 54.000.000
```

### Minimumkost

Gekozen: **10 eenheden per byte**. Een gewone transactie kost dan ongeveer 0,0004 tot 0,0008 VGLM.

- Een aanvaller die alle blokken wil vullen, betaalt 576 VGLM per dag. Ter vergelijking: miners krijgen in jaar 1 samen 6.647 VGLM per dag.
- We kennen de latere waarde van VGLM niet. Een vast bedrag kan ooit te duur of te goedkoop worden, en aanpassen vraagt dan een netwerkupgrade.

### Probleem 1: geen reden om transacties op te nemen

Je eis is dat miners in jaar 1-54 alleen de blokbeloning krijgen. Dat heeft drie gevolgen:

1. Een leeg blok is voor een miner even winstgevend en iets veiliger.
2. Bij drukte kun je geen voorrang kopen.
3. Gebruikers kunnen miners buiten de chain om betalen. De regel is dus te omzeilen.

| Optie | Pot | Miner | Oordeel |
|---|---|---|---|
| A. Jouw eis | 100% | 0% | Kan, met bovenstaande nadelen |
| **B. Minimum plus fooi (gekozen)** | De volledige minimumkost | Alleen wat vrijwillig extra betaald wordt | Eenvoudig; de pot blijft gevuld |
| C. Vaste verdeling | bv. 80% | 20% | Kan ook, maar vult de pot minder |

### Probleem 2: het inkomen na jaar 54

Hieronder het inkomen van miners in jaar 55 vergeleken met jaar 54. Ik ga uit van een gemiddelde transactie van 5.770 bytes, de voorgestelde minimumkost en hetzelfde gebruik gedurende alle jaren.

| Gemiddeld gebruik | Pot na 54 jaar | Airdrop (5%) | Inkomen jaar 55 t.o.v. jaar 54 | Na jaar 108 |
|---:|---:|---:|---:|---:|
| 0,1 tx/s | 98.319 | 4.916 | 1,3% | 0,7% |
| 1 tx/s | 983.186 | 49.159 | 12,7% | 6,5% |
| 10 tx/s | 9.831.865 | 491.593 | 127% | 65% |

(Bedragen in VGLM.) Alleen als de chain 54 jaar lang bijna vol zit, wordt het gat gedicht. Anders daalt de beveiliging in één klap.

Ook in jaar 1-54 hangt de beveiliging volledig af van wat VGLM waard is. De uitgifte alleen garandeert niets.

Alternatieven, als je dit wilt opvangen:

- **Kleine eeuwige beloning**: het sterkst voor de beveiliging, maar het maximum van 54 miljoen vervalt.
- **De pot aflopend uitbetalen** in plaats van gelijk: een zachtere landing in jaar 55, daarna minder. Het maximum blijft staan.
- **Niets veranderen en het risico vermelden**: het eenvoudigst. Over 54 jaar kan het netwerk zelf nog een upgrade kiezen.

Ik raad de laatste aan. Je eisen blijven dan intact en het document is er eerlijk over.

## 6. Airdrop na jaar 54

"Houders" bestaan niet op een chain, alleen adressen. Onze wallet maakt voor elke ontvangst een nieuw adres, dus één persoon heeft er vaak tientallen.

### Gekozen: claimen binnen 5 jaar

De momentopname is het laatste blok van jaar 54. De 5% wordt verdeeld in verhouding tot elk muntstuk dat dan bestaat. De vergrendelde pot telt niet mee.

1. In de wallet komt een knop **"Claim airdrop"**. Die stuurt je munten naar een nieuw adres van jezelf, met de bonus erbij.
2. Claimen kan van jaar 55 tot en met jaar 59.
3. Wat na jaar 59 niet geclaimd is, gaat naar de miners, gelijk verdeeld per blok over jaar 60 tot en met 108. Ook afrondingen gaan daarheen. Er wordt niets verbrand.

De chain houdt geen lijst van adressen bij. Bij een claim kijkt een node alleen of het muntstuk al bestond op de momentopname. Elk muntstuk kan maar één keer worden uitgegeven, dus ook maar één keer geclaimd.

Aandachtspunten:

- **Wie het niet weet, krijgt niets.** Dit treft vooral mensen die munten jarenlang wegleggen.
- **Uitgeven zonder claimen laat de bonus vervallen.** De bonus blijft dan in de pot voor de miners. De wallet moet hiervoor waarschuwen.
- **Een claim kost ongeveer 0,0004 VGLM.** Er is geen minimumbedrag; ieder beslist zelf of het loont. In het voorbeeld van 1 transactie per seconde (bonus 0,093%) is dat vanaf ongeveer 0,4 VGLM per muntstuk.
- **Data**: een miljoen claims is ongeveer 4 GB, verspreid over 5 jaar.
- **Oplichting**: claimen kan alleen in de wallet, nooit via een website.

### Afgewezen alternatieven

- **Automatisch uitbetalen in porties**: weinig data (43 MB per miljoen adressen), maar een minimumbedrag sluit kleine adressen uit, en het deel van verloren sleutels blijft voorgoed vast.
- **Automatische bonus zonder claim**: oudere software zou de bonus ongemerkt aan de miner geven.
- **Niet-geclaimde munten verbranden**: het totaal zou onder 54.000.000 zakken, zonder voordeel voor de beveiliging.

### Wat gebeurt er met VGLM die ergens anders staat?

| Plaats | Wie krijgt de airdrop? |
|---|---|
| Exchange | De exchange, als die claimt, want die heeft de sleutels. Of klanten iets krijgen, beslist de exchange. |
| Bridge | De beheerders van de bridge moeten claimen. De regels moeten vooraf vastleggen hoe de bonus wordt doorgegeven. |
| DEX-pool | De pool, als de poolregels claimen ondersteunen. Dat moet bij het ontwerp van de DEX worden meegenomen. |
| Verloren sleutels | Niemand claimt; het deel gaat na jaar 59 naar de miners. |

Het advies aan gebruikers wordt: hou je VGLM op het moment van de momentopname in je eigen wallet.

## 7. Snelheid, blokgrootte en opslag

### Hoe groot is een transactie?

| Schema | 1 invoer, 2 uitvoer | 2 invoer, 2 uitvoer | Status |
|---|---:|---:|---|
| ECDSA (klassiek) | 252 bytes | 406 bytes | Niet quantumveilig |
| **ML-DSA-44** (gemeten) | **3.882** | **7.666** | Definitieve norm (FIPS 204) |
| FN-DSA-512 (Falcon) | 1.710 | 3.322 | FIPS 206, **nog niet definitief** |
| SLH-DSA-128s | 8.035 | 15.972 | Definitief, maar nog groter |

### Wat levert dat op?

"Per jaar" is het maximum als elk blok vol zit. Lege blokken kosten bijna niets.

| Blok / bloktijd | Transacties per seconde | Later met FN-DSA | Max. opslag per jaar |
|---|---:|---:|---:|
| 1 MB / 30 s | 4 – 9 | 10 – 20 | 1,05 TB |
| 2 MB / 30 s | 9 – 17 | 20 – 39 | 2,1 TB |
| **1,33 MB / 20 s (gekozen)** | **9 – 17** | **20 – 39** | **2,1 TB** |
| 4 MB / 30 s | 17 – 34 | 40 – 78 | 4,2 TB |
| 8 MB / 30 s | 35 – 69 | 80 – 156 | 8,4 TB |

Het controleren van handtekeningen is geen knelpunt: een vol blok van 1,33 MB vraagt minder dan 0,1 seconde op één moderne processorkern. **Opslag en internetverkeer** zijn de grens.

### Waarom 20 seconden?

Doorvoer hangt af van de hoeveelheid data per minuut, niet van de bloktijd. Een blok van 1,33 MB per 20 seconden is evenveel als 4 MB per minuut. Een kortere bloktijd geeft een snellere bevestiging en snellere swaps, maar ook meer dubbel werk: iemand vindt een blok terwijl een ander blok nog onderweg is.

Eerst was 60 seconden gekozen. Op 24 december 2026 is dat na overleg 20 seconden geworden. De metingen en nadelen staan in [05-dex.md](05-dex.md).

Een nieuwe node moet elke blokkop met RandomX controleren. Dat kost bij 20 seconden ongeveer 12 tot 18 uur rekentijd op één kern per jaar geschiedenis. Meer kernen helpen mee.

### Wat betekent dit voor een node thuis?

- **Gewone node (snoeimodus)**: controleert alles maar bewaart alleen recente blokken. Enkele tientallen GB is genoeg.
- **Archiefnode**: bewaart alles. Dat kan bij volle blokken 2,1 TB per jaar kosten. Er zijn er altijd een paar nodig, ook voor de block explorer.
- **Minen**: minstens 2,5 GB vrij geheugen, plus 2 MB L3-cache per rekenthread.

### Latere groei

1. **FN-DSA** toevoegen zodra FIPS 206 definitief is: ongeveer 2,3 keer meer doorvoer. We reserveren daar nu al een versienummer voor.
2. **Tweede laag** (zoals Lightning): duizenden betalingen buiten de chain. Technisch denkbaar met ML-DSA, maar een apart project.
3. **Handtekeningen bundelen** is nog onderzoek. Daar bouwen we niet op.

## 8. Handtekeningen, adressen en wallet

- **Eén adrestype**: een SHA-256-hash van een klein script. Dat script vraagt een ML-DSA-44-handtekening. Zo krijgen we zonder extra onderdelen ook multisig en atomic swaps.
- Alle ECDSA- en Schnorr-opdrachten in scripts worden **ongeldig vanaf blok 0**. Oude adrestypes worden geweigerd. Een test probeert elk oud pad en moet falen.
- De "korting" die Bitcoin op handtekeningdata geeft, vervalt. Elke byte telt even zwaar: eenvoudiger en eerlijker.
- De openbare sleutel wordt pas zichtbaar als je uitgeeft. De wallet gebruikt daarom elk adres één keer.
- **Beperking**: bij ML-DSA kun je geen nieuwe adressen afleiden uit alleen een openbare sleutel. Een "alleen kijken"-wallet moet dus een lijst adressen krijgen. Een back-up met één geheime zin blijft wel mogelijk.
- De wallet van Bitcoin Core zit vol klassieke cryptografie. **Fase 4 wordt daarom de zwaarste fase.**

**Browserextensie**: kan de chain niet zelf controleren, want RandomX is te zwaar voor een browser. Ze vraagt saldi op bij een server. Die kan nooit je munten stelen, maar kan wel zien welke adressen bij elkaar horen of verouderde gegevens tonen. Gebruikers moeten een eigen server kunnen instellen. Sleutels blijven versleuteld op het toestel.

### Privacy

Nieuwe adressen helpen, maar beperkt: zodra je meerdere muntstukken samen uitgeeft, zijn die aan elkaar te koppelen. Sterkere privacy raad ik af, om twee redenen:

- Quantumveilige privacytechniek is nog onderzoek en maakt transacties nog groter.
- De Europese antiwitwasverordening (2024/1624, artikel 79) verbiedt gereguleerde cryptodiensten om anonimiserende munten te ondersteunen, vanaf 10 juli 2027.

### Versleuteling tussen nodes

Bitcoin Core versleutelt dit verkeer al (BIP 324), maar niet quantumveilig. Voor een quantumveilige versie bestaat sinds mei 2026 een discussievoorstel, geen afgewerkte norm. Voorstel: starten met BIP 324 en later een hybride met ML-KEM toevoegen. Het risico is klein, want transacties zijn toch openbaar. Dit gaat over versleuteling, niet over handtekeningen; je munten zijn er niet van afhankelijk.

## 9. Moeilijkheid en 51%-aanvallen

### Moeilijkheid aanpassen

Voorstel: **ASERT**, bekend van Bitcoin Cash, met integer-rekenwerk bij elk blok.

- Halveringstijd: **3 uur** als startpunt. Valt de hashrate tien keer terug, dan loopt de chain ongeveer 10 uur achterstand op en herstelt ze zich. Met de 2 dagen van Bitcoin Cash zou dat ruim 6 dagen zijn.
- De tijd in een blok mag hooguit 10 minuten voorlopen (Bitcoin: 2 uur), tegen gesjoemel met de klok.
- In fase 3 bepalen simulaties de definitieve waarden.

### Hoe duur is een aanval?

Miners komen ongeveer in verhouding tot wat er te verdienen valt. Ik reken met een Monero-opbrengst van $0,0228 per kH/s per dag en ongeveer 7 GH/s in dat netwerk (december 2026).

| Voorbeeldkoers | Beloning per dag | Verwachte hashrate | Deel van Monero |
|---:|---:|---:|---:|
| $0,01 | $66 | 2,9 MH/s | 0,04% |
| $0,10 | $665 | 29 MH/s | 0,4% |
| $1,00 | $6.647 | 292 MH/s | 4,2% |

In het eerste geval volstaan ongeveer 150 tot 170 krachtige pc's voor een meerderheid. Een kleine Monero-pool kan dat. Het gevaar is reëel: in 2025 haalde Qubic 23 tot 34% van Monero zelf, met merkbare reorgs tot gevolg.

### Maatregelen

| Maatregel | Effect | Nadeel |
|---|---|---|
| **Eigen RandomX-instellingen** | Standaard huurkracht werkt niet direct | Wie zijn software aanpast, kan nog steeds aanvallen |
| **Reorg-grens**: nodes weigeren automatisch meer dan 180 blokken (1 uur) terug te draaien | Stopt diepe aanvallen | Bij een netwerkstoring kan de chain splitsen en is handmatig ingrijpen nodig |
| **Lange wachttijd**: 180+ bevestigingen (1 uur) voor grote bedragen | Beschermt ontvangers | Trager |
| **Nieuwe munten 720 blokken vast** (4 uur) | Beperkt schade bij reorgs | Miners wachten langer |
| **Bewaking** van reorgs en hashrate | Snelle waarschuwing | Lost niets op |

Dit maakt aanvallen moeilijker, niet onmogelijk. Samen minen met Monero (merged mining) raad ik nu af: het is complexer en geeft grote Monero-pools direct veel macht.

## 10. Handel, DEX en $LEX

### Is een Bitcoin Core-fork de juiste basis?

| | Bitcoin Core-fork | Chain met smart contracts (EVM) |
|---|---|---|
| Betalen en minen | Sterk en bewezen | Goed |
| Atomic swaps met BTC | Eenvoudig | Kan |
| Tokens en DEX | Moet erbij gebouwd worden | Zit er vrijwel in |
| ML-DSA en RandomX | Veel werk | Eveneens veel werk |
| Kans op ernstige fouten | Kleiner | Groter |

**Advies: Bitcoin Core-fork.** Dat een DEX hierop kan, is bewezen: Bitcoin Cash stamt af van dezelfde code, kreeg native tokens (CashTokens) en heeft een werkende DEX (Cauldron). Voor ons is dat een groot, apart project. Wordt een uitgebreide DEX voor jou belangrijker dan betalen, dan moeten we **nu** van basis wisselen, niet later.

### Stappen na fase 6

1. **Atomic swaps VGLM/BTC**: haalbaar. Beide partijen ruilen rechtstreeks, zonder beheerder. Het duurt minuten tot uren en de BTC-kant is niet quantumveilig.
2. **Pool VGLM/BTC**: vraagt native tokens, poolregels en een bridge. Bitcoin kan onze chain niet controleren. Daarom moet een groep sleutelhouders de echte BTC bewaren. **Dat is het zwakste punt: spannen zij samen of worden ze gehackt, dan is de BTC weg.** Een 51%-aanval op Vigilum kan de bridge ook leegtrekken.
3. **Pool VGLM/LEX**: vraagt nog een bridge, naar Cronos. LEX op Vigilum is dan een vervanger, gedekt door vastgezette LEX.

- **Front-running**: miners zien ruilorders vooraf en kunnen voordringen. Een limiet op koersverschil en gezamenlijke afhandeling per blok helpen gedeeltelijk.
- **Snelheid**: elke DEX-ruil neemt meerdere kB van dezelfde schaarse blokruimte.
- **$LEX** krijgt geen premine en geen voorrang. Ik vond online verschillende contractadressen. Het juiste adres moet jij bevestigen. Ben je zelf betrokken bij $LEX of bezit je het, vermeld dat dan openlijk op de website.

## 11. Welk echt gebruik kan vraag dragen?

Eerlijk antwoord: dat is onzeker. Quantumveiligheid alleen brengt nog geen gebruikers. QRL doet dit al sinds 2018 en werkt aan een versie met ML-DSA en smart contracts.

Meest kansrijk, in volgorde:

1. **Betalingen binnen de $LEX-gemeenschap**, omdat daar al mensen zijn.
2. **Langdurig bewaren** voor wie zich zorgen maakt over quantumcomputers.
3. **Tijdstempels voor documenten**: weinig data, wel echt nut.
4. **Thuis minen met een gewone pc**: trekt mensen aan, maar is geen vraag naar de munt. Miners verkopen vaak.

## 12. Juridisch (geen juridisch advies)

- **MiCA**: munten die als miningbeloning ontstaan, zijn vrijgesteld van de whitepaper-plicht. Die vrijstelling **vervalt** zodra de aanbieder bekendmaakt dat hij handel op een EU-platform wil. Let dus op met uitspraken over noteringen.
- **DEX en bridge**: wie een bridge beheert of omwisseling aanbiedt, kan een vergunning als cryptodienstverlener nodig hebben. De overgangsperiode liep af op 1 juli 2026.
- **Airdrop en belasting**: kan voor ontvangers belastbaar zijn, afhankelijk van het land.
- **Naam**: ik vond geen project met de naam Vigilum of ticker VGLM. Dat is geen merkonderzoek. Controleer EUIPO en BOIP.
- Vraag vóór mainnet minstens één gesprek met een jurist aan.

## 13. Genomen beslissingen

Goedgekeurd op 24 december 2026. Afwijkingen van de oorspronkelijke eisen zijn gemarkeerd met ⚠.

| # | Onderwerp | Beslissing |
|---|---|---|
| 1 ⚠ | Kosten in jaar 1-54 | Minimumkost naar de pot, vrijwillige extra naar de miner |
| 2 ⚠ | Vorm van de airdrop | Claimen in de wallet binnen 5 jaar; restant naar de miners over jaar 60-108 |
| 3 | Bloktijd en blokgrootte | 20 seconden en 1,33 MB (eerst 60 seconden en 4 MB) |
| 4 | Minimumkost | 10 eenheden per byte |
| 5 | Inkomen na jaar 54 | Niets veranderen, risico vermelden |
| 6 | Reorg-grens | 180 blokken |
| 7 | RandomX-versie | v2 met eigen instellingen (nog geen audit gevonden) |
| 8 | ML-DSA-bibliotheek zonder gevonden audit | mldsa-native, opnieuw controleren in fase 4 |
| 9 | Basis | Bitcoin Core-fork, DEX als later project |

Nog open, niet nodig voor fase 1:

- het land waar je woont, voor de juridische punten;
- het juiste $LEX-contractadres.

## 14. Planning en je computer

| Fase | Inhoud | Moeilijkheid |
|---|---|---|
| 1 | Fork, eigen netwerk, genesisblok | Laag |
| 2 | Uitgifte, pot, airdrop, met versnelde tests tot jaar 108 | Middel |
| 3 | RandomX en ASERT | Middel |
| 4 | ML-DSA, adressen, wallet | **Hoog** |
| 5 | Stresstests, fuzzing, aanvallen | Hoog |
| 6 | Testnet, explorer, extensie, miner | Hoog |

**Je pc** (Ryzen 7 3750H, 14 GB geheugen, 145 GB vrij): voldoende voor bouwen en een lokaal testnet. WSL2 krijgt 6 tot 7 GB geheugen. Voor stresstests met veel nodes in fase 5 kan dat krap worden.

**Plaats van de code**: in Ubuntu zelf (`/opt/vigilum`), niet in deze OneDrive-map. OneDrive vertraagt het bouwen en kan de versiegeschiedenis (Git) beschadigen. Dit document verhuist in fase 1 mee.

## 15. Hoe zeker is dit?

- **Berekend**: uitgifte, transactiegroottes, doorvoer, opslag, pot en airdrop. De groottes zijn schattingen op enkele bytes na.
- **Model, niet gemeten**: orphans, kosten van een aanval en herstel van de moeilijkheid. Dit meten we in fase 3 en 5.
- **Recht**: MiCA artikel 4 en antiwitwasartikel 79 las ik op Springlex, dat de verordeningen weergeeft en samenvat, niet in het officiële EU-publicatieblad. Laat een jurist dit bevestigen.

## 16. Zo is het gebouwd

### Fase 2: uitgifte, pot en airdrop

De regels staan samen in één klein bestand: `src/consensus/issuance.cpp`.

- **Pot**: elke node berekent na elk blok hoeveel er in de pot zit. Wordt een blok teruggedraaid, dan geldt vanzelf weer de vorige stand.
- **Exacte beloning**: een blok is ongeldig als de miner te veel **of te weinig** opneemt.
- **Minimumkost**: geldt in elk jaar, ook na jaar 54. Vanaf jaar 55 krijgt de miner alle kosten.
- **Gelijk verdeeld**: elk blok krijgt wat er nog in de pot zit, gedeeld door het aantal resterende blokken. De delen verschillen hooguit 1 eenheid en in het laatste blok van jaar 108 is de pot exact leeg.
- **Claim**: een transactie met versienummer 55. De bonus is `muntstuk × airdrop / munten in omloop`, naar beneden afgerond. In een claim telt alleen een muntstuk mee dat op de momentopname al bestond.
- **Overzicht**: `vigilum-cli getsupplyinfo` toont wat er is uitgegeven, wat in de pot zit en wat in omloop is.

Beperkingen op dit moment:

- **Snel starten met een momentopname (assumeutxo) is uitgeschakeld**, omdat de stand van de pot daar niet in zit.
- **Wie zelf munten naar een onuitgeefbaar script stuurt, is ze kwijt.** Dat kan op elke chain. De teller blijft ze als "in omloop" tellen.

### Fase 3: RandomX, moeilijkheid en aanvallen

**RandomX** (`src/pow_randomx.cpp`, `src/pow.cpp`)

- Gebruikt wordt RandomX v2: versie 2.0.1 plus de herstellingen tot 14 december 2026 (commit `d59ab58`). Alleen de instellingen zijn aangepast, op plaatsen die de makers zelf veilig noemen.
- **Er is geen onafhankelijke audit van RandomX v2 gevonden.** De vier audits uit 2019 gaan over v1.
- De naam van een blok (hash) blijft SHA-256. RandomX bepaalt alleen of er genoeg rekenwerk in zit.
- De RandomX-sleutel verandert elke week en volgt uit de tijd in het blok. Zo kan een node elk blok controleren zonder de vorige blokken te kennen. De makers raden een hash uit de keten aan; een vaste reeks sleutels noemen ze als alternatief. Nadeel: toekomstige sleutels zijn vooraf bekend.
- Een node gebruikt 256 MB extra geheugen, en 512 MB zodra er twee sleutels in gebruik zijn.
- Eén controle duurt ongeveer 29 ms op de ontwikkel-pc. Een jaar geschiedenis kost bij blokken van 20 seconden zo'n 13 uur op één kern; bij de eerste synchronisatie rekenen meerdere kernen mee.

**Moeilijkheid** (ASERT)

- Halveringstijd **3 uur**, bevestigd door simulaties. Telkens als de keten 3 uur voorloopt op schema, wordt minen twee keer zo moeilijk. Bij 3 uur achterstand wordt het twee keer zo makkelijk.

| Simulatie | 1 uur | 3 uur | 12 uur |
|---|---:|---:|---:|
| Schommeling bij gelijke rekenkracht | 7,7% | 4,4% | 1,9% |
| Extra blokken als er plots 10x zoveel rekenkracht is | 206 | 611 | 2.348 |
| Extra blokken op dag 1 als de start 100x te makkelijk is | 398 | 1.195 | 4.489 |

- Er wordt gerekend vanaf blok 1. Tijd tussen het genesisblok en blok 1 telt dus niet als achterstand.
- **Startmoeilijkheid**: die kiezen we vlak voor mainnet, op basis van de verwachte rekenkracht. Is ze veel te laag, dan krijgen de eerste miners in de eerste uren veel extra blokken (zie de laatste rij).
- Staat de keten lang stil, dan haalt ze de achterstand daarna versneld in. Er komen nooit meer munten dan het schema toelaat.

**Bescherming**

- Een blok mag hooguit 10 minuten in de toekomst liggen.
- Nieuwe munten zijn pas na 720 blokken te besteden.
- Een bijgewerkte node draait nooit automatisch meer dan 180 blokken terug. Ze toont dan een waarschuwing en de beheerder kiest zelf. Tijdens de eerste synchronisatie geldt deze grens niet.
- **Risico van die grens**: valt het netwerk langer dan een uur in twee stukken uiteen, dan kunnen beide helften bij hun eigen keten blijven tot mensen ingrijpen.

### Fase 4: handtekeningen, adressen en wallet

**Handtekeningen** (`src/mldsa.cpp`, `src/mldsakey.cpp`, `src/script/interpreter.cpp`)

- Alle handtekeningen zijn ML-DSA-44 (FIPS 204), met mldsa-native 2.1.0. De bibliotheek is ongewijzigd overgenomen; alleen het gedeelte in gewone C wordt gebruikt.
- **Er is geen onafhankelijke audit van mldsa-native gevonden.** Er zijn wel wiskundige bewijzen voor delen van de code, en AWS gebruikt haar. Onze versie geeft op 70 testgevallen van NIST exact de voorgeschreven uitkomst.
- Er is één soort uitvoer: de SHA-256-hash van een script. Alle oude types zijn ongeldig, in betalingen én in blokken. Daarnaast mag een uitvoer zonder waarde data bevatten.
- Een handtekening dekt ook de bedragen van alle invoer. Een server kan dus niet liegen over de kost.
- De korting op handtekeningen is weg: 1 byte is 1 byte. Een gewone betaling is 3.882 bytes en kost minstens 0,0003882 VGLM.
- De oude ECDSA- en Schnorr-code staat nog in het programma. Bitcoins eigen tests gebruiken ze, en de versleuteling tussen nodes gebruikt dezelfde bibliotheek (secp256k1). Op de Vigilum-netwerken kan geen enkele munt ermee uitgegeven worden. Alleen op regtest, het testnetwerk op één computer voor ontwikkelaars, staan de Bitcoin-regels standaard aan.
- Een ander schema, zoals FN-DSA, toevoegen kan later alleen met een upgrade van alle nodes.

**Wallet** (`src/wallet/mldsa_spkm.cpp`): zie [de handleiding](01-wallet.md).

- Elk adres heeft een eigen sleutel. Alle sleutels volgen uit één geheim van 256 bits, dat je als 24 woorden bewaart (woordenlijst en controlegetal van BIP39).
- Die 24 woorden geven **geen** Vigilum-adressen in andere wallets, want de afleiding is anders. Omgekeerd ook niet.
- De wallet maakt 1.000 adressen vooruit. Daardoor herkent ook een vergrendelde wallet haar munten.
- De airdrop claimen gebeurt met `claimairdrop`. Elke munt krijgt een eigen transactie naar een nieuw adres.
- Zolang de airdrop loopt, gebruikt de wallet geen munten waarvan de bonus nog niet geclaimd is. Dan verlies je hem niet per ongeluk.

Beperkingen op dit moment:

- Multisig en tijdsloten werken in de regels van de keten, maar nog niet in de wallet.
- Er is geen "alleen kijken"-wallet, geen hardwarewallet en geen bericht ondertekenen.
- Een transactie kan hooguit ongeveer 26 muntstukken samenvoegen (100 kB).

### Fase 5: veel nodes, stresstests, fuzzing en aanvallen

Hoe je alles zelf draait, staat in [de testhandleiding](02-testen.md). Alle metingen komen van de ontwikkel-pc.

**Gevonden en opgelost**

- **Een node was makkelijk bezig te houden.** Een aanvaller kon nepblokken sturen met telkens een andere week, zodat de node steeds een nieuwe RandomX-sleutel van 256 MB maakte. Dat kostte ongeveer 1,7 tot 1,9 seconde per bericht. Een bijgewerkte node negeert nu blokken die meer dan 5 dagen ouder zijn dan haar laatste blok, en ongevraagde blokken zonder bekende voorganger. Dat kost ongeveer 0,05 seconde. Een node die nog moet bijwerken, aanvaardt oude blokken wel.
- De andere fouten zaten in tests die nog van Bitcoins regels uitgingen.

De metingen hieronder komen uit fase 5, toen een blok 60 seconden duurde en 4 MB groot mocht zijn. Sinds 24 december 2026 is dat 20 seconden en 1,33 MB. Een grens van 60 blokken uit deze tekst is nu 180 blokken, dus nog steeds een uur.

**Volle blokken**

| Meting | Uitkomst |
|---|---:|
| Betalingen in een vol blok (3,99 MB) | 1.030 |
| Vol blok controleren en doorgeven, drie nodes na elkaar | 0,2 tot 0,3 s |
| Zwaarst gevonden blok (103 MB hashwerk in precies 4 MB) | ongeveer 1 s |
| Een betaling aannemen, met controle van de handtekening | ongeveer 4 ms |

De nodes stonden op één pc. **Internetvertraging is dus niet gemeten.** Dat kan pas op het publieke testnet.

**Aanvallen**

- **Dubbel uitgeven:** wie de meeste rekenkracht heeft, draait een betaling met 6 of 60 bevestigingen terug. Met 61 weigeren nodes die online waren dat. Wacht bij grote bedragen dus op meer dan 60 bevestigingen (ruim een uur).
- **Blokken achterhouden** (model): loont vanaf een derde van de rekenkracht, en vanaf een kwart als de helft van de anderen de aanvaller volgt. Dat geldt ook voor Bitcoin.
- **Valse tijden** (model): zolang niet élke miner liegt, blijft de bloktijd 60 seconden.
- **Plots 10 keer extra rekenkracht die na 12 uur weer weggaat** (model): 1.346 blokken in plaats van 720. Daarna duurde het langste wachten 43 minuten en was de keten na ongeveer 13 uur weer bijna normaal.
- **Kapotte kopieën van een goed blok** houden het goede blok niet tegen.
- **Nepbetalingen** kosten een node 1 tot 1,5 ms per stuk van 3,9 kB. Ze blijven niet in de wachtrij.

**Netwerk van 16 nodes:** na ongeveer 10 splitsingen, 10 netwerkbreuken, 10 crashes en 100 betalingen per run waren alle nodes het daarna eens over elke munt. De wallets samen hadden precies alle munten in omloop.

**Fuzzing:** 242 testen kregen samen ruim 14 miljoen willekeurige invoeren, met controle op geheugenfouten. In de node zelf is geen fout gevonden.

- Zes testen zijn nieuw en gaan over de eigen regels van Vigilum. Ze liepen elk 7 minuten, net als een deel van de netwerktesten. De meeste andere liepen maar 8 seconden.
- Drie bugs die we met opzet inbouwden, werden na 1, 2 en 31 seconden gevonden. De methode werkt dus.
- Vier geërfde testen verwachtten Bitcoins regels en zijn aangepast. Twee andere (`connect_block` en `utxo_total_supply`) maken Bitcoin-adressen aan en draaien daarom alleen met Bitcoins regels.
- De test voor de commando's (`rpc`) kwam nauwelijks voorbij het begin en zegt dus weinig.
- Dit is een korte ronde. Grote projecten laten fuzzing maandenlang lopen.

Niet getest: nodes op verschillende computers en in verschillende landen, maandenlang draaien, en aanvallen op het vinden van andere nodes (eclipse-aanvallen) bij een klein netwerk. Er is ook geen onafhankelijke audit.

### Fase 6: publiek testnet (bezig)

**Website en explorer** (`contrib/vigilum/web`): klaar, alleen lokaal.

- Eén klein programma in standaard-Python. Het leest blokken van een node en houdt per adres bij welke munten er zijn. Het kent geen sleutels.
- De site is er in het Nederlands en het Engels. Ze gebruikt geen cookies, volgt niemand en laadt niets van andere websites.
- De browserextensie kan dezelfde explorer gebruiken om munten op te zoeken en betalingen te versturen. De explorer ziet dan wel welke adressen bij elkaar horen.
- Voor internet hoort er een webserver met HTTPS voor die ook het aantal aanvragen beperkt.

**Miner**: klaar en getest op Linux, gebouwd maar niet getest op Windows.

- Een eigen simpele miner staat in `src/vigilum-miner.cpp`, zie [03-minen.md](03-minen.md). Hij gebruikt per computer één keer 2,1 GB geheugen in plaats van 256 MB en is daardoor sneller dan de ingebouwde `generatetoaddress`.

**Browserextensie**: klaar en getest in Chrome, Edge en Firefox, zie [04-extensie.md](04-extensie.md). Ze staat nog niet in een winkel.

**Besluit (24 december 2026):** het testnet draait alleen op de computer van de maker, als die aanstaat. Een server komt er pas bij de livegang. Testen met andere mensen over het echte internet is dus nog niet gebeurd; dat komt op de lijst met open risico's vóór mainnet.

## Bronnen

- Bitcoin Core: [releases](https://github.com/bitcoin/bitcoin/releases), [levenscyclus](https://bitcoincore.org/en/lifecycle/)
- RandomX: [project en audits](https://github.com/tevador/RandomX), [wijzigingen in v2](https://github.com/tevador/RandomX/blob/master/doc/design_v2.md), [configuratieadvies](https://github.com/tevador/RandomX/blob/master/doc/configuration.md)
- ML-DSA: [mldsa-native](https://github.com/pq-code-package/mldsa-native), [liboqs](https://github.com/open-quantum-safe/liboqs), [beveiligingsbeleid liboqs](https://openquantumsafe.org/liboqs/security.html), [snelheidsmetingen](https://arxiv.org/pdf/2306.01989)
- FN-DSA: [status FIPS 206](https://quantumsecuritydefence.com/insights/fips-206-fn-dsa/)
- Quantumveilig P2P: [voorstel op bitcoindev](https://groups.google.com/g/bitcoindev/c/n_5WuKVYqwI)
- ASERT: [specificatie](https://upgradespecs.bitcoincashnode.org/2020-11-15-asert)
- Orphans: [blokverspreiding en bloktijd](https://blog.ethereum.org/2014/07/11/toward-a-12-second-block-time)
- Aanvallen: [Qubic en Monero](https://arxiv.org/abs/2512.01437), [reorg-grens bij Bitcoin Cash](https://blog.bitmex.com/bitcoin-cash-abcs-rolling-10-block-checkpoints/)
- Monero-cijfers: [hashrate en opbrengst](https://stackinghash.com/coins/xmr)
- DEX op UTXO-chain: [CashTokens-ontwerpen](https://bitcoincashresearch.org/t/cashtokens-amm-dex-designs/1408), [Cauldron](https://defillama.com/protocol/cauldron)
- QRL: [QRL 2.0](https://www.theqrl.org/2/)
- Recht: [ESMA over MiCA artikel 4](https://www.esma.europa.eu/publications-data/questions-answers/2671), [tekst MiCA artikel 4](https://www.springlex.eu/en/packages/mica/mica-regulation/article-4/), [MiCA-deadline](https://eumica.com/mica-deadline), [antiwitwasverordening artikel 79](https://www.springlex.eu/en/packages/aml/amlr-regulation/article-79/)
