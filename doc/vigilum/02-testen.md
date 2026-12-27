# Vigilum testen

Voor ontwikkelaars en nieuwsgierigen. De uitkomsten van fase 5 staan in [het ontwerp, hoofdstuk 16](00-ontwerp.md).

> Tests vinden fouten, maar bewijzen niet dat er geen meer zijn. Vigilum is niet geauditeerd.

## Gewone tests

```
ctest --test-dir build -j6
build/test/functional/test_runner.py -j11
```

Bouw niets terwijl deze tests lopen: de nodes reageren dan te traag en tests vallen onterecht uit.

## Aanvallen en stresstests

| Test | Wat gebeurt er? |
|---|---|
| `feature_vigilum_attacks.py` | Kapotte kopieën van goede blokken, een blok met een valse handtekening, en vloedgolven van nepbetalingen |
| `feature_vigilum_randomx_dos.py` | Nepblokken die een node telkens een nieuwe RandomX-sleutel van 256 MB willen laten maken |
| `feature_vigilum_double_spend.py` | Een aanvaller met de meeste rekenkracht draait een betaling terug: lukt tot 180 blokken, niet bij 181 |
| `feature_vigilum_many_nodes.py` | 16 nodes met splitsingen, netwerkbreuken, crashes en betalingen tegelijk. Daarna moet elke munt kloppen |
| `feature_vigilum_tokens.py` | Tokens starten, versturen en ruilen. Tokens bijmaken, verliezen of stelen lukt niet, ook niet voor een miner |
| `feature_vigilum_pools.py` | Pools starten, ruilen, liquiditeit geven en terugnemen, ook met reorgs en herstarts. Een miner die de afrekening vervalst, een pool wil leeghalen of de kost van een ruilsite wil afpakken, wordt geweigerd |
| `feature_vigilum_votes.py` | Stemmen over de tokenkost: op het juiste blok beginnen en stoppen, van gedacht veranderen, dubbel stemmen, valse stembriefjes, teruggedraaide blokken, crashes, en stemmen met de wallet |
| `tool_vigilum_votes.py` | De stempagina: de stand, de uitslagen en elk stembriefje vergeleken met een eigen telling van alle blokken, ook na teruggedraaide blokken en met een nieuwe index |
| `tool_vigilum_advice.py` | Adviesvragen: eerste en laatste blok, munten die te vroeg weggaan, valse en dubbele notities, foute vragen, een vraag die achteraf verandert, teruggedraaide blokken en een nieuwe index |
| `feature_vigilum_stress.py` | Volle blokken van 1,33 MB, het zwaarst mogelijke rekenwerk en een volle wachtrij |

De laatste drie duren langer en draaien niet standaard mee. Start ze zo:

```
build/test/functional/test_runner.py feature_vigilum_double_spend.py feature_vigilum_many_nodes.py feature_vigilum_stress.py
```

`feature_vigilum_many_nodes.py` gebruikt telkens ander toeval. Het gebruikte getal staat bovenaan in de uitvoer; met `--randomseed=<getal>` herhaal je dezelfde keuzes.

`contrib/vigilum/attack-simulation.py` berekent wat oneerlijke miners kunnen winnen. Dat is een model, geen test van de node.

## Verspreiding meten

    sudo contrib/vigilum/measure-spreading.py --delay 100 --mbit 20
    sudo contrib/vigilum/measure-spreading.py --slow-payments

Dit start een paar nodes, elk in een eigen netwerk met vertraging en een begrensde uploadsnelheid, en meet hoelang blokken en betalingen onderweg zijn. De uitkomsten staan in [05-dex.md](05-dex.md).

## Fuzzing

Bij fuzzing krijgt een onderdeel miljoenen willekeurige en half-geldige invoeren. Crasht het, leest het buiten zijn geheugen of klopt een regel niet, dan wordt de invoer bewaard.

Bitcoin Core gebruikt daarvoor Clang en libFuzzer. Vigilum heeft daarnaast een kleine eigen motor die met GCC en ccache werkt (`contrib/vigilum/fuzz-engine.cpp`). Hij onthoudt invoer die nieuwe code bereikt en verandert die verder. AddressSanitizer en UndefinedBehaviorSanitizer controleren mee. De motor is eenvoudiger en trager dan libFuzzer; met Clang werken dezelfde tests ook.

```
contrib/vigilum/fuzz-build.sh /pad/naar/bouwmap 6
FUZZ=vigilum_script /pad/naar/bouwmap/bin/fuzz corpus/vigilum_script 600
```

Het tweede getal is de duur in seconden. Eén bewaarde invoer herhalen: `FUZZ=<test> .../bin/fuzz <bestand>`.

| Test | Regel die altijd moet gelden |
|---|---|
| `vigilum_issuance` | 108 jaar met willekeurige kosten en claims: nooit meer dan 54 miljoen, geen munt verdwijnt, en de pot eindigt op nul |
| `vigilum_script` | Alleen een script waarvan de hash klopt, kan een munt uitgeven |
| `vigilum_sign` | Een handtekening van de wallet is geldig, en ongeldig zodra de betaling verandert |
| `vigilum_mldsa_verify` | Alleen precies de juiste handtekening, sleutel en boodschap zijn geldig |
| `vigilum_words` | 24 woorden hebben hooguit één betekenis |
| `vigilum_tokens` | Per token gaat er evenveel in als uit; een tweede, eenvoudige telling geeft hetzelfde antwoord |
| `vigilum_swaps` | Iedereen krijgt dezelfde prijs en minstens zijn minimum, niemand valt onnodig weg, en de pool verliest nooit waarde |
| `vigilum_pools` | In een afrekening gaat er evenveel in als uit, iedereen krijgt iets terug, elke ruilsite krijgt precies haar kost volgens een tweede berekening, en terugdraaien herstelt elke pool precies |
| `vigilum_asert` | De moeilijkheid blijft binnen haar grenzen en daalt nooit doordat een blok sneller kwam |

Met `TEST_VIGILUM_RULES=1` draaien de geërfde fuzztests die de keten op regtest gebruiken met de handtekeningregels van Vigilum. Zonder die instelling gelden de regels van Bitcoin.

## Bekende storing door de klok van WSL

`interface_bitcoin_cli.py` meet een wachttijd met de gewone klok. In WSL2 kan die klok terugspringen; op 24 december 2026 was dat elke 32 seconden ongeveer 1,56 seconde. De test faalt dan soms met `AssertionError: ... < ...`, zonder dat er iets mis is. Stop ook een lokaal testnet voordat je alle tests draait: het gebruikt poorten die de tests nodig hebben.

## Alles samen starten

`contrib/vigilum/testnet.sh` start drie nodes, de website (http://localhost:8054) en de miner. Ctrl+C, het venster sluiten of `testnet.sh stop` stopt alles netjes. Met `VIGILUM_THREADS=0` mint hij niet. Alles luistert alleen op je eigen computer. `testnet.sh give` vraagt een adres en stuurt er 25 testmunten naartoe.

Staat het testnet een tijd uit, dan komen er in die tijd geen blokken bij. Na een lange pauze is minen eerst makkelijker, tot de achterstand is ingehaald.

## Grafieken op de website

De explorer toont op de eerste pagina acht cijfers, de transacties per dag van de laatste 14 dagen, en de laatste blokken en transacties. Per blok staat er wie het maakte en wat die kreeg. Het tabblad Transacties toont alles, met van, naar, totaal en kost. `tool_vigilum_explorer.py` vergelijkt elke bladzijde met de node.

De prijs van een token staat in een grafiek op tijd (`/api/token/<id>/prices?range=hour|day|week|month|all`). Elke kaars is een vast stuk tijd met begin, hoogste, laagste, einde en volume. Het volume is hoeveel VGLM er geruild is, kopen en verkopen samen, zonder de kost van de site. De explorer rekent dat na zoals `SwapAll()` in de node; de test leest het af uit wat de keten uitbetaalde, ook met 48 ruilen in beide richtingen waarvan een deel geweigerd is. Zonder ruil blijft de prijs staan. De test rekent elke kaars op een andere manier na.

De startpagina toont drie grafieken uit `/api/stats`:

- **Tijd per blok:** het verschil tussen de tijden in twee opeenvolgende blokken, voor de laatste 60 blokken. Een nieuw netwerk begint makkelijk, dus blokken komen eerst veel te snel. De moeilijkheid verdubbelt telkens als de keten 3 uur voorloopt, tot een blok gemiddeld 1 minuut duurt.
- **Snelheid van betalingen:** de tijd tussen het moment waarop de node een betaling zag en het moment waarop de explorer het blok zag. Betalingen die tussen twee controles al in een blok zitten, worden niet gemeten. Het gemiddelde is daardoor iets te hoog als blokken erg snel komen.
- **Rekenkracht:** het werk van de laatste 30 blokken gedeeld door hun tijd. Het is een schatting, die ook door toeval op en neer gaat.

## Beelden van de website

De ijs-V, de keten van blokken en de munten zijn eigen 3D-beelden. Ze worden gemaakt met Blender 5.3 uit één script, `contrib/vigilum/web/art/scenes.py`:

```
blender -b --factory-startup -P scenes.py -- hero hero.png 2240 64
blender -b --factory-startup -P scenes.py -- tall tall.png 1080 64
blender -b --factory-startup -P scenes.py -- chain chain.png 1800 64
blender -b --factory-startup -P scenes.py -- coin coin.png 1100 64
```

Op de site staan ze als WebP. De website laadt nog altijd niets van andere websites. `tall` is voor telefoons.

De ruilpagina en de extensie worden samen getest in een echte browser, tegen een eigen testketen: token starten, pool starten, ruilen, liquiditeit opnemen, vreemde verzoeken en een nepopdracht in de wachtrij.

## Drukte op het testnet

Uitgevoerd op 26 december 2026: drie nodes op één pc, een tweede computer die meemint, en echte RandomX-mining.

| Wat | Uitkomst |
|---|---|
| 25.000 betalingen in 1 uur | 0 geweigerd, alles bevestigd op alle drie de nodes, elk bedrag en alle saldi kloppen |
| Wachttijd tot een blok | mediaan 18 s, 95% binnen 62 s, langst 170 s |
| Blokken | 209, gemiddeld 48% vol, 134 MB samen |
| Geheugen per node | hooguit 880 MB |
| 1000 betalingen zo snel mogelijk (drie keer) | 28 tot 33 per seconde verstuurd, 0 geweigerd |

Een vol blok heeft ongeveer 340 gewone betalingen: 17 per seconde. In een van de korte rondes viel de verbinding met de tweede computer 85 seconden stil. Die maakte toen lege blokken; daarna herstelde alles vanzelf. De oorzaak is niet bewezen. Dit zegt niets over veel nodes op het echte internet.
