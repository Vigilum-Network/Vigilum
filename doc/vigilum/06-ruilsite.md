# Eigen ruilsite met sitekost: ontwerp

Stand: 25 december 2026. **Dit is een ontwerp. Er is nog niets van gebouwd.**

## 1. Wat is er beslist

- De ruilpagina komt op een eigen site, los van de site van de keten.
- Die site vraagt **0,20%** per ruil, voor het project. Een andere site mag een andere kost vragen, of 0%.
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
- Liquiditeit geven of opnemen en een token starten krijgen geen sitekost.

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

**Gevolg:** de regels van de keten veranderen. Op het testnet kan dat vanaf een afgesproken blok. Pools, tokens en munten blijven bestaan. Na mainnet zou dezelfde wijziging veel moeilijker zijn, dus dit hoort ervoor.

## 4. Wat ziet de gebruiker?

De extensie toont vóór het ondertekenen een aparte regel, bijvoorbeeld: "Kost van deze site: 0,20 VGLM (0,20%)", met het adres. Het minimum dat ze toont, is na aftrek van alle kosten.
De wallet rekent zelf en vertrouwt de site niet.

De extensie moet ook met andere ruilsites werken, anders is er toch een monopolie. De gebruiker geeft daarvoor per site zelf toestemming.

## 5. De sites

| | Site van de keten | Ruilsite |
|---|---|---|
| Inhoud | uitleg, explorer, risico's, downloads | tokens, prijzen, ruilen, pools, token starten |
| Kost | geen | 0,20% per ruil |
| Verwijst naar | een lijst met ruilsites | de explorer |

- De ruilsite mag zeggen dat ze van de maker van Vigilum is, want dat klopt. Ze zegt ook duidelijk dat ze 0,20% vraagt en dat andere sites kunnen bestaan.
- De code blijft open source. Wie een eigen site wil, kan ze overnemen en de eigen kost invullen.
- Tot de livegang draait de ruilsite op je eigen pc, op een eigen adres naast de andere site.

## 6. Het geld van het project

- Alles komt binnen op één openbaar adres. Iedereen kan de inkomsten en uitgaven volgen.
- Beter is een adres waarvoor 2 van 3 personen moeten tekenen. De keten kan dat al, de wallet nog niet. Dat moet er zijn voor er echt geld binnenkomt.
- De sleutel staat **nooit** op de server van de site. Daar staat alleen het adres.
- Het geld kan ontwikkeling, servers en een audit betalen. Een upgrade gaat pas in als miners en nodes ze zelf installeren.

## 7. Eerlijk over de nadelen

- Een ruil kost samen 0,50%. Wie dat te veel vindt, gaat naar een site die minder vraagt.
- Niemand is verplicht de sitekost te betalen: wie zelf een opdracht maakt met de node, betaalt ze niet.
- De inkomsten zijn onzeker en kunnen nul zijn. Hierop hoort geen belofte aan anderen te steunen.
- Wordt de ruilsite gehackt, dan kan de aanvaller het adres van de sitekost vervangen. De gebruiker verliest daardoor hooguit 1%, maar het project loopt inkomsten mis.
- Wie een kost vraagt voor ruilen, kan sneller als dienstverlener gelden onder MiCA dan wie alleen software aanbiedt. Er kan ook belasting op komen. **Vraag dit aan een jurist voor de ruilsite publiek gaat.** Dit is geen juridisch advies.

## 8. Stappen, telkens met akkoord

1. Dit ontwerp.
2. De regel in de keten, met tests, fuzzing en nagebootste aanvallen.
3. Node-wallet en extensie: de sitekost tonen en ondertekenen, en toestemming per site.
4. De aparte ruilsite, en een proef op het testnet.

## 9. Nog te beslissen

- **Ruilen in de extensie zelf, zonder site.** Voorstel: daar 0%. Zo blijft de wallet neutraal, maar je loopt daar sitekosten mis.
- **Naam en adres van de ruilsite.** Voorstel: voorlopig `dex.vigilum.network`, zonder extra kosten voor een tweede domein. Een eigen naam staat verder los van de keten en kan later nog.
