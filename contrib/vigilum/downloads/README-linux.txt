Vigilum testnet

Not audited. Test coins have no value. Mining uses electricity.

Needed: Linux on an ordinary PC (x86_64), Ubuntu 24.04, Debian 13 or later. Best with 4 GB of free memory.

1. Make a wallet with the Vigilum extension and copy a receiving address (tvglm1...).
2. Run in this folder: bash start.sh
3. Paste your address. The node fetches the blocks, and then mining starts.

Stop with Ctrl+C. You never need your 24 words here. Whoever asks for them wants your coins.
You do not have to open a port at home.
Everything is in the folder .vigilum-public-testnet in your home folder.
Less or more computing power: VIGILUM_THREADS=2 bash start.sh. Little memory: VIGILUM_LIGHT=1 bash start.sh
