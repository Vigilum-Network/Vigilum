# Stemmen op Vigilum (DAO-pagina)

Stand: 26 december 2026. De bindende stemming, de extensie, de pagina en de adviesvragen zijn gebouwd (deel 12). Op het eigen testnet staan ze nog niet. **Niet geauditeerd.**

## 1. In het kort

- Wie VGLM heeft, stemt met zijn eigen munten. Je geeft ze nooit af en kunt er altijd aan.
- Er zijn twee soorten vragen:

| Soort | Voorbeeld | Wat gebeurt er met de uitslag? |
|---|---|---|
| **Bindend** | Wat kost een token starten? | De keten voert het zelf uit. Niemand kan het tegenhouden of aanpassen |
| **Advies** | Wat doen we met geld uit de ArcticOwl Treasury? | Iedereen ziet de uitslag. De eigenaar van de wallet moet het zelf uitvoeren |

- De belangrijkste regels van Vigilum staan vast. Daar kan niemand over stemmen.
- De eerste stemming begint precies een jaar na de start: in blok 1 577 881.

## 2. Waarom stemmen over de tokenkost?

De kost is er om rugpulls en neptokens af te remmen. Alleen daarmee stop je ze niet: zie [09-rugpulls.md](09-rugpulls.md).

Een token starten kost nu 10 VGLM extra, bovenop de gewone netwerkkost. Dat geld gaat naar de fee pot. Zou één VGLM ooit 10 000 dollar waard zijn, dan kost een token 100 000 dollar. Dat is een rekenvoorbeeld, geen verwachting.

De keten kent de dollarprijs niet, en mag er ook niet op vertrouwen: zo'n prijs kan iemand sturen. Mensen kunnen het wel beoordelen.

## 3. Wat vaststaat en wat niet

| Hier kan over gestemd worden | Hier nooit |
|---|---|
| De extra kost voor een token: tussen **0,01 en 10 VGLM** | Het maximum van 54 000 000 VGLM |
| | De uitgifte: 54 jaar, elk jaar 4% minder |
| | De fee pot en de verdeling in jaar 55 tot 108 |
| | Munten van iemand afnemen, bevriezen of terugdraaien |
| | De post-quantum handtekeningen |
| | De bloktijd van 20 seconden |

- De bovengrens blijft 10 VGLM: duurder dan bij de start wordt het nooit.
- De ondergrens is er omdat elk token voor altijd plaats inneemt op alle nodes. Gratis tokens zouden de keten volspammen.
- De ondergrens van 0,01 is beslist op 25 december 2026.
- De kost mag dus ook weer omhoog, tot hoogstens 10. Dat is nodig als er te veel spam komt.

"Nooit" betekent: niet via een stemming. Wie de code verandert, maakt een andere keten. Elke node-eigenaar kiest zelf of die meegaat.

## 4. Hoe een bindende stemming verloopt

Er is elke drie maanden één vaste vraag: **wat moet er met de tokenkost gebeuren?** Niemand hoeft ze aan te vragen, dus niemand kan ze ook tegenhouden.

De antwoorden zijn: **de helft**, **hetzelfde** of **het dubbele**.

| Dag | Wat |
|---|---|
| 1 tot 14 | Stemmen |
| 15 tot 21 | De munten moeten blijven staan. Wie ze verplaatst, trekt zijn stem in |
| Einde van dag 21 | Alle nodes tellen zelf en komen op dezelfde uitslag uit |
| Na dag 28 | Is de uitslag geldig, dan geldt de nieuwe kost |

De dagen worden geteld in blokken: 4 320 per dag.

**Zo stem je:** je stuurt munten naar jezelf met een stembriefje eraan. Dat ziet eruit als elke andere betaling en kost ongeveer 0,0004 VGLM. De munten blijven van jou. Tijdens de stemming kun je ze gewoon uitgeven, maar dan telt die stem niet meer.

**Waarom moeten de munten blijven staan?** Anders kan iemand munten kopen, stemmen en ze meteen weer verkopen. Dezelfde munt kan ook nooit twee keer tellen: ze staat maar op één plek.

**Een uitslag geldt alleen als:**

- minstens **10%** van alle VGLM in omloop meedoet, en
- minstens **twee derde** van de stemmen hetzelfde wil.

Anders blijft alles zoals het is.

**Hoe snel kan het zakken?** Hoogstens de helft per drie maanden: 10, 5, 2,5, 1,25. Na een jaar is dat 0,625 VGLM, na tweeënhalf jaar ongeveer 0,01. Zo kan één verkeerde uitslag nooit veel schade doen.

## 5. Adviesvragen, zoals over de Treasury

- Je stemt op dezelfde manier, met een notitie bij je betaling in plaats van een stembriefje. Iedereen kan de stemmen natellen op de keten.
- De keten voert niets uit. De ArcticOwl Treasury is een wallet met een eigenaar.
- Na de stemming zet de eigenaar bij de uitslag wat hij doet: uitvoeren, of niet en waarom. De betaling krijgt een link in de explorer, zoals nu al kan.
- In het begin stelt alleen de eigenaar van ArcticOwl vragen over die Treasury. Het is zijn wallet.
- **Er is geen winstdeling.** Een vraag als "verdeel de Treasury onder de houders" laten we niet toe zonder jurist.

De fee pot is iets anders. Die heeft geen eigenaar en geen sleutel. Daar valt dus niets over te beslissen.

De 5,4 VGLM die ArcticOwl zelf vraagt per token is ook geen regel van de keten. Mijn voorstel: laat die kost altijd meedalen, op 54% van de kost van de keten. Dan blijft de verhouding gelijk aan nu.

## 6. Wie mag stemmen?

| Manier | Voordeel | Nadeel |
|---|---|---|
| **Munten** (mijn keuze) | Iedereen met VGLM telt mee, en iedereen kan natellen | Wie veel heeft, beslist meer |
| Miners | Eenvoudig te tellen | Gewone houders hebben niets te zeggen |
| Eén persoon, één stem | Voelt het eerlijkst | Onmogelijk zonder identiteitscontrole. Iemand kan duizend wallets maken |

Munten in een pool, of op een exchange, stemmen niet mee voor de eigenaar. Een exchange zou er wel zelf mee kunnen stemmen.

## 7. Eerlijk over de risico's

| Risico | Wat we doen | Wat blijft |
|---|---|---|
| **Grote houders beslissen.** In één [onderzoek naar DAO's](https://www.fdsm.fudan.edu.cn/abr2025/ABR_2025_010_full%20paper.pdf) had de grootste 10% van de stemmers ongeveer 76% van de macht | Alleen de tokenkost, met vaste grenzen en kleine stappen | Dit is niet op te lossen |
| **Jij als oprichter.** Wie in het begin veel mint, heeft veel stemmen | Een jaar wachten. Mijn advies: zeg openbaar met welk adres je stemt, of stem niet mee | Niemand kan dat afdwingen |
| **Weinig stemmers.** In datzelfde onderzoek deed gemiddeld ongeveer 6% mee | Onder 10% verandert er niets | Het kan zijn dat er nooit een geldige uitslag komt |
| **Miners weigeren stemmen** | 14 dagen de tijd: één eerlijke miner is genoeg | Wie bijna alle rekenkracht heeft, kan stemmen tegenhouden |
| **Stemmen kopen** | Weinig te winnen bij deze vraag | Niet te stoppen |
| **Minder privé** | De wallet waarschuwt en kiest standaard zo weinig mogelijk munten | Iedereen ziet dat munten in één stem samen horen |
| **Fout in de code** | Tests, aanvallen nabootsen, zoals bij de pools | Geen audit |

Ter vergelijking: [Decred](https://docs.decred.org/governance/consensus-rule-voting/overview/), dat ook mining heeft, vraagt 10% deelname en 75% meerderheid voor nieuwe regels.

## 8. De pagina

De pagina komt op de site van de chain, met een eigen tab DAO, en niet op ArcticOwl. Ze toont:

1. **Nu:** de tokenkost, de lopende stemming en hoeveel tijd er nog is.
2. **De stand:** hoeveel VGLM voor elk antwoord, en of de 10% gehaald is.
3. **Stem:** kies een antwoord en hoeveel VGLM je laat meetellen. Tekenen doe je in de extensie.
4. **Eerdere uitslagen,** en bij adviesvragen wat ermee gedaan is.
5. **Wat vaststaat:** de lijst uit deel 3.

Ook erbij: "Vigilum is niet geauditeerd."

De site telt niet zelf. Ze toont wat de node telt. Met een eigen node kun je alles nakijken.

## 9. Dit moet beslist zijn voor de livegang

De kost is een regel van de keten. Een nieuwe regel later toevoegen kan alleen als **alle** nodes tegelijk een nieuwe versie nemen. Wie dat niet doet, belandt op een andere keten.

Daarom drie mogelijkheden:

| | Voordeel | Nadeel |
|---|---|---|
| **A. De bindende stemming er nu in**, eerste stemming na een jaar (mijn advies) | Later is geen grote update nodig | Meer code om te testen voor de start |
| B. Alleen adviesstemmen | Veel minder werk, geen nieuwe regel in de keten | Verlagen kan alleen met een update van alle nodes |
| C. Geen stemming, wel meteen een lagere kost, bijvoorbeeld 1 VGLM | Het eenvoudigst | Vast getal, en niemand kent de latere waarde |

## 10. Juridisch, na te kijken door een jurist

- Verandert stemrecht hoe VGLM bekeken wordt onder MiCA of andere regels?
- Mag je houders laten adviseren over geld van ArcticOwl, en wat moet je er dan bij zeggen?
- Een DAO is op zichzelf geen bescherming: de eigenaar van een wallet blijft verantwoordelijk.

Dit is geen juridisch advies.

## 11. Stappen, telkens met akkoord

1. Dit ontwerp. **Akkoord: keuze A.**
2. De regel in de keten: stembriefjes, tellen, teruggedraaide blokken, grenzen. Met tests en nagebootste aanvallen. Ook stemmen met de wallet van de node. **Gebouwd: zie deel 12.**
3. Stemmen in de extensie, en de pagina bij de explorer. **Gebouwd: zie deel 12.** Nog niet op je eigen testnet: die nodes kennen de regel nog niet.
4. Adviesvragen. **Gebouwd: zie deel 12.**
5. Proberen op je eigen testnet, met een stemming van een uur. **Gedaan op 26 december 2026.** Uitslag in blok 10713: houden 2.791,82 VGLM, halveren 1.000 VGLM, nodig 1.645,24 VGLM. Geldig, dus de kost blijft 10 VGLM. Drie nodes en de site gaven hetzelfde. Een echte verandering van de kost is alleen in de automatische tests gezien, nog niet op dit testnet. Op dat testnet geldt eenmalig een korte planning: start in blok 9874, stemmen tot en met blok 10433, tellen in blok 10713, de kost verandert in blok 10994. Dat staat alleen op de tak `proefstemming`. In de gewone code blijft de eerste stemming na een jaar beginnen.

## 12. Wat gebouwd is

### Het stembriefje

Een stembriefje is een gewone uitgang met 7 bytes ervoor:

```
05 <nummer van de stemming: 4 bytes> <antwoord: 1 byte> OP_DROP OP_0 <32 bytes: eigenaar>
```

Antwoord: 1 = de helft, 2 = hetzelfde, 3 = het dubbele. Elke andere waarde is ongeldig, en zo'n transactie komt niet in een blok. Stemming 0 is de eerste.

Alleen de eigenaar kan de munten uitgeven, net als bij een gewone uitgang.

### Tellen

- Elk blok onthoudt de stand: de kost, de kost die eraan komt, en de munten per antwoord. Dat werkt zoals bij de fee pot.
- Een stembriefje telt vanaf het blok waarin het staat, als dat in de 14 stemdagen valt. Wordt het uitgegeven voor de telling, dan gaat het er weer af.
- Wordt een blok teruggedraaid, dan geldt vanzelf weer de stand van het blok ervoor.
- "In omloop" zijn alle munten die tot de telling gemaakt zijn, zonder de fee pot.
- Daalt of stijgt de kost, dan geldt dat vanaf één bepaald blok. Een tokenstart die te weinig betaalt en nog wacht, valt dan uit de wachtrij.

Code: `src/consensus/vote.cpp` (de regel), `src/validation.cpp` (blokken), `src/wallet/rpc/vigilum.cpp` (de wallet).

### Stemmen met de node

| Opdracht | Wat |
|---|---|
| `vigilum-cli getvoteinfo` | De kost nu, de stand, en wanneer de volgende stap komt |
| `vigilum-cli vote "halve" 25` | Stem met 25 VGLM voor de helft. Ook: `"keep"` en `"double"` |
| `vigilum-cli vote "withdraw"` | Trek je stemmen in |

- Stem je opnieuw, dan vervangt dat je vorige stem.
- De wallet gebruikt munten die stemmen niet voor andere betalingen, tot er geteld is. Kies je ze zelf uit, of verstuur je alles met `sendall`, dan trek je je stem wel in.
- Een handtekening is groot. Met veel kleine munten maakt de wallet daarom meer transacties, van hoogstens 20 munten elk.
- De kost van een stem verhoog je niet achteraf met `bumpfee`. Stem dan gewoon opnieuw.

### Stemmen met de extensie

**Weggehaald in 0.11.2 (28 december 2026), op vraag van de eigenaar.** Stemmen over de tokenkost kan met de wallet van je eigen node (`vigilum-cli vote`). Adviesvragen kan nu geen enkele wallet beantwoorden. De eerste stemming op het openbare testnet begint bij blok 1 577 881. Wat hieronder staat, beschrijft hoe het was; de code staat in de geschiedenis van de broncode (0.11.1).

Knop **Stemmen** op het eerste scherm. Je ziet de kost, de datums en wat je nu stemt. Je kiest een antwoord en een bedrag, of alles.

- Je ziet alles nog eens voor je je wachtwoord invult: antwoord, bedrag, netwerkkost en tot wanneer de munten moeten blijven staan.
- Stem je opnieuw, dan vervangt dat je vorige stem. Intrekken kan met een knop, ook nog na de 14 stemdagen, zolang er niet geteld is.
- Gewone betalingen laten munten met een stem staan. Heb je zonder die munten niet genoeg, dan zegt de wallet dat.
- Veel kleine munten: hoogstens 25 per transactie. De wallet maakt er dan meer, met één keer je wachtwoord.
- Je stem kan een klein beetje hoger zijn dan je bedrag: een rest onder 0,00012 VGLM is te klein om terug te geven en stemt mee.
- De extensie rekent een tokenstart met de kost van dat moment, en weigert een kost buiten 0,01 tot 10 VGLM.

### De tab DAO

`/dao` (de oude link `/explorer#/vote` stuurt door): de kost nu, de stand per antwoord, of er genoeg stemmers zijn, de datums, en de laatste twaalf uitslagen. De server vraagt alles aan de node en telt zelf niets. Stemmen doe je in de extensie; de knop op de pagina werkt alleen op een site die je zelf hebt toegelaten.

Een ruilsite vraagt voor een start telkens hetzelfde deel van de ketenkost. Bij ArcticOwl is dat 54%: 5,4 VGLM bij een kost van 10, en 2,7 bij een kost van 5.

### Adviesvragen

De keten kent deze vragen niet. Een antwoord is een gewone betaling aan jezelf, met een notitie erbij:

```
OP_RETURN "VGLMA1" <vingerafdruk van de vraag: 32 bytes> <antwoord: 1 byte, vanaf 1>
```

- **Wat telt:** de munten in de eerste uitgang van die betaling, als die in een blok van `start` tot en met `voting_ends` staat en niet uitgegeven is tot en met blok `count`. Alleen de eerste goede notitie telt.
- **De vingerafdruk** is SHA-256 van de hele vraag: wie ze stelt, titel, uitleg, antwoorden, datums en netwerk, in twee talen. Verandert er één letter, dan is het een andere vraag en begint die op nul. De extensie rekent de vingerafdruk zelf na en toont een vraag die niet klopt niet.
- **Eén munt, één stemming.** Een munt die al meedoet, blijft daar tot er geteld is. Wil je aan twee stemmingen meedoen, verdeel dan je munten. Plan vragen dus liefst niet tijdens de stemming over de tokenkost.
- **Onder 10% deelname** staat er "te weinig stemmers om er iets uit te besluiten". Daarboven toont de pagina het antwoord met de meeste stemmen. Niets gebeurt vanzelf.

**Een vraag stellen:** zet ze in een bestand en geef dat aan de server met `--questions <bestand>`. Een foute vraag wordt overgeslagen, met een regel in het logboek.

```json
[{
  "from": "ArcticOwl", "start": 100000, "voting_ends": 160479, "count": 190719,
  "title": {"nl": "Waaraan eerst?", "en": "What first?"},
  "text": {"nl": "Uitleg.", "en": "Explanation."},
  "answers": [{"nl": "Een audit", "en": "An audit"}, {"nl": "Nog niets", "en": "Nothing yet"}],
  "done": {"nl": "Wat we doen.", "en": "What we do.", "txid": null}
}]
```

14 dagen zijn 60 480 blokken, 21 dagen 90 720. Er zijn 2 tot 6 antwoorden. `done` schrijf je pas na de telling; het hoort niet bij de vingerafdruk.

**Eerlijk hierover:**

- Wie de server beheert, kiest welke vragen er staan en kan er een weghalen. De antwoorden blijven op de keten, maar zonder de tekst weet niemand waarover ze gingen. Zet elke vraag dus ook ergens anders openbaar.
- De naam bij "gevraagd door" is tekst. De keten bewijst niet wie de vraag stelde.
- Stel geen vraag over geld verdelen onder houders zonder jurist. De software houdt dat niet tegen.
- De wallet van de node kan nog geen adviesvragen beantwoorden, alleen de extensie. Hij weet ook niet dat munten aan een adviesvraag meedoen.

### Proberen

Op regtest duurt een dag één blok: `-testmldsa -testblocksperyear=<n> -testfirstvote=<blok>`.

De tests staan in `src/test/vigilum_vote_tests.cpp` en `test/functional/feature_vigilum_votes.py`. Voor de pagina: `test/functional/tool_vigilum_votes.py`. Voor adviesvragen: `tool_vigilum_advice.py`.

### Goed om te weten

- Oude versies van de node kennen deze regel niet. Alle nodes van een keten moeten dus deze versie hebben, uiterlijk voor de eerste stemming.
- Een pruned node kan de stand niet narekenen zonder alles opnieuw te downloaden.
