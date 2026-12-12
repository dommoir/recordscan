# RecordScan

Photograph a record label on your phone. Claude reads it, Discogs finds the pressing, and the record goes into your own log. You can also scan barcodes, browse your Discogs collection, and list and sell records on Discogs without leaving the app.

It is free, and it is your own private copy. Your log, your keys and your passphrase stay with you. Nobody else can see them.

## Get it running

You do not need to know anything about code or GitHub. Allow 20 to 30 minutes the first time.

**[Follow the step-by-step guide](GUIDE.md)**. It is written in plain English and covers every account, button and click.

The short version:
1. Make four free accounts (the guide lists them).
2. Press the button below to put your own copy online. It asks for three settings: `ACCESS_PIN` (a passphrase of 12 or more characters), `DISCOGS_TOKEN` and `ANTHROPIC_API_KEY`.
3. Open your address on your phone, sign in, then tap Settings, then **Check my setup**. All ticks means it is ready.
4. Add it to your phone's Home Screen, set up Face ID, and photograph a record.

That is all a collector needs: scan, match, log.

**Only if you sell on Discogs:** add a free Royal Mail Click & Drop key (`CLICKDROP_API_KEY`) to post orders in one tap. Skip it and you still get address labels and packing lists. A free timer (`CRON_KEY` and a cron-job.org job, see the guide) checks for new sales every 10 minutes.

**Gmail users only, and optional:** a small Gmail script can bring Royal Mail QR codes into your orders by itself. On any other mail, add the QR as a screenshot.

The [full manual](docs/MANUAL.md) has every step.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/dommoir/recordscan)

## What it costs

The app, the hosting and the Discogs account are free. The only cost is Claude reading your label photos, a fraction of a penny each. About £5 of credit is a sensible start. The guide explains how to top up and how to set a spending limit.

## What it does

- **Scan** a label or a barcode and match the right Discogs pressing.
- **Log** what you have, with notes and locations.
- **Browse** your Discogs collection and compare pressings.
- **Sell** from your phone: list on Discogs, change prices, move listings between draft and live, and get an alert when something sells.
- **Look after orders:** see the address, copy it, mark an order in progress or shipped, and message the buyer, with condition photos if you like.

## Already set up?

- **Something not working?** The [guide](https://github.com/dommoir/recordscan/blob/main/GUIDE.md#if-something-goes-wrong) has a short fix list.
- **Want the detail on any feature?** There is a [full manual](https://github.com/dommoir/recordscan/blob/main/docs/MANUAL.md).
- **Updates:** if you used the Deploy button, your copy can update itself. The guide shows how.

## Support the maker

RecordScan is free. If it saves you time, [buy the maker a coffee](https://buymeacoffee.com/realhouseradio).

## Licence

RecordScan is copyrighted software by Dom Moir. All rights reserved. It is not open source. You can run your own copy for your own records. You cannot sell it, offer it to others as a service, or remove the copyright notices. The full terms are in the [LICENSE](LICENSE) file.
