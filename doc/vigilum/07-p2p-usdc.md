# P2P: VGLM ruilen tegen USDC, zonder brug

Stand: 25 december 2026. **Dit is een ontwerp. Er is nog niets van gebouwd**, behalve een proef met het kluisje op een testketen (deel 4).

> **Dit ligt stil sinds 25 december 2026.** De eigenaar van het project vond het risico te groot dat iemand geld verliest door te laat te zijn. Een eigen brug voor USDC of BTC ligt ook stil: dan bewaar je geld van anderen, en dat is juridisch het zwaarst. Tot er een andere oplossing is, toont Vigilum geen dollarprijs.

## 1. In het kort

- Koper en verkoper ruilen rechtstreeks. Niemand bewaart geld van een ander, ook ArcticOwl niet.
- De USDC blijft op zijn eigen keten. De VGLM blijft op Vigilum. Alleen de eigenaars wisselen.
- **Onze keten kan het nu al.** De regels hoeven niet te veranderen.
- Ketens: eerst Arbitrum, dan Base, dan Cronos, en als laatste Solana.
- De prijs in dollar komt alleen uit ruilen die echt gelukt zijn.
- Een ruil duurt ongeveer 65 tot 85 minuten. Dat is de prijs van veiligheid zonder tussenpersoon.

## 2. Hoe een ruil verloopt

Bob koopt 100 VGLM van Anna voor 50 USDC. De prijs is maar een voorbeeld.

| Stap | Wie | Wat | Wacht tot |
|---|---|---|---|
| 1 | Anna | zet een aanbod op ArcticOwl | iemand het neemt |
| 2 | Bob | zijn wallet maakt een geheime code. Hij zet 50 USDC in kluis 1. Alleen Anna kan die openen, met de code | de USDC zeker vaststaat |
| 3 | Anna | haar wallet kijkt zelf na of kluis 1 klopt, en zet dan 100 VGLM in kluis 2, met hetzelfde slot | 181 blokken, ongeveer een uur |
| 4 | Bob | opent kluis 2 met de code en krijgt de VGLM. **Daardoor wordt de code openbaar** | |
| 5 | Bobs pagina of die van Anna | opent kluis 1 met die code. De USDC gaat altijd naar Anna, wie ook op de knop drukt | klaar |

**Verandering tegenover mijn eerste uitleg:** daar maakte de verkoper de code. Nu doet de koper het. Dat is beter:

- Een koper zonder VGLM kan toch beginnen: de netwerkkost gaat af van wat hij uit de kluis haalt.
- Anna heeft geen ETH, CRO of SOL nodig om haar USDC te krijgen, want Bobs pagina kan de laatste stap voor haar betalen. Doet Bob dat niet, dan kan ze het nog altijd zelf.

### Als er iemand stopt

| Wat gebeurt er | Gevolg |
|---|---|
| Anna zet nooit VGLM vast | Bob krijgt zijn USDC terug na 32 uur, of meteen als Anna netjes annuleert |
| Bob opent kluis 2 nooit | Anna krijgt haar VGLM terug, 4 uur nadat ze die vastzette. Daarna kan Bob zijn USDC terughalen |
| De site van ArcticOwl valt weg | Beide wallets kunnen verder zonder de site |

### Waarom 32 uur en 4 uur?

- Kluis 2 moet veel eerder aflopen dan kluis 1. Anders kan Bob op het laatste moment de VGLM nemen en ook zijn USDC terughalen.
- Een keten kan stilvallen. Op Arbitrum kan het tot 24 uur duren voor je er dan toch door raakt, op Base tot 12 uur. Anna houdt daarom minstens 26 uur over om haar USDC te halen: 32 uur, min 20 minuten wachten, 1 uur om vast te zetten en 4 uur voor kluis 2.
- Bobs wallet opent kluis 2 niet meer in het laatste uur. Na het tijdslot kunnen Bob en Anna allebei proberen, en dan kan Bob zijn code weggeven zonder VGLM te krijgen.
- Anna moet binnen het uur na stap 2 vastzetten. Is ze later, dan weigert haar wallet.

## 3. De ketens

| Keten | USDC staat vast na ongeveer | Hoe | Volgorde |
|---|---|---|---|
| Arbitrum | 15 tot 19 minuten | contract van het type Ethereum | 1 |
| Base | 15 tot 19 minuten | zelfde contract | 2 |
| Cronos | een seconde | zelfde contract | 3 |
| Solana | 17 seconden | ander programma, andere wallet | 4 |

- Op alle vier bestaat USDC van Circle zelf. De site gebruikt alleen de adressen uit de [lijst van Circle](https://developers.circle.com/stablecoins/usdc-contract-addresses). Andere munten met de naam USDC worden geweigerd.
- Alle vier hebben ook een testnetwerk met test-USDC.
- Solana komt laatst omdat het apart gebouwd en getest moet worden. Ik schat dat het evenveel werk is als de andere drie samen.
- De tijden komen van [Circle](https://developers.circle.com/cctp/concepts/finality-and-block-confirmations), de 24 uur van [Arbitrum](https://docs.arbitrum.io/how-arbitrum-works/deep-dives/sequencer) en de 12 uur van [Optimism](https://docs.optimism.io/op-stack/transactions/forced-transaction), waar Base op gebouwd is.

## 4. De kluis op Vigilum

Een adres op Vigilum is de hash van een klein script. Dat script kan ook een kluis zijn:

    als   de code klopt (32 bytes, SHA-256)  en  de koper tekent      -> naar de koper
    of    het tijdstip voorbij is            en  de verkoper tekent   -> terug naar de verkoper

**Geprobeerd op een testketen met de regels van nu, op 25 december 2026:**

| Poging | Uitkomst |
|---|---|
| Koper haalt op met de juiste code | gelukt, en de code staat daarna in het blok |
| Verkoper haalt terug na het tijdstip | gelukt |
| Verkeerde code | geweigerd |
| Juiste code, verkeerde persoon | geweigerd |
| Terughalen voor de tijd, of het tijdslot weglaten | geweigerd |
| Koper gebruikt het deel van de verkoper | geweigerd |
| Een code van 33 bytes | geweigerd |
| Te weinig netwerkkost | geweigerd |
| De kluis terugvinden met alleen de keten en je sleutel | gelukt |

- Ophalen kost ongeveer 0,0004 VGLM, terughalen ook.
- Bij het vastzetten komen 100 bytes gegevens mee. Zo vind je een kluis terug met je 24 woorden, ook als je computer stuk is.
- De code komt uit je 24 woorden. Ze staat dus niet op een server.
- De handtekeningen op Vigilum blijven post-quantum. Die op de andere ketens zijn dat niet.

De proef is nog geen onderdeel van de extensie. In stap 2 worden dit vaste tests.

## 5. De kluis op de andere ketens

We schrijven dit contract niet zelf. Vergeleken:

| | Garden HTLC | Boltz ERC20Swap |
|---|---|---|
| Licentie | MIT (Ethereum-deel) | MIT |
| Doorgelicht | ja, onder meer een openbare wedstrijd: geen hoog risico, één middelgroot in een hulpbestand dat wij niet gebruiken | geen rapport gevonden |
| Solana | ja, licentie nog na te vragen | nee |
| Tijdslot | aantal blokken | tijdstip |

**Keuze: Garden, onveranderd**, in de versie met de verbeteringen na de [controle](https://code4rena.com/reports/2025-11-garden). Ik las de versie van tijdens de controle. Waar de verbeterde versie openbaar staat, en onder welke licentie, moet ik nog vinden. Lukt dat niet, dan leg ik je eerst een andere keuze voor. Een audit van een ander is geen audit van ons geheel. Ook dat zeggen we op de site.

- Het tijdslot telt in blokken. Maakt een keten plots sneller blokken, dan loopt kluis 1 eerder af. De wallet van de verkoper meet dat na en weigert als er te weinig tijd over is.
- We zetten één contract per keten online, zonder eigenaar en zonder knop om het aan te passen. De broncode wordt openbaar gecontroleerd op de verkenner van die keten.

### Les uit een echte hack

In [juli 2026](https://www.cryptotimes.io/2026/07/27/garden-finance-halts-app-after-450k-usdt-exploit-hits-four-blockchains/) verdween ongeveer 450 000 dollar uit ruilen die via de contracten van Garden liepen. Volgens Garden was het contract niet lek. De aanvaller zette valse ruilen in de **database** van een handelaar, en diens systeem geloofde die.

Daarom deze harde regel: **de wallet gelooft nooit de site of een database.** Voor ze iets vastzet of opent, kijkt ze zelf na op de keten: het contract, het adres van de USDC, het bedrag, de ontvanger, het slot en de tijd. Voor de andere keten vraagt ze dat aan twee onafhankelijke servers. Zeggen die niet hetzelfde, dan stopt ze.

## 6. Wat ArcticOwl doet en niet doet

**Wel:** aanbiedingen tonen, berichten doorgeven tussen koper en verkoper, en de prijs tonen.

**Niet:** munten of sleutels bewaren, iets terugdraaien, of beslissen bij een ruzie. Er valt niets te beslissen: de kluizen doen het.

- Een aanbod toont pas "beschikbaar" als de verkoper online is en de munten echt heeft. Zo krijg je minder nepaanbiedingen.
- De verkoper moet erbij zijn tussen stap 2 en 3. De koper moet terugkomen voor stap 4.
- Je USDC gaat via je eigen wallet, bijvoorbeeld MetaMask of Phantom. De Vigilum-extensie krijgt die sleutels nooit.
- Iedereen kan zien dat de twee betalingen bij elkaar horen, want ze hebben hetzelfde slot. Dat maakt het openbaar en controleerbaar, maar niet privé.

### De prijs in dollar

- Alleen ruilen waarvan **beide** kluizen geopend zijn, tellen mee. De server controleert dat op beide ketens.
- We tonen de middelste prijs van de laatste ruilen, met erbij hoeveel er verhandeld is en wanneer.
- Zijn er minder dan 10 ruilen in 7 dagen, dan staat er "nog geen betrouwbare prijs".
- Iemand kan met zichzelf ruilen om de prijs te sturen. Dat is niet helemaal te stoppen. Daarom staat het volume er altijd bij, en gebruikt de keten deze prijs nergens voor.
- Pas daarna kan bij "Pool starten" een bedrag in dollar komen, met "ongeveer" erbij.

## 7. De kost van de site

Technisch kan 0,20% mee in de betaling waarmee de koper kluis 2 opent. Mislukt de ruil, dan betaalt niemand een sitekost. Dit deel is nog niet geprobeerd.

**Mijn advies: begin met 0%**, tot een jurist ernaar gekeken heeft. Wie een kost vraagt, lijkt sneller op een dienstverlener. Bij een ruil betaal je wel altijd de netwerkkost van beide ketens.

## 8. Eerlijk over de risico's

| Risico | Wat we doen | Wat blijft |
|---|---|---|
| **Vigilum is klein.** Met genoeg rekenkracht kan iemand tot 180 blokken terugdraaien, en zo de VGLM weghalen nadat de code openbaar is | Bobs wallet opent kluis 2 pas na 181 blokken | Nodes die offline waren, kunnen toch de verkeerde keten volgen |
| **Te laat komen.** Bob opent kluis 2 en niemand haalt kluis 1 op binnen de tijd | Automatisch ophalen, waarschuwen, minstens 26 uur ruimte | Zijn beide computers uit, dan kan Anna haar geld verliezen |
| **Gratis bedenktijd.** Bob kan een uur wachten en stoppen als de prijs daalt | Korte tijd, lage bedragen | Anna's VGLM staat dan 4 uur vast |
| **Pesten.** Iemand laat jou vastzetten en verdwijnt | Verkoper moet munten tonen, netjes annuleren kan meteen | Bobs USDC kan 32 uur vaststaan |
| **Circle kan USDC blokkeren**, voor een persoon of een heel contract | Eén contract per keten, lage bedragen | Dit is niet op te lossen |
| **Fout in een contract** | Doorgelichte code, onveranderd | Geen eigen audit |
| **Valse servers** van de andere keten | Twee onafhankelijke servers | Liegen beide, dan gaat het mis |

**Advies voor het begin:** een laag maximum per ruil, bijvoorbeeld 50 dollar.

## 9. Juridisch, na te kijken door een jurist

- MiCA zondert diensten uit die volledig gedecentraliseerd en zonder tussenpersoon werken. Waar die grens ligt, is niet duidelijk.
- De Europese toezichthouder [ESMA](https://www.esma.europa.eu/sites/default/files/2026-09/ESMA75-113276571-1721_Response_to_the_EC_consultation_MiCA_regulation_review.pdf) vroeg in september 2026 om die uitzondering juist smal te maken.
- Jij bent de bekende maker van de site. Reken er dus niet op dat de uitzondering geldt.
- Vraag ook na: regels tegen witwassen, sancties, en belasting op de sitekost.

Dit is geen juridisch advies. **Zonder dat antwoord gaat dit niet open met echt geld.**

## 10. Stappen, telkens met akkoord

1. Dit ontwerp. **Wacht op akkoord.**
2. De kluis in de extensie: vastzetten, openen, terughalen en terugvinden met 24 woorden. Alleen op je eigen testnet.
3. Een hele ruil op je eigen pc, met een nagemaakte Ethereum-keten en nep-USDC. Hier vallen we ook alles aan: te laat, liegende site, stilstaande keten, teruggedraaide blokken.
4. Aanbiedingen en prijs op ArcticOwl. Daarna de testnetwerken van Arbitrum, Base en Cronos met gratis test-USDC. Dat is openbaar, dus dat vraag ik apart.
5. Solana, op dezelfde manier.
6. Echt geld: pas na je uitdrukkelijke akkoord, de jurist en de livegang van Vigilum.

## 11. Wat jij moet beslissen

| Vraag | Mijn advies |
|---|---|
| Volgorde van de ketens | Arbitrum, Base, Cronos, Solana |
| Sitekost in het begin | 0% |
| Hoogste bedrag per ruil in het begin | 50 dollar |
| Wachttijd | altijd 181 blokken, ongeveer een uur |

Dezelfde kluis werkt later ook voor $LEX op Cronos.
