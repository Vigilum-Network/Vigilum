# De site op internet zetten

Stand: 26 december 2026. Nog niets staat openbaar. Vigilum is niet geauditeerd.

## Hoe het in elkaar zit

```
bezoeker → Caddy (HTTPS, poort 443) → website (alleen op de server zelf, poort 8054) → node (RPC, alleen op de server zelf)
```

- **Caddy** regelt HTTPS en de certificaten, en breekt trage of te grote verzoeken af. De website zelf mag nooit rechtstreeks op internet staan.
- **De website** draait onder een eigen gebruiker, die alleen de sleutel van de node mag lezen.
- **De node** op de server heeft geen wallet. De website mag hem alleen de veertien dingen vragen die nodig zijn. Er staan dus geen munten en geen woorden op de server.

De instellingen staan in `contrib/vigilum/server/`.

## Limieten per bezoeker

| Wat | Per seconde | Op te sparen |
|---|---|---|
| Gegevens (`/api/…`) | 20 | 300 |
| Pagina's en plaatjes | 50 | 500 |
| Betalingen versturen | 1 | 60 |

Wie erboven zit, krijgt antwoord 429. De extensie wacht dan even en vraagt het opnieuw. Een heel IPv6-blok (/64) telt als één bezoeker. Iedereen achter dezelfde internetverbinding deelt één limiet.

Verder: hooguit 256 verbindingen en 12 zoekvragen tegelijk, en elke zoekvraag stopt na 5 seconden.

## Wat er gevonden en opgelost is

1. **Een verborgen verzoek.** Een verzoek kon een tweede verzoek meesmokkelen. Achter een webserver kan dat het antwoord van een andere bezoeker verwisselen. Zulke verzoeken worden nu geweigerd en de verbinding gaat dicht.
2. **Geen limieten.** Eén bezoeker kon de site traag maken voor iedereen.
3. **Onbeperkt veel verbindingen** en zoekvragen zonder tijdslimiet.
4. **Zich voordoen als een ander.** Alleen het adres dat onze eigen webserver doorgeeft, telt (`--behind-proxy`).

`test/functional/tool_vigilum_limits.py` valt de site op deze punten aan.

## HTTPS geprobeerd

Met Caddy 2.11.9 (die in Ubuntu 24.04 is te oud), de echte instellingen en een losse testketen: HTTPS met TLS 1.2 en 1.3, http en www sturen door, verborgen verzoeken geweigerd, limieten per bezoeker ook met een vals adres, en 600 trage bezoekers die na 10 seconden verbroken worden terwijl de site bleef werken. Zelf draaien: `sudo unshare -n contrib/vigilum/server/test-caddy.py <caddy> <lege map>`. Het echte certificaat voor vigilum.network kan pas als het domein naar de server wijst.

## Wat dit niet oplost

- Een grote aanval vanaf duizenden computers (DDoS). Daar is een dienst voor de server nodig.
- Wie de server zelf overneemt, kan de site veranderen. De extensie controleert daarom zelf wat ze tekent.
- De site is niet door anderen nagekeken.

## Nog te doen voor de livegang

- Alles op de server zetten, met alleen de poorten 22, 80, 443 en die van het netwerk open.
- Het domein laten verwijzen naar de server.
