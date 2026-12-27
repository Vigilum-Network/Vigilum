# Minen met `vigilum-miner`

> Vigilum is niet geauditeerd. Munten op het testnet hebben geen waarde. Er is geen belofte over opbrengst, en minen kost stroom.

## Wat heb je nodig?

- Een node op dezelfde computer die bij is met het netwerk (`vigilumd -testnet4`).
- Ongeveer 2,1 GB vrij geheugen. Met `-light` volstaat 256 MB, maar dat is veel trager.
- Een adres uit je eigen wallet. De miner kent je sleutels of je 24 woorden nooit en vraagt er nooit naar.

## Starten

```
vigilum-cli -testnet4 getnewaddress
vigilum-miner -testnet4 -address=tvglm1...
```

Zonder `-address` vraagt de miner om je adres. Stoppen doe je met Ctrl+C.

| Optie | Betekenis |
|---|---|
| `-threads=4` | Hoeveel threads meewerken. Standaard de helft van je processor. |
| `-light` | 256 MB geheugen in plaats van 2,1 GB. |
| `-blocks=1` | Stop na zoveel gevonden blokken. |
| `-datadir=<map>` | Dezelfde map als je node, als je die gewijzigd hebt. |

## Wat je ziet

- `FOUND BLOCK`: je vond een blok. De beloning kun je na 720 blokken uitgeven, ongeveer 4 uur.
- `came just too late`: een andere miner was net eerder. Dat is normaal.
- `Waiting`: de node antwoordt niet of is nog niet bij. De miner probeert het vanzelf opnieuw.

Eén keer per week maakt de miner zijn geheugen opnieuw klaar. Dat duurt enkele seconden tot een minuut.

## Hoeveel heb ik gemined?

Op de site, bij **Netwerk**, staat "Wat levert het minen op?": je beloningen van de laatste 24 uur, alles samen, en wat je nog niet kunt uitgeven. Je kunt er ook het adres van een andere miner invullen.

Op het testnet op je eigen computer gaan de beloningen naar de wallet van de node. Wil je ze in je extensie? Voer dan `testnet.sh miner` uit, of open `knoppen/miner.cmd`, en plak een ontvangstadres uit je extensie. Het geldt vanaf de volgende start. Wat al gemined is, blijft in de wallet van de node.

## Minen met een Android-telefoon

Voor 32-bits Android 11 of nieuwer, in de app Termux van f-droid.org. De node en de miner zijn dezelfde als op een pc, gebouwd met `contrib/vigilum/android.sh` en de Android NDK.

- **Traag.** Een Samsung Galaxy A13 (32-bits, 2,7 GB) haalde in een korte test 5,64 pogingen per seconde met 8 kernen en 3,45 met 4. RandomX heeft geen snelle stand voor 32-bits ARM.
- Standaard werkt de helft van de kernen, tegen de warmte. Leg de telefoon open op een harde ondergrond. Stop als de batterij bol staat.
- De telefoon controleert alles zelf. Een lange keten ophalen duurt dus lang.
- 2.000 blokken controleren duurt op de A13 ongeveer 6 minuten. Vroeger verbrak de node daarna de verbinding, omdat gevraagde blokken langer dan een minuut wegbleven. Sinds 27 december 2026 telt de tijd van het controleren niet mee. Test: `feature_vigilum_slow_device.py`.
- Zakt de rekenkracht plots, omdat de pc's uitgaan, dan duurt het uren voor een telefoon de keten vlot kan laten lopen.

## Een tweede computer laten meeminen

De map `tweede-pc` bevat alles voor een pc op hetzelfde netwerk, met de stappen in `LEES-MIJ.txt`. Op de eerste pc zet `knoppen/tweede-pc-openen.cmd` één poort open (15465), alleen voor je eigen netwerk. `tweede-pc-sluiten.cmd` zet ze weer dicht.

De tweede pc heeft een eigen node en controleert dus alles zelf. Valt de verbinding weg, dan wacht de miner. Anders zou die pc een eigen, losse keten maken, en na 180 blokken komen twee ketens nooit meer vanzelf samen.

De website zelf bekijken op die pc of op je telefoon? Open `knoppen/site-openen.cmd` op de eerste pc. De site staat dan op `http://<adres van de eerste pc>:8154`, alleen op je eigen netwerk en zonder ruilen. `site-sluiten.cmd` zet ze weer dicht.

Bij **Netwerk** kies je op elk toestel één keer "Dit is mijn pc". Je browser onthoudt dat. Een miner krijgt een naam met een regel `adres naam` in het bestand `miner-names`, in de map van het testnet. Zo'n miner staat altijd apart, ook als de beloningen naar dezelfde wallet gaan.

## Windows

De Windows-versie is nog niet digitaal ondertekend. Smart App Control van Windows 11 blokkeert haar daarom. Zet die beveiliging niet uit voor Vigilum. Gebruik zolang de Linux-versie in WSL2. Omdat de testcomputer Smart App Control gebruikt, is de Windows-versie nog **niet getest**.

## Bouwen

Linux: `cmake -B build && cmake --build build --target vigilum-miner`.
Windows: bouw op Linux met MinGW (`g++-mingw-w64-x86-64-posix`), zie `doc/build-windows.md`.

## Hoe het werkt

De miner vraagt werk aan de node (`getblocktemplate`), maakt voor elke thread een eigen coinbase-transactie, zoekt een nonce met RandomX en stuurt een gevonden blok terug (`submitblock`). Elke kwart seconde kijkt hij of er een nieuw blok is, en elke 20 seconden neemt hij nieuwe betalingen mee. De node controleert elk blok zelf opnieuw.
