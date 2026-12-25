# De Vigilum-wallet op de opdrachtregel

> **Vigilum is niet geauditeerd.** Er is alleen een testnet. Munten daarop hebben geen waarde.

De voorbeelden gebruiken het testnet. Start eerst de node met `vigilumd -testnet4 -daemon`.

## Een wallet maken

    vigilum-cli -testnet4 -stdin createwallet mijnwallet false false

Typ daarna je wachtwoord, druk op Enter en dan op Ctrl+D. Zo komt het wachtwoord niet in de geschiedenis van je terminal.

Toon nu je 24 herstelwoorden:

    vigilum-cli -testnet4 -stdinwalletpassphrase walletpassphrase 300
    vigilum-cli -testnet4 getrecoverywords

- Schrijf ze **op papier**, in de juiste volgorde.
- Wie deze woorden heeft, heeft je munten. Typ ze nooit op een website. Niemand van Vigilum vraagt ernaar.
- Ben je zowel je wachtwoord als je woorden kwijt, dan kan niemand je munten terughalen.
- De woorden bewaren geen notities of namen van adressen. Daarvoor dient `backupwallet "pad/naar/bestand"`.

## Ontvangen en verzenden

    vigilum-cli -testnet4 getnewaddress
    vigilum-cli -testnet4 getbalance
    vigilum-cli -testnet4 sendtoaddress tvglm1... 1.5

- Vraag voor elke betaling een nieuw adres. Dat is beter voor je privacy.
- Adressen beginnen op het testnet met `tvglm1`. Bitcoin-adressen worden geweigerd.
- Een gewone betaling kost minstens 0,0003882 VGLM.
- Zit een betaling vast, verhoog dan de fooi met `bumpfee <txid>`.
- Vergrendel de wallet na gebruik met `walletlock`.

## Herstellen met je 24 woorden

    vigilum-cli -testnet4 -stdin createwallet hersteld false true
    vigilum-cli -testnet4 -rpcwallet=hersteld -stdinwalletpassphrase walletpassphrase 86400
    vigilum-cli -testnet4 -rpcwallet=hersteld -stdin -rpcclienttimeout=0 restorewords

Typ bij de laatste opdracht alle woorden op één regel, dan Enter en Ctrl+D. De wallet doorzoekt de hele keten. Dat kan lang duren.

- **Kijk daarna je saldo na.** Een fout in de volgorde wordt bijna altijd gemeld, maar ongeveer 1 op de 256 keer niet. Je krijgt dan een lege wallet.
- Heb je ooit meer dan 1.000 adressen na elkaar uitgegeven waar nooit iets op kwam? Start dan de node met bijvoorbeeld `-keypool=10000`. Anders kunnen er munten ontbreken.

## Airdrop claimen (jaar 55 tot en met 59)

    vigilum-cli -testnet4 claimairdrop true
    vigilum-cli -testnet4 claimairdrop

De eerste opdracht toont alleen wat je kunt claimen. De tweede claimt.

- Alleen munten die aan het einde van jaar 54 bestonden, krijgen een bonus.
- Een munt waarvan de bonus lager is dan de kost (0,0003839 VGLM) wordt overgeslagen.
- Geef je een munt uit zonder te claimen, dan vervalt haar bonus. De wallet gebruikt zulke munten daarom niet vanzelf.
- Claim alleen in je eigen wallet. Een website die om je woorden vraagt, is oplichting.

## Tokens

    vigilum-cli -testnet4 createtoken ICE "Ice token" 1000000 2
    vigilum-cli -testnet4 listtokens
    vigilum-cli -testnet4 sendtoken tvglm1... <kenmerk> 150

De eerste opdracht start een token met 1.000.000 stuks en 2 decimalen. Dat kost 10 VGLM (voorlopig) en is niet terug te draaien. Je wallet krijgt alle stuks; bijmaken kan nooit.

- **`sendtoken` telt in de kleinste eenheid.** Bij 2 decimalen is 150 dus 1,50 token.
- Iedereen kan een token met dezelfde naam starten. Alleen het **kenmerk** is uniek. Kijk dat altijd na.
- Bij elk token hoort een heel klein bedrag aan VGLM (ongeveer 0,00012), anders geven nodes het niet door. Dat bedrag telt niet mee in je saldo.
- Gewone betalingen gebruiken nooit munten waar tokens aan vastzitten.
- De kost van een betaling met tokens kun je achteraf niet verhogen.
- `listtokens` toont naam en decimalen alleen voor tokens die je zelf startte.
- De 24 woorden herstellen ook je tokens. De extensie toont ze ook.

## Ruilen en pools

    vigilum-cli -testnet4 getpool <kenmerk>
    vigilum-cli -testnet4 getpool <kenmerk> coins 100000000
    vigilum-cli -testnet4 buytoken <kenmerk> 1
    vigilum-cli -testnet4 selltoken <kenmerk> 150
    vigilum-cli -testnet4 addliquidity <kenmerk> 100000 50
    vigilum-cli -testnet4 removeliquidity <kenmerk> 5000

- `getpool` toont de pool. Met `coins` (kopen) of `tokens` (verkopen) en een aantal in de kleinste eenheid toont het ook wat je nu zou krijgen.
- `buytoken` betaalt VGLM en geeft tokens. `selltoken` doet het omgekeerde.
- Het resultaat komt in hetzelfde blok als je opdracht. Zou je meer dan 0,5% minder krijgen dan verwacht, dan gaat de ruil niet door en komt alles terug, behalve de netwerkkost. Je kunt zelf een minimum meegeven.
- Verschuift je ruil de prijs meer dan 1%, dan moet je zelf een minimum opgeven. Kleinere delen zijn vaak beter.
- `addliquidity` geeft tokens en VGLM aan een pool. Heeft het token nog geen pool, dan start je er een en bepaal je de eerste prijs. **Je kunt hiermee verliezen**: verschuift de prijs, dan kan je deel minder waard worden dan wat je erin stak.
- Je aandelen staan in `listtokens` met `shares_of`. Met `removeliquidity` haal je je deel eruit.
- De kost van een opdracht kun je achteraf niet verhogen. Ruilen kan ook met de extensie: zie [04-extensie.md](04-extensie.md).

## Wat nog niet kan

Multisig, een wallet die alleen meekijkt, hardwarewallets en berichten ondertekenen.
