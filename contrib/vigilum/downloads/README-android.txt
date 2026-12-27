Vigilum testnet for an Android phone

Not audited. Test coins have no value. Mining uses electricity, and a phone is slow.
A phone that works and charges day and night gets warm. Leave it uncovered on a hard surface, without a case and not near your bed.
If the battery swells or the phone gets very hot: stop at once, and do not use it for this again.

Needed: Android 11 or later, 3 GB of memory, and the app Termux from f-droid.org.

1. Make a wallet with the Vigilum extension on your PC and copy a receiving address (tvglm1...).
2. Run in Termux, in this folder: bash start.sh
3. Paste your address. The node fetches the blocks, which can take long on a phone, and then mining starts.

Stop with Ctrl+C. You never need your 24 words here. Whoever asks for them wants your coins.
You do not have to open a port at home.
Less heat: VIGILUM_THREADS=2 bash start.sh. More computing power: VIGILUM_THREADS=8 bash start.sh
