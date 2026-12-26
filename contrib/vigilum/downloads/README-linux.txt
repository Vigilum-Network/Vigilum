Vigilum testnet

Niet geauditeerd. Testmunten hebben geen waarde. Minen kost stroom.

Nodig: Linux op een gewone pc (x86_64), Ubuntu 24.04, Debian 13 of nieuwer. Best 4 GB vrij geheugen.

1. Maak een wallet met de Vigilum-extensie en kopieer een ontvangstadres (tvglm1...).
2. Voer uit in deze map: bash start.sh
3. Plak je adres. De node haalt de blokken op, en daarna begint het minen.

Stoppen: Ctrl+C. Je 24 woorden heb je hier nooit nodig. Wie ernaar vraagt, wil je munten.
Je hoeft thuis geen poort open te zetten. Alles staat in de map .vigilum-public-testnet in je thuismap.
Minder of meer rekenkracht: VIGILUM_THREADS=2 bash start.sh. Weinig geheugen: VIGILUM_LIGHT=1 bash start.sh

English: not audited, test coins have no value. Run "bash start.sh" and paste a receiving address of the extension.
Stop with Ctrl+C. Never enter your 24 words here.
