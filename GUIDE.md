# Get RecordScan running: the simple guide

> **It might look daunting, but it isn't.** Put the kettle on and give it 20 to 30 minutes. Every step is below, you only do it once, and most of it is just making accounts. No coding needed.

RecordScan is your own private copy. Your keys, your records and your passphrase stay with you. Nobody else can see them.

## What it costs

| Service | What you pay | What to put in |
|---|---|---|
| **GitHub** | Free | Nothing |
| **Netlify** | Free. The free plan is enough, and you do not need to add a card. | Nothing |
| **Discogs** | Free | Nothing |
| **Claude (Anthropic)** | A small amount each time a record label photo is read | **About £5 to start** |

The Claude money is the only real cost. You top up a balance, and each scan draws a little from it. £5 is a sensible first top-up, and you can add more later. Anthropic charges in US dollars, so your card statement will show a dollar amount. Check your usage in the Console now and then, and set a monthly spend limit (step 2) as a safety net.

## Before you start: make four accounts

Skip any you already have. Use the same email for all of them to keep life simple.

1. **GitHub** (free): https://github.com/signup
2. **Netlify** (free): https://app.netlify.com/signup
   Choose **Sign up with GitHub**. It links the two for you.
3. **Discogs** (free): https://www.discogs.com/users/create
   To sell records through the app, your Discogs account needs to be set up as a seller.
4. **Claude Console** (Anthropic): https://platform.claude.com
   This is where the "reads the label" part comes from. It is separate from a normal Claude chat account.

## Step 1: Get your Discogs token

1. Log in to Discogs and open https://www.discogs.com/settings/developers
2. Click **Generate new token**.
3. Copy the long code it shows you. Keep it somewhere safe for a few minutes, like a note on your phone.

## Step 2: Get your Claude key, and set a limit

1. Open https://platform.claude.com/settings/billing and click **Buy credits**. Start with about £5 (it will be charged in dollars). You can add more later.
2. Open https://platform.claude.com/settings/keys and click **Create key**. Name it "RecordScan".
3. Copy the key. It starts with `sk-ant-`. You only see it once, so copy it now.
4. Set a monthly spend limit in the Console, under Settings, then Limits. This is your safety net.

**What it costs:** reading a label is the only part that uses Claude. One scan costs about $0.0004, roughly 2,500 scans for £1, so £5 of credit lasts a long time. Searching Discogs, listings, sales and messages cost nothing.

## Step 3: Choose a passphrase

This is what you type to open the app. Make it 12 or more characters. Three or four random words works well, for example `copper-tiger-lamp-orbit`. Write it down.

## Step 4: Put the app online

1. Open the project page: https://github.com/dommoir/recordscan
2. Scroll down and click the **Deploy to Netlify** button.
3. Click **Connect to GitHub** when asked, and allow it.
4. You will see three boxes. Paste in:
   - **ACCESS_PIN:** your passphrase from step 3
   - **DISCOGS_TOKEN:** your Discogs token from step 1
   - **ANTHROPIC_API_KEY:** your Claude key from step 2
5. Click **Save & Deploy**. Wait a minute or two.
6. When it says the site is live, click the link. That address is your app. Copy it somewhere safe.

**Your app needs its own name.** Netlify names are shared by everyone, so `recordscan` is already taken and yours cannot use it. Netlify gives you a random one (like `bright-otter-1234`), and that is fine. If you would rather pick your own, go to your site in Netlify, then **Site configuration**, then **Change site name**, and add something that is yours, like `recordscan-sam`. If Netlify says the name is taken, try another. Your address becomes `your-name.netlify.app`, so use the new one when you add the app to your phone.

If the page will not open, check the site's visibility setting in Netlify. It should be public. The app asks for your passphrase, so only you can use it.

## Step 5: Put it on your phone

- **iPhone:** open your app address in **Safari**. Tap the Share button, then **Add to Home Screen**.
- **Android:** open it in **Chrome**. Tap the three dots, then **Install app** or **Add to Home screen**.

Open it from the new icon from now on.

## Step 6: First run

1. Type your passphrase.
2. Tap the settings icon (the sliders, top right) and tap **Add Face ID** so you do not have to type it again.
3. Point the camera at a record label. Check the match, then save.
4. Optional, but it really helps: say hello. In Settings, tap **Say hello to Dom** and count yourself in as an early adopter. Dom is sharing RecordScan with a small group first, and knowing how many people use it and how many labels they scan tells him what to build next. It sends a random ID, the app version, your time zone and your scan count about once a day, plus an email only if you add one (handy for hearing about updates). Never your records, keys or Discogs details. It is off unless you tap yes, and you can stop it any time.

## Handy things to know

- **Dark mode:** Settings, then Appearance, to choose automatic, light or dark.
- **Selling on Vinted too:** open a record and tap **Vinted**. It copies a ready-made title and description. You add your own photos in the Vinted app and post it yourself.
- **Proving the condition to a buyer:** on the Sales tab, open an order's messages and tap the camera button. It adds a photo of the record to your message as a link, and the link stops working after 60 days.
- **Wants:** Wants is a location, always at the top of the Location picker. Scan a record you do not own, choose **Wants**, and tap **Add to wants**. It goes on your Discogs wantlist, and RecordScan keeps it under Wants. When you buy it, log it to a real location and it comes off your wants by itself. Wants mirrors your Discogs wantlist, so records you add on Discogs appear here too (open the app, or tap **Sync wants with Discogs**). Browse them under Collection, Locations, Wants.
- **Posting an order:** on the Sales tab, open an order and tap **Order details and status** for the address and buttons to mark it in progress or shipped. On the Sales tab, **Add N to Click & Drop** covers every order you still have to post, and **Choose orders** lets you tick just some. In Settings, under **Posting**, pick how you post. With **Click & Drop** you get the file it imports plus a packing list for each order. Advanced: add a Click & Drop API key and **C&D direct** sends the orders into Click & Drop for you (the full manual has the steps). If an order was already sent, Post skips it and offers **Send again**. Under **Order details and status** you can also keep a screenshot of the order's Royal Mail QR code, ready to show at the counter. Advanced, and Gmail only: a small Gmail script can add that QR code for you from the Royal Mail email, and **Reload QR** brings it back if you remove it (the full manual has the steps). With **Label printer** you get an address label and a packing list for each order, all on A4: the label fills the top half, which is A5, freed with one straight cut. The order number is on both, and the packing list shows where each record is stored, so you can pick from it, and its total is the records plus postage.
- **Help:** the question mark at the top of the app explains the screens in plain words.

## Optional: check for new sales every ten minutes

Only if you sell on Discogs. Without this, the app checks for sales when you open it. With it, a free timer checks every ten minutes, so alerts reach your phone on their own.

1. **Make a key.** In Netlify, open your site, then Site configuration, then Environment variables. Add `CRON_KEY` set to a long random string: 30 or more letters and numbers, no symbols. A password generator is fine.
2. **Redeploy.** In Netlify, open Deploys, then Trigger deploy, then Deploy site. A new setting only takes effect after a redeploy.
3. **Make the timer.** Create a free account at cron-job.org and add a job:
   - **Title:** Discogs sale scan
   - **Address:** `https://YOUR-SITE.netlify.app/api/cron/sales?key=YOUR-CRON-KEY`
   - **Schedule:** every 10 minutes
4. **Test it.** Tap Test run. You want **200 OK**. The Sell tab then says when Discogs was last checked.

If the test says **401**, the key in the address does not match `CRON_KEY` in Netlify. Paste it again, and redeploy if you changed `CRON_KEY`. If you use the Gmail QR script, its `KEY` must be the same value.

## Optional: sale alerts

Get a phone alert when something sells on Discogs.

1. On iPhone the app must be on your Home Screen first (step 5).
2. Settings, then **Turn on alerts**, then **Send a test**.
3. For alerts to arrive on their own, set up the ten-minute check above.

## Looking after it

- **Back up your log:** Settings, then **Download backup**. Do it now and then.
- **Updates look after themselves.** Your copy checks the original once a day. When there is a newer version it updates your GitHub copy, and Netlify then rebuilds your app. Your records and keys are not touched, because they live in Netlify. The app also shows a bar when a newer version exists.
  - **To turn automatic updates off:** in your GitHub copy go to Settings, then Secrets and variables, then Actions, then the Variables tab. Add a variable called `AUTO_UPDATE` with the value `off`.
  - **To update right now:** open the **Actions** tab in your GitHub copy, pick **Keep RecordScan up to date**, and click **Run workflow**. If GitHub shows a green button to enable workflows, click it first.
- **Never share your passphrase or keys.** If one leaks, delete it where you made it and make a new one.

## If something goes wrong

- **First, try Settings, then Check my setup.** It tests your Claude key and balance, your Discogs token, your passphrase and saving, and tells you which one is wrong and where to fix it.

- **Blank page or stuck on the logo:** close the app fully and reopen it.
- **"Failed to fetch" or no match found:** check your Claude balance is not empty and the keys were pasted with no spaces.
- **Cannot sign in:** the passphrase is exactly what you put in ACCESS_PIN. To change it, go to Netlify, then your site, then Site configuration, then Environment variables.
- **Anything else:** the full manual has a longer troubleshooting section: https://github.com/dommoir/recordscan/blob/main/docs/MANUAL.md#if-something-goes-wrong

RecordScan is free. If it saves you time, you can buy the maker a coffee: https://buymeacoffee.com/realhouseradio
