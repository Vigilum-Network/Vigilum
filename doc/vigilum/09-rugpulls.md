# Bescherming tegen rugpulls

Stand: 25 december 2026. **Gebouwd en getest op het testnet: vastzetten, terughalen en de waarschuwingen.** Niet geauditeerd.

## 1. Wat we willen

Een rugpull is een token waarvan de maker er met het geld van de kopers vandoor gaat. Dat is nooit helemaal te voorkomen. Wel kunnen we het duurder maken, en vooral: **zichtbaar voor je koopt.**

| Hoe het gaat | Kan dat op Vigilum? |
|---|---|
| De maker maakt later tokens bij | Nee, dat kan nooit |
| De maker bevriest tokens van kopers | Nee, dat bestaat niet |
| De maker laat verkopen duur worden of mislukken | Nee, de regels zijn voor elk token gelijk |
| De maker haalt de pool leeg | **Ja**, tenzij die vaststaat |
| De maker houdt veel tokens en verkoopt ze in één keer | **Ja** |

## 2. De kost voor een token

Starten kost 10 VGLM extra. Via een stemming kan dat zakken, nooit lager dan **0,01 VGLM**: zie [08-stemmen.md](08-stemmen.md).

De kost stopt mensen die snel tientallen neptokens maken. Hij stopt niemand die veel wil stelen, en hij helpt minder zolang VGLM weinig waard is. Daarom is er meer nodig.

## 3. De pool vastzetten

Wie een pool start, krijgt aandelen. Alleen met die aandelen kun je geld uit de pool halen. De maker kan ze naar een adres sturen dat pas na een datum opengaat. **Daar is geen nieuwe regel in de keten voor nodig.**

Geprobeerd op een testketen, op 25 december 2026:

| Poging | Uitkomst |
|---|---|
| Alle aandelen vastzetten | gelukt |
| De maker haalt ze te vroeg terug | geweigerd |
| Het tijdslot weglaten | geweigerd |
| Meteen de pool leeghalen met vastgezette aandelen | geweigerd |
| Ruilen terwijl de pool vaststaat | gelukt |
| Een andere sleutel, na de datum | geweigerd |
| Terughalen na de datum, met de juiste sleutel | gelukt |

- Niemand kan het slot vroeger openen, ook de maker, ArcticOwl of de miners niet.
- Bij het vastzetten komt een klein openbaar briefje mee met de datum. De explorer rekent na of het klopt. De maker kan er dus niet over liegen.
- De maker verdient intussen gewoon zijn deel van de 0,30%.
- Met hetzelfde slot kan de maker ook zijn eigen tokens vastzetten.

### Zelf vastzetten

1. Open je aandelen in de extensie en kies "Vastzetten", of klik op ArcticOwl op "Pool vastzetten".
2. Kies hoeveel (25 tot 100%) en hoelang (10 minuten om te proberen, of 1 tot 24 maanden).
3. Vink aan dat je er niet aan kunt tot die datum, en onderteken.

Na de datum staat er "het slot is open" in je wallet. Dan kies je "Terughalen". De keten kijkt naar de middelste tijd van de laatste 11 blokken, dus het kan enkele minuten langer duren dan de klok zegt. Een slot kan uiterlijk tot januari 2038 lopen.

### Voor altijd: verbranden

Aandelen op het burn-adres kan niemand er ooit uit halen (zie `04-extensie.md`). De site en de wallet tellen ze mee als vastgezet, zonder einddatum. Verbrande tokens tellen niet mee als houder. De waarschuwing voor een groot adres rekent met de tokens die overblijven, dus verbranden kan een groot adres niet verbergen.

### Hoe het precies werkt

- Script van het slot: `<tijd> OP_CHECKLOCKTIMEVERIFY OP_DROP <publieke sleutel> OP_CHECKSIG`. Het adres is de SHA-256 van dat script, zoals bij elk adres.
- De sleutel is die van de eerste munt die je in dezelfde transactie uitgeeft. Die sleutel is dus al te zien in de transactie zelf.
- Het briefje is een `OP_RETURN` met `VGLML1` en de tijd (4 bytes).
- De explorer neemt de sleutel en de tijd, rekent het adres uit, en telt het slot alleen als de aandelen echt naar dat adres gingen. Een vals briefje doet dus niets.
- Met alleen je 24 woorden vindt je wallet het slot terug.

## 4. Wat een koper ziet

Elke tokenpagina en het ruilscherm tonen feiten, geen oordeel:

| Feit | Rood als |
|---|---|
| Hoeveel van de pool vaststaat, en tot wanneer | minder dan 80%, of korter dan 30 dagen |
| Hoeveel tokens het grootste adres heeft, zonder de pool | meer dan 20% |
| Hoe oud het token is | jonger dan 7 dagen |
| Hoeveel de prijs verschuift door jouw ruil | meer dan 1% |

- Bij een rood punt vraagt de extensie een extra bevestiging, met de reden erbij.
- De maker telt mee als "grootste adres". Een adres dat 30 dagen of langer vaststaat telt niet mee.
- De grenzen zijn een voorstel. Ze staan in de site, niet in de keten.
- **We schrijven nooit "veilig" of "gecontroleerd".** Alleen wat er te zien is.
- **Vastzetten is niet verplicht** (beslist op 25 december 2026). ArcticOwl stelt 12 maanden voor, en de maker mag weigeren. Dan krijgt het token overal het label **"Pool staat niet vast: de maker kan die leeghalen"**. De maker kan dat label niet weghalen, behalve door de pool alsnog vast te zetten.

## 5. Wat overblijft

- Iemand verdeelt zijn tokens over vijftig adressen. Dan lijkt er geen grote houder te zijn.
- Iemand wacht tot het slot opengaat.
- Een maker verkoopt zijn eigen tokens in de vastgezette pool. De pool blijft staan, maar de prijs zakt.
- Iemand maakt een token met de naam van een bekend project. Alleen het nummer van het token is uniek.
- De extensie krijgt deze feiten van de server die je gebruikt. Een server die liegt, kan een waarschuwing weglaten. Hij kan je munten niet nemen.
- Een andere site kan deze waarschuwingen weglaten. De extensie toont ze daarom zelf ook.

## 6. Stappen, telkens met akkoord

1. Dit ontwerp. Goedgekeurd op 25 december 2026.
2. Gebouwd: vastzetten en terughalen in de extensie, met tests.
3. Gebouwd: de feiten en waarschuwingen in de explorer, op ArcticOwl en in de extensie.
