# Eigen ruilsite met sitekost

Stand: 25 december 2026.

- **Gebouwd en getest (stap 2):** de keten betaalt de sitekost uit. De node kan zulke opdrachten maken en de explorer toont ze.
- **Gebouwd en getest (stap 3):** de extensie toont en ondertekent de sitekost, en vraagt toestemming per ruilsite: zie [04-extensie.md](04-extensie.md).
- **Gebouwd en getest (stap 4):** de aparte ruilsite, op je eigen pc: http://localhost:8055. Voorlopige naam: ArcticOwl.

## 1. Wat is er beslist

- De ruilpagina komt op een eigen site, los van de site van de keten.
- Die site vraagt **0,20%** per ruil, voor het project. Een andere site mag een andere kost vragen, of 0%.
- Een token starten via die site kost **5,4 VGLM** voor het project, boven op de 10 VGLM voor de keten. Samen 15,4 VGLM.
- De keten zelf geeft de makers niets. Er is geen vast adres in de regels en geen voorrang voor één site.
- De 0,30% voor wie de pool vult, blijft zoals ze is.

## 2. Wat betaalt iemand?

Voorbeeld: tokens kopen voor 100 VGLM.

| | Kost | Voor wie |
|---|---|---|
| Pool, 0,30% | 0,30 VGLM | wie de pool gevuld heeft |
| Site, 0,20% | 0,20 VGLM | de ruilsite |
| Netwerkkost | ongeveer 0,0005 VGLM of meer | kostenpot en miners |

- **Kopen:** je betaalt 100,20 VGLM. De 100 gaat naar de pool, met daarin de 0,30.
- **Verkopen:** de sitekost gaat af van de VGLM die je krijgt.
- De sitekost is altijd in VGLM, nooit in een token.
- Liquiditeit geven of opnemen heeft geen sitekost.
- Een token starten rechtstreeks in de extensie heeft geen sitekost: dan betaal je alleen de keten.

## 3. Hoe het werkt in de keten

Een ruilopdracht krijgt twee extra velden die de gebruiker mee ondertekent: het **adres van de site** en haar **percentage**.
De laatste transactie van het blok, die nu al alle ruilen afrekent, betaalt ook de site.

| Regel | Waarom |
|---|---|
| Lukt de ruil niet, dan krijgt de site niets en krijg je alles terug, min de netwerkkost | je betaalt alleen voor een resultaat |
| Hoogstens 1% | een oneerlijke site kan niet meer vragen, ook niet als je niet oplet |
| Een sitekost onder 0,0004 VGLM wordt niet aangerekend | zo'n muntje uitgeven kost ongeveer evenveel als het waard is. Bij 0,20% is een ruil onder 0,2 VGLM dus zonder sitekost |
| Per blok één uitbetaling per site | minder ruimte en minder kleine munten |
| Zonder deze velden is er geen sitekost | bestaande opdrachten blijven werken |

De gezamenlijke prijs in een blok verandert niet door de sitekost. Een site met een hogere kost krijgt ook geen voorrang.

**Waarom niet gewoon een aparte betaling aan de site?** Dat kan zonder nieuwe regels, maar dan betaal je ook als de ruil mislukt.

**De kost van een tokenstart** is een gewone betaling in dezelfde transactie als het token. Zonder token is er dus geen betaling. De keten kent deze kost niet; de extensie toont ze apart en weigert meer dan 10 VGLM.

### De precieze regels (`src/consensus/pool.h`)

- Een gewone opdracht heeft 57 bytes gegevens. Met een site zijn het er 91: het adres van de site (32) en het percentage in stappen van 0,01% (2) komen erbij.
- Alleen kopen en verkopen kan met een site. Het percentage is 0,01% tot 1%. Elke andere vorm is ongeldig.
- **Kopen:** de sitekost zit in de munt van de opdracht, boven op het bedrag voor de pool. Zit er te weinig in, dan is de opdracht ongeldig.
- **Verkopen:** de sitekost gaat van de opbrengst af.
- Het minimum in de opdracht telt **vóór** de sitekost. De wallet rekent dat om en toont altijd bedragen na aftrek.
- De betalingen aan sites staan achteraan in de afrekening, één per site, in een vaste volgorde. Elke node rekent ze zelf na.
- De plaats waarvoor elke opdracht al betaalt (380 bytes) is genoeg. Die netwerkkost stijgt dus niet. De opdracht zelf is 35 bytes langer: 0,0000035 VGLM.

### Zelf proberen met de node

    vigilum-cli buytoken "token" 2.5 null "adres van de site" 20
    vigilum-cli selltoken "token" 150 null "adres van de site" 20

`20` betekent 0,20%. Zonder de laatste twee waarden is er geen sitekost.

### Getest

Uitkomst van 25 december 2026:

- **Miner:** het adres van de site vervangen, een ander bedrag, de betaling weglaten, dubbel zetten, splitsen of verplaatsen. Alles geweigerd, met echte nodes.
- **Onderweg:** het adres, het percentage of het hele veld van de site veranderen, ook als de miner de afrekening mee aanpast. Geweigerd, omdat de handtekening niet meer klopt.
- **Ongeldige opdrachten met een geldige handtekening:** 0%, meer dan 1%, te weinig munten voor de sitekost, een site bij liquiditeit, en een bedrag dat het rekenwerk wil laten overlopen. Geweigerd.
- **Prijs:** dezelfde ruilen met en zonder sitekost geven precies dezelfde pool. Een hogere sitekost geeft geen voorrang.
- **Terugdraaien:** verdwijnt een blok, dan verdwijnt ook de betaling aan de site.
- **Willekeurige invoer:** ongeveer 181 000 fuzzrondes zonder fout. Een tweede berekening gaf telkens hetzelfde bedrag.
- **Ingebouwde fouten:** 13 van 13 gevonden door de unittests, en 3 van 3 door de fuzztest.
- **Eigen testnet:** kopen, verkopen en een mislukte ruil gaven precies de verwachte bedragen. Een nieuwe, lege node controleerde daarna de hele keten van 4 402 blokken en kwam op dezelfde munten uit.

Niet getest: het echte internet en een audit.

**Gevolg:** de regels van de keten veranderen. Oude nodes weigeren een blok met een sitekost, dus alle nodes moeten eerst bijgewerkt zijn. Een vast startblok is op het testnet niet nodig: in de oude blokken kan zo'n opdracht niet voorkomen, want ze werd geweigerd. Pools, tokens en munten blijven bestaan. Na mainnet zou dezelfde wijziging veel moeilijker zijn, dus dit hoort ervoor.

## 4. Wat ziet de gebruiker?

De extensie toont vóór het ondertekenen een aparte regel, bijvoorbeeld: "Kost van deze site: 0,20 VGLM (0,20%)", met het adres. Het minimum dat ze toont, is na aftrek van alle kosten.
De wallet rekent zelf en vertrouwt de site niet.

De extensie moet ook met andere ruilsites werken, anders is er toch een monopolie. De gebruiker geeft daarvoor per site zelf toestemming.

### Een tekst over een token

Wie een token start, kan er een tekst van hooguit 280 tekens bij schrijven. Alleen de maker kan die later veranderen of leegmaken. Dat kost niets.

- **Wie is de maker?** Het kenmerk van een token is berekend uit de eerste ontvangst die de start betaalde. De sleutel van dat adres is dus de sleutel van de maker. Wie alle tokens koopt, wordt daarmee niet de maker. Met de 24 woorden komt de sleutel terug.
- **Ondertekenen:** de extensie ondertekent het token, het adres, de tijd en de tekst met ML-DSA-44, met een eigen context (`Vigilum message`). Zo'n handtekening is nooit geldig voor een betaling, en omgekeerd.
- **Controleren:** de site laat haar node de handtekening nakijken (RPC `verifymldsa`). Alleen een nieuwere tekst vervangt een oude. Een oude tekst kan dus niet opnieuw gestuurd worden.
- **Waar staat het?** Bij de site, niet op de keten. Op de keten zou een tekst nooit meer weg kunnen, ook niet als die strafbaar is of iemands gegevens bevat.

Eerlijk over de nadelen: elke site heeft haar eigen lijst. Een andere ruilsite of een tweede server toont een tekst alleen als die daar ook bewaard is. Wie de site beheert, kan een tekst verbergen, maar geen tekst namens de maker schrijven zonder dat de handtekening ontbreekt. Bezoekers zien die handtekening nu niet. Maak een back-up van het bestand: anders dan de index is het niet opnieuw te maken uit de keten.

De site toont de tekst als gewone tekst: geen opmaak en geen links. Eronder staat dat de maker dit schreef en dat de site het niet gecontroleerd heeft.

## 5. De sites

| | Site van de keten | Ruilsite |
|---|---|---|
| Inhoud | uitleg, explorer, risico's, downloads | tokens, prijzen, ruilen, pools, token starten |
| Kost | geen | 0,20% per ruil, 5,4 VGLM per tokenstart |
| Verwijst naar | een lijst met ruilsites | de explorer |

- De ruilsite mag zeggen dat ze van de maker van Vigilum is, want dat klopt. Ze zegt ook duidelijk dat ze 0,20% vraagt en dat andere sites kunnen bestaan.
- De code blijft open source. Wie een eigen site wil, kan ze overnemen en de eigen kost invullen.
- Tot de livegang draait de ruilsite op je eigen pc, op een eigen adres naast de andere site.

### Zelf een ruilsite draaien

    server.py ... --swap-port 8055 --swap-name "ArcticOwl" --swap-address "adres voor de kost" --explorer-url http://localhost:8054

- Naam en kosten staan in `contrib/vigilum/web/static/swap-sites.json`. `rate` is in stappen van 0,01%, `launch` in de kleinste eenheid. Beide mogen 0 zijn.
- Dezelfde lijst staat op de site van de keten. Een andere ruilsite komt er met één regel bij.
- Op de server staat alleen het adres, nooit een sleutel. Op het testnet maakt `testnet.sh` dat adres één keer aan in een aparte wallet `treasury`.
- `--swap-url` is het adres waar bezoekers de ruilsite vinden, als dat anders is dan in die lijst. Zo verwijst je eigen testnet naar je eigen pc.
- `--treasury-notes` is het bestand met de uitleg bij betalingen.
- `--bios` is het bestand met de teksten over tokens. Zonder deze keuze staat het naast de index, met `-bios` erachter.
- `--hidden-bios` is een bestand met de kenmerken van tokens waarvan deze site de tekst niet toont. Eén per regel, zonder herstart. Hun logo is dan ook weg.
- `--review-port` opent een pagina om logo's goed te keuren, alleen op die computer zelf. Zonder deze keuze is er nooit een logo zichtbaar.
- De naam ArcticOwl is voorlopig. Er is geen merkenonderzoek gedaan.

### Hoeveel je hebt

De site weet niet welke adressen van jou zijn, en de extensie vertelt het haar niet. Onder het bedrag staat daarom een knop die je wallet opent bij dezelfde ruil. Daar zie je hoeveel je hebt, en met **Alles** vul je dat in.

### Supply

Bij elk token staat hoeveel stuks er nog zijn: alles wat gemaakt is, min wat verbrand is.

### Verandering in 24 uur

De lijst met tokens toont hoeveel procent meer of minder VGLM een token kost dan 24 uur geleden: de prijs in de pool nu, tegenover die na het laatste blok van meer dan 24 uur oud. Had het token toen nog geen pool, dan staat er een streepje.

### Logo's van tokens

- Alleen wie het token gestart heeft, kan een logo sturen, met dezelfde sleutel als voor de tekst. Het staat niet op de keten.
- De extensie maakt er een PNG van 128 bij 128 pixels van. De server controleert het bestand en maakt het opnieuw uit alleen de pixels, zodat er niets anders in kan zitten. Links en SVG kunnen niet.
- Een logo is pas zichtbaar als de eigenaar van de site het goedkeurt (keuze van de eigenaar, 27 december 2026). Tot dan blijft het vorige staan. De maker kan zijn logo altijd zelf weghalen.
- Bij een logo staat altijd klein de sneeuwvlok van het kenmerk, want een logo kan nagemaakt zijn.
- Sinds 0.11.3 toont ook de extensie goedgekeurde logo's: bij je tokens, bij wat vaststaat en bij Ruilen. Ze vraagt ze aan de server die je hebt ingesteld. Tokens zonder logo blijven zonder.
- De goedkeurpagina luistert alleen op de computer zelf (`127.0.0.1`). Voor een server is een tunnel nodig: `ssh -L 8057:127.0.0.1:8056 ...`, en dan `http://localhost:8057`. Andere websites in dezelfde browser kunnen er niets op doen.
- De bewaking (`monitor.py --logos`) stuurt een bericht als er een logo wacht.

### Getest

Uitkomst van 25 december 2026:

- **Browsers:** kopen, verkopen, pool en tokenstart via de ruilsite in Chrome en Edge. In Firefox kopen, en van de tokenstart alleen het eerste scherm. Zonder toestemming doet de site niets.
- **Explorer:** alle houders en alle transacties van een token zijn vergeleken met de blokken van de node, ook nadat een blok vervangen was.
- **Treasury en fee pot:** bedragen vergeleken met de node, blok per blok. Wisselgeld telt niet als inkomst of uitgave.
- **Ingebouwde fouten in de server:** 9 van 9 gevonden.
- **Eigen testnet:** ArcticOwl kreeg precies 0,20% van een koop en een verkoop, en precies 5,4 VGLM voor een tokenstart.

Niet getest: Brave, het toestemmingsvenster van Chrome zelf, het echte internet en een audit.

## 6. Het geld van het project

- Alles komt binnen op één openbaar adres: **ArcticOwl Treasury**. Iedereen kan de inkomsten en uitgaven volgen.
- Typ "ArcticOwl Treasury" of "treasury" in de explorer. Die naam komt uit de instellingen van de server, niet uit de keten: op de keten zou iedereen de naam kunnen nemen.
- Een uitgave zonder uitleg krijgt zichtbaar "Nog niet uitgelegd". De keten bewijst het bedrag en het adres, niet waarvoor het was.
- Wisselgeld gaat terug naar hetzelfde adres. Dat gebeurt alleen als je betaalt met `treasury.py`:

      export VIGILUM_LOCAL_DIR=/root/.vigilum-testnet
      contrib/vigilum/treasury.py pay "adres" 1,25 "server, januari" "server, January"
      contrib/vigilum/treasury.py explain "kenmerk van de betaling" "uitleg" "explanation"

- De **fee pot** is iets anders. Dat is een getal in de regels van de keten, zonder adres en zonder sleutel. Typ "fee pot" in de explorer.
- Beter is een adres waarvoor 2 van 3 personen moeten tekenen. De keten kan dat al, de wallet nog niet. Dat moet er zijn voor er echt geld binnenkomt.
- De sleutel staat **nooit** op de server van de site. Daar staat alleen het adres.
- Het geld kan ontwikkeling, servers en een audit betalen. Een upgrade gaat pas in als miners en nodes ze zelf installeren.

## 7. Eerlijk over de nadelen

- Een ruil kost samen 0,50%. Wie dat te veel vindt, gaat naar een site die minder vraagt.
- Niemand is verplicht de sitekost te betalen: wie zelf een opdracht maakt met de node, betaalt ze niet.
- Ook de 5,4 VGLM is te vermijden, door het token rechtstreeks in de extensie te starten.
- De 10 VGLM voor de keten is het begin. Later kunnen houders daarover stemmen, tussen 0,01 en 10 VGLM; de 5,4 VGLM van de site beweegt dan mee: zie [08-stemmen.md](08-stemmen.md).
- De inkomsten zijn onzeker en kunnen nul zijn. Hierop hoort geen belofte aan anderen te steunen.
- Wordt de ruilsite gehackt, dan kan de aanvaller het adres van de sitekost vervangen. De gebruiker verliest daardoor hooguit 1%, maar het project loopt inkomsten mis.
- Wie een kost vraagt voor ruilen, kan sneller als dienstverlener gelden onder MiCA dan wie alleen software aanbiedt. Er kan ook belasting op komen. **Vraag dit aan een jurist voor de ruilsite publiek gaat.** Dit is geen juridisch advies.

## 8. Stappen, telkens met akkoord

1. Dit ontwerp. **Klaar.**
2. De regel in de keten, met tests, fuzzing en nagebootste aanvallen. **Klaar.**
3. Node-wallet en extensie: de sitekost tonen en ondertekenen, en toestemming per site. **Klaar.**
4. De aparte ruilsite, en een proef op het testnet. **Klaar, wacht op akkoord.**

## 9. Beslist

- **Ruilen in de extensie zelf, zonder site:** 0% sitekost. Zo blijft de wallet neutraal.
- **Adres van de ruilsite:** voorlopig `dex.vigilum.network`. Een eigen naam kan later nog.
