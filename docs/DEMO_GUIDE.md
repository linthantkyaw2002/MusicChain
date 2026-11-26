# Three-wallet demonstration

Use a fresh deployment for the token numbers below. The mint receipt identifies the actual first token and supply on any deployment. Label the three distinct MetaMask addresses before presenting and keep the full addresses available to check transfer destinations.

| MetaMask account | Dashboard | Starting requirement |
| --- | --- | --- |
| Admin / Artist | Artist | Deploy the contracts from this address. Fund it for deployment, two mints, three approvals and three listings. |
| User A | User | Fund it for 0.03 tBNB of purchases and transaction gas. |
| User B | User | Fund it for 0.025 tBNB of purchases and transaction gas. |

Start MusicChain and open **Admin setup**. Connect the Admin wallet, enter its address, deploy the contracts, and save the Pinata JWT for publishing. Have User A and User B each open **Collector setup** with their own wallet and optionally save their demo names. Select chain 97 in each wallet.

## 1. Mint three editions

1. Connect Admin and open **Upload Music**. Enter **Midnight Drive**, artist **MusicChain Studio**, genre **Electronic**, a description and a release date. Choose `public/demo/midnight-drive.mp3` and `public/demo/midnight-drive.jpg`. Set edition supply to **2** and asking price to **0.01**.
2. Read and accept the declaration. Click **Upload and mint editions**. Sign the one-use upload authorization, wait for Pinata, then confirm the mint transaction in MetaMask. Show the resulting contract address, token IDs and receipt.
3. Repeat with **Ocean Lights**, genre **Ambient**, `public/demo/ocean-lights.mp3`, its matching JPG, **1** edition and **0.02** tBNB. Both release asset pairs have project demonstration permission recorded in `public/demo/CREDITS.md`.
4. In **My releases**, click **List for sale** for each release. List both Midnight Drive editions for **0.01** each and the Ocean Lights edition for **0.02**. Confirm the approvals and listings in MetaMask. Once listed, `ownerOf` returns the marketplace escrow address. **My releases → Active listings on the market** shows the Admin’s listings.

| Fresh-deployment token | Release | Edition |
| --- | --- | --- |
| #1 | Midnight Drive | 1 of 2 |
| #2 | Midnight Drive | 2 of 2 |
| #3 | Ocean Lights | 1 of 1 |

## 2. Collect and resell

1. Switch MetaMask to **User A**. In **Marketplace**, buy **#1** for 0.01 and **#3** for 0.02 in two separate wallet transactions. Wait for both confirmations. Open **My Collection** and verify both token IDs.
2. Switch to **User B**. Buy **#2** for 0.01. Open its receipt on BscScan and inspect the ERC-721 transfer to User B.
3. Switch back to **User A**. List **#1** at **0.015**. Approve the edition and confirm the listing. Show **My collection → Active listings on the market** while the contract holds #1.
4. Switch to **User B**, buy **#1** at **0.015**, and show the receipt. User B now has #1 and #2. User A holds #3. The seller receives the sale price within the purchase transaction.

## 3. Swap two editions

1. From **User A → My Collection**, choose **Offer trade** on **#3**. Request **#2** from User B. Approve #3 and confirm the offer. Open **Trade Center** and show the outgoing offer and its expiry.
2. Switch to **User B → Trade Center**. Check the counterparty and both IDs, select **Accept**, approve #2 and confirm acceptance. The receipt contains both transfers. User A now holds #2. User B holds #1 and #3.
3. To demonstrate cancellation on a separate run, cancel an open offer as its maker or reject it as the recipient. Check the returned token before offering it again.

## 4. Transfer without payment

From **User B → My Collection**, transfer **#1** to User A's full address. Check the edition and destination before confirming. Open the BscScan receipt, then switch to User A and refresh. User A now holds #1 and #2. User B holds #3.

## Presenting under time pressure

Prepare the two releases and three initial listings before judging if the slot is three minutes. Keep the genuine mint and listing receipts open in separate tabs. Perform one purchase and one swap live. Use previously confirmed receipts to explain remaining steps if wallet confirmations run long. A reverted or pending transaction does not advance the scenario.
