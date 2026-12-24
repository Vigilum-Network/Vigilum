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

## Wat nog niet kan

Multisig, een wallet die alleen meekijkt, hardwarewallets en berichten ondertekenen.
